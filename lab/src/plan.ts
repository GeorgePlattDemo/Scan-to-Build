import { readFileSync } from "node:fs";
import { stockEnvelope } from "./cycle.js";
import type { Job, PackageSpec, PartSpec, StockRow } from "./job.js";
import type { Model } from "./model.js";
import { need, Refusal } from "./refusal.js";

const EPS = 1e-9;

export interface Assignment {
  packageId: string;
  stock: StockRow;
  parts: PartSpec[];
  /** Set only when this assignment was consumed from a Store plan. */
  storeSeconds?: number;
}

function opsFor(group: PackageSpec, stock: StockRow): string[] {
  const ops = [group.endCut.angleDeg === 0 ? "CROSSCUT" : "MITER_LIMITED"];
  if (group.parts.some((p) => p.spots.length > 0)) ops.push("SPOT_ON_LOCATION");
  const width = group.finishedWidthIn ?? stock.actualW;
  if (width < stock.actualW - EPS || group.parts.some((p) => p.edgeProfiles.length > 0)) ops.push("MILL_LONGITUDINAL_PROFILE");
  for (const op of group.requiredOps) {
    if (!ops.includes(op)) throw new Refusal("UNREGISTERED_OPERATION:" + op, group.packageId);
  }
  return ops;
}

function eligible(model: Model, catalog: StockRow[], group: PackageSpec): StockRow[] {
  const m = group.material;
  let rows = catalog.filter((o) => o.form === "board" && o.species === m.species && o.nominalT === m.nominalT && o.nominalW === m.nominalW);
  if (m.grade !== undefined) rows = rows.filter((o) => o.grade === m.grade);
  const offeredGrades = [...new Set(rows.filter((o) => o.offered).map((o) => o.grade))];
  if (m.grade === undefined && offeredGrades.length > 1) {
    throw new Refusal("GRADE_CHOICE_REQUIRED", group.packageId, "UNRESOLVED");
  }
  const accepted: StockRow[] = [];
  for (const row of rows) {
    if (!row.offered) continue;
    if (!row.cellFamily.includes("D-001")) continue;
    const ops = opsFor(group, row);
    if (!ops.every((op) => row.supportedOps.includes(op))) continue;
    const routing = ops.includes("MILL_LONGITUDINAL_PROFILE");
    if (row.actualW < model.minWidthIn || row.actualW > model.maxWidthIn) continue;
    if (row.actualT < model.minThicknessIn) continue;
    if (row.actualT > (routing ? model.maxRouterThicknessIn : model.maxSawThicknessIn)) continue;
    if (group.minimumParentLengthIn !== undefined && row.stockL_in < group.minimumParentLengthIn) continue;
    accepted.push(row);
  }
  need(accepted.length > 0, "NO_MATCHING_BOARD_OFFERING", group.packageId);
  accepted.sort((a, b) => a.sellingPriceUsd - b.sellingPriceUsd || a.stockL_in - b.stockL_in || a.storeSku.localeCompare(b.storeSku));
  return accepted;
}

function weight(model: Model, group: PackageSpec, part: PartSpec, width: number): number {
  return stockEnvelope(group.endCut, part, width, model.maxAngleDeg).stockEnvelopeLengthIn + model.kerfIn;
}

function capacity(model: Model, row: StockRow): number {
  return row.stockL_in - model.kerfIn - model.minRetainedLengthIn;
}

function packOnRow(model: Model, group: PackageSpec, row: StockRow): Assignment[] | null {
  const width = group.finishedWidthIn ?? row.actualW;
  const cap = capacity(model, row);
  const weights = group.parts.map((p) => weight(model, group, p, width));
  if (group.singleParent) {
    const needLength = weights.reduce((s, w) => s + w, 0);
    if (needLength <= cap + EPS) return [{ packageId: group.packageId, stock: row, parts: group.parts }];
    return null;
  }
  const assignments: Assignment[] = [];
  let i = 0;
  while (i < group.parts.length) {
    let used = 0;
    let n = 0;
    while (i + n < group.parts.length && used + (weights[i + n] as number) <= cap + EPS) {
      used += weights[i + n] as number;
      n += 1;
    }
    if (n === 0) return null;
    assignments.push({ packageId: group.packageId, stock: row, parts: group.parts.slice(i, i + n) });
    i += n;
  }
  return assignments;
}

/** Experimental allocation. Not a Store answer. Baseline specimens must not call this. */
export function planJob(model: Model, job: Job, catalog: StockRow[]): Assignment[] {
  const rows = job.conflictParent
    ? [{
        ...job.conflictParent,
        edition: "CONFLICT_STUDY",
      } satisfies StockRow]
    : catalog;
  const assignments: Assignment[] = [];
  for (const group of job.packages) {
    const candidates = eligible(model, rows, group);
    let chosen: Assignment[] | null = null;
    for (const row of candidates) {
      const packed = packOnRow(model, group, row);
      if (packed) {
        chosen = packed;
        break;
      }
    }
    if (!chosen) throw new Refusal("NO_COMPLETE_PLAN_WITH_AVAILABLE_INVENTORY", group.packageId);
    for (const part of group.parts) {
      const produced = chosen.some((a) => a.parts.some((p) => p.partId === part.partId));
      need(produced, "PART_NOT_PLANNED", part.partId);
      const planned = chosen.flatMap((a) => a.parts).find((p) => p.partId === part.partId);
      need(planned?.lengthIn === part.lengthIn, "FEATURE_MOVED_TO_FIT", part.partId);
    }
    assignments.push(...chosen);
  }
  return assignments;
}

export interface StorePlan {
  authority: "STORE_VERIFIED_PLAN";
  physicalRelease: false;
  evidenceClass: string;
  measured: false;
  storeRevision: string;
  requestId: string;
  catalog: string;
  storeStatus: string;
  storeQUsd: number;
  storeMachineSec: number;
  disagreements: string[];
  parents: Array<{
    packageId: string;
    storeSku: string;
    partIds: string[];
    storeSeconds: number;
    remainingLengthIn: number;
    stock: StockRow;
  }>;
}

export function loadStorePlan(path: string): StorePlan {
  const plan = JSON.parse(readFileSync(path, "utf8")) as StorePlan;
  need(plan.authority === "STORE_VERIFIED_PLAN", "STORE_PLAN_AUTHORITY", path);
  need(plan.physicalRelease === false, "PHYSICAL_RELEASE_FORBIDDEN", path);
  need(plan.measured === false, "STORE_PLAN_IS_NOT_A_MEASUREMENT", path);
  need(Array.isArray(plan.parents) && plan.parents.length > 0, "STORE_PLAN_EMPTY", path);
  return plan;
}

function sameCut(a: PackageSpec, b: PackageSpec): boolean {
  return a.endCut.angleDeg === b.endCut.angleDeg
    && a.endCut.endRelation === b.endCut.endRelation
    && a.endCut.lengthDatum === b.endCut.lengthDatum
    && a.endCut.plane === b.endCut.plane
    && a.finishedWidthIn === b.finishedWidthIn
    && JSON.stringify(a.edgePreparation ?? null) === JSON.stringify(b.edgePreparation ?? null);
}

/** Replay Store's parent assignment. Does not select stock and does not move a feature. */
export function consumeStorePlan(job: Job, plan: StorePlan): Assignment[] {
  const assignments: Assignment[] = [];
  for (const parent of plan.parents) {
    const parts: PartSpec[] = [];
    let group: PackageSpec | undefined;
    for (const partId of parent.partIds) {
      let found: { pkg: PackageSpec; part: PartSpec } | undefined;
      for (const pkg of job.packages) {
        const part = pkg.parts.find((item) => item.partId === partId);
        if (part) found = { pkg, part };
      }
      if (!found) throw new Refusal("PLAN_PART_NOT_IN_JOB", partId);
      if (!group) group = found.pkg;
      else if (!sameCut(group, found.pkg)) throw new Refusal("PLAN_MIXES_INCOMPATIBLE_REQUIREMENTS", partId);
      parts.push(found.part);
    }
    if (!group) throw new Refusal("PLAN_PARENT_EMPTY", parent.storeSku);
    assignments.push({
      packageId: group.packageId,
      stock: parent.stock,
      parts,
      storeSeconds: parent.storeSeconds,
    });
  }
  for (const pkg of job.packages) {
    for (const part of pkg.parts) {
      const count = assignments.reduce((sum, row) => sum + row.parts.filter((item) => item.partId === part.partId).length, 0);
      need(count === 1, "PLAN_PART_COVERAGE", part.partId);
    }
  }
  return assignments;
}
