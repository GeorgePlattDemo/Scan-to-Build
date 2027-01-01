import { readFileSync } from "node:fs";
import { need } from "./refusal.js";

export interface SpotFeature {
  featureId: string;
  kind: "SPOT_ON_LOCATION";
  xIn: number;
  locationRule?: string;
  acrossWidthRule?: string;
  insetFromEdgeIn?: number;
  toolDiameterIn?: number;
  fullDiameterDepthIn?: number;
}

export interface EdgeProfile {
  featureId: string;
  kind: "MILL_LONGITUDINAL_PROFILE";
  pathLengthIn: number;
  yIn: number;
  totalDepthIn: number;
}

export interface PartSpec {
  partId: string;
  lengthIn: number;
  spots: SpotFeature[];
  edgeProfiles: EdgeProfile[];
}

export interface EndCut {
  angleDeg: number;
  endRelation: string;
  lengthDatum: string;
  plane: string;
  endPointOrientation?: string;
}

export interface PackageSpec {
  packageId: string;
  material: { species: string; form?: string; nominalT: number; nominalW: number; grade?: string };
  endCut: EndCut;
  finishedWidthIn?: number;
  edgePreparation?: { farEdgeRemovalIn: number; fenceEdgeRemovalIn: number };
  minimumParentLengthIn?: number;
  singleParent: boolean;
  requiredOps: string[];
  parts: PartSpec[];
}

export interface ConflictParent {
  authority: string;
  storeSku: string;
  description: string;
  species: string;
  grade: string;
  form: string;
  nominalT: number;
  nominalW: number;
  actualT: number;
  actualW: number;
  stockL_in: number;
  sellingPriceUsd: number;
  onHand: number;
  offered: boolean;
  cellFamily: string[];
  supportedOps: string[];
  source: string;
}

export interface Job {
  id: string;
  title: string;
  physicalRelease: false;
  label: "modeled, not measured";
  source: string;
  /** Relative to the lab root, for example plans/reference-master-syo-16.json. */
  storePlan?: string;
  /** UNRESOLVED means no manufacturing definition is being invented for this specimen. */
  manufacturingDefinition?: "UNRESOLVED";
  observations?: string[];
  packages: PackageSpec[];
  conflictParent?: ConflictParent;
  nonCellItems: Array<{ lineId: string; qty: number; note: string }>;
}

export interface StockRow {
  storeSku: string;
  description: string;
  species: string;
  grade: string;
  form: string;
  nominalT: number;
  nominalW: number;
  actualT: number;
  actualW: number;
  stockL_in: number;
  sellingPriceUsd: number;
  onHand: number;
  offered: boolean;
  cellFamily: string[];
  supportedOps: string[];
  edition: string;
  source?: string;
}

export function loadJob(path: string): Job {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Job;
  need(raw.physicalRelease === false, "PHYSICAL_RELEASE_FORBIDDEN", raw.id ?? "job");
  need(typeof raw.id === "string" && raw.id.length > 0, "JOB_ID_REQUIRED", "job", "UNRESOLVED");
  raw.nonCellItems ??= [];
  raw.observations ??= [];
  if (raw.manufacturingDefinition === "UNRESOLVED") {
    raw.packages ??= [];
    return raw;
  }
  need(Array.isArray(raw.packages) && raw.packages.length > 0, "PACKAGES_REQUIRED", raw.id, "UNRESOLVED");
  for (const pkg of raw.packages) {
    for (const part of pkg.parts) {
      part.spots ??= [];
      part.edgeProfiles ??= [];
      for (const spot of part.spots) {
        need(spot.kind === "SPOT_ON_LOCATION", "UNREGISTERED_OPERATION:" + spot.kind, spot.featureId);
      }
      for (const profile of part.edgeProfiles) {
        need(profile.kind === "MILL_LONGITUDINAL_PROFILE", "UNREGISTERED_OPERATION:" + profile.kind, profile.featureId);
      }
    }
  }
  return raw;
}

export function loadCatalog(path: string): StockRow[] {
  const raw = JSON.parse(readFileSync(path, "utf8")) as { physicalRelease: boolean; boards: StockRow[] };
  need(raw.physicalRelease === false, "PHYSICAL_RELEASE_FORBIDDEN", "catalog");
  return raw.boards;
}
