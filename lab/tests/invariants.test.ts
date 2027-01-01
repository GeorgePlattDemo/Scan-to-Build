import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stockEnvelope } from "../src/cycle.js";
import { loadCatalog, loadJob } from "../src/job.js";
import { applyCandidate, loadModel, type CandidateConfiguration } from "../src/model.js";
import { loadStorePlan } from "../src/plan.js";
import { jerkAccelHalf, profileSeconds, trapezoidSeconds } from "../src/motion.js";
import { assertAssignable, lengthClosingError, simulate, type FaultKind, type ProducedPart, type Sensitivity } from "../src/run.js";
import { Refusal } from "../src/refusal.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const model = loadModel(resolve(root, "config/cell.json"));
const catalog = loadCatalog(resolve(root, "config/catalog.json"));

function run(jobName: string, boards = 1, seed = 1, fault: FaultKind | null = null, sensitivity: Sensitivity | null = null, candidate: CandidateConfiguration | null = null) {
  const job = loadJob(resolve(root, "jobs", jobName + ".json"));
  const storePlan = job.storePlan ? loadStorePlan(resolve(root, job.storePlan)) : null;
  return simulate({
    model: applyCandidate(model, candidate),
    job,
    catalog,
    boards,
    seed,
    sensitivity,
    fault,
    storePlan,
    candidate,
  });
}

test("trapezoid matches the registered long and short formulas", () => {
  assert.equal(trapezoidSeconds(0, 8, 32), 0);
  assert.equal(trapezoidSeconds(100, 8, 32), 100 / 8 + 8 / 32);
  assert.equal(trapezoidSeconds(0.5, 8, 32), 2 * Math.sqrt(0.5 / 32));
  const eased = profileSeconds(10, 8, 32, 50);
  const trap = profileSeconds(10, 8, 32, null);
  assert.ok(eased > trap);
  assert.ok(Math.abs(profileSeconds(10, 8, 32, 1e9) - trap) < 1e-3);
  const half = jerkAccelHalf(4, 32, 80);
  assert.ok(half.s > 0 && half.t > 0);
});

test("length datums follow the registered convention only", () => {
  const part = { partId: "P", lengthIn: 18, spots: [], edgeProfiles: [] };
  const longLong = stockEnvelope({
    angleDeg: 30, endRelation: "parallel", lengthDatum: "long-long-outer-edge", plane: "miter-face",
  }, part, 3.5, 45);
  assert.equal(longLong.stockEnvelopeLengthIn, 18);
  const longShort = stockEnvelope({
    angleDeg: 30, endRelation: "parallel", lengthDatum: "long-point-to-short-point",
    plane: "miter-face", endPointOrientation: "long-to-short",
  }, part, 3.5, 45);
  assert.ok(Math.abs(longShort.stockEnvelopeLengthIn - (18 + 3.5 * Math.tan(Math.PI / 6))) < 1e-12);
  assert.throws(() => stockEnvelope({
    angleDeg: 30, endRelation: "parallel", lengthDatum: "made-up", plane: "miter-face",
  }, part, 3.5, 45), (error: unknown) => error instanceof Refusal && error.code === "LENGTH_DATUM_GEOMETRY_UNRESOLVED");
});

test("unregistered station and operation are refused", () => {
  assert.throws(() => assertAssignable(model, "SAW-1"), (error: unknown) => error instanceof Refusal);
  const job = loadJob(resolve(root, "jobs/brace-16.json"));
  job.packages[0]?.requiredOps.push("THROUGH_HOLE");
  assert.throws(() => simulate({ model, job, catalog, boards: 1, seed: 1, sensitivity: null, fault: null, storePlan: null, candidate: null }), (error: unknown) => error instanceof Refusal && String(error).includes("UNREGISTERED_OPERATION"));
});

test("angle past the registered limit is refused", () => {
  const job = loadJob(resolve(root, "jobs/brace-16.json"));
  const end = job.packages[0]?.endCut;
  if (!end) throw new Error("missing");
  end.angleDeg = 46;
  const storePlan = loadStorePlan(resolve(root, job.storePlan ?? ""));
  assert.throws(() => simulate({ model, job, catalog, boards: 1, seed: 1, sensitivity: null, fault: null, storePlan, candidate: null }), (error: unknown) => error instanceof Refusal && error.code === "END_ANGLE_OUTSIDE_MODEL");
});

test("nominal braces conserve length, keep datum, and do not resize parts", () => {
  for (const name of ["brace-16", "brace-18"]) {
    const result = run(name);
    assert.equal(result.physicalRelease, false);
    assert.equal(result.boards.length, 1);
    const board = result.boards[0];
    if (!board) throw new Error("missing board");
    assert.ok(Math.abs(lengthClosingError(board)) < 1e-9);
    assert.equal(board.datumCInvalidProductions, 0);
    assert.equal(board.stop, null);
    const job = loadJob(resolve(root, "jobs", name + ".json"));
    for (const part of job.packages[0]?.parts ?? []) {
      const made: ProducedPart | undefined = board.parts.find((item) => item.partId === part.partId);
      assert.equal(made?.nominalLengthIn, part.lengthIn);
      assert.equal(made?.conforming, true);
    }
  }
});

test("the same seed repeats and a different seed is not required to", () => {
  const a = run("brace-16", 3, 7);
  const b = run("brace-16", 3, 7);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test("faults end in a safe state and do not emit a part after Datum C is lost", () => {
  for (const fault of ["slip", "lost-contact", "saw-stall", "missing-board", "operator-stop"] as const) {
    const result = run("brace-16", 1, 3, fault);
    const board = result.boards[0];
    if (!board) throw new Error("missing");
    assert.ok(board.stop);
    assert.equal(board.stop?.safeState, "FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF");
    assert.equal(board.datumCInvalidProductions, 0);
    assert.ok(board.parts.every((p) => p.conforming === false));
    if (fault !== "missing-board") assert.ok(Math.abs(lengthClosingError(board)) < 1e-6);
    else assert.equal(lengthClosingError(board), 0);
  }
});

test("short Store Zero parent is a conflict case and shows one-roller contact", () => {
  const result = run("brace-16-store-zero-parent");
  assert.ok(result.oneRollerScreens > 0);
  assert.ok(result.conflicts.some((c) => c.includes("not in the Store One catalog")));
  const board = result.boards[0];
  if (!board) throw new Error("missing");
  assert.ok(Math.abs(lengthClosingError(board)) < 1e-9);
});

test("alcove nests without changing a part length", () => {
  const result = run("alcove");
  const job = loadJob(resolve(root, "jobs/alcove.json"));
  const wanted = job.packages.flatMap((p) => p.parts.map((part) => part.lengthIn)).sort((a, b) => a - b);
  const made = result.boards.flatMap((b) => b.parts.map((p) => p.nominalLengthIn)).sort((a, b) => a - b);
  assert.deepEqual(made, wanted);
  for (const board of result.boards) assert.ok(Math.abs(lengthClosingError(board)) < 1e-6);
});

test("source does not embed the published brace seconds", () => {
  const files = readdirSync(resolve(root, "src")).filter((name) => name.endsWith(".ts"));
  for (const name of files) {
    const text = readFileSync(resolve(root, "src", name), "utf8");
    assert.equal(text.includes("86.519"), false, name);
    assert.equal(text.includes("86.469"), false, name);
  }
});

test("calibration stays inside half a second of the cited times", () => {
  const targets = JSON.parse(readFileSync(resolve(root, "config/calibration-targets.json"), "utf8")) as {
    toleranceSec: number;
    cases: Array<{ job: string; citedSeconds: number }>;
  };
  for (const item of targets.cases) {
    const result = run(item.job);
    assert.ok(Math.abs(result.nominalJobSeconds - item.citedSeconds) <= targets.toleranceSec);
    assert.equal(result.evidenceClass, "simulated");
    assert.equal(result.storeComparison?.evidenceClass, "calculated-reproduction-of-store-ledger");
  }
});

test("baseline replays the Store plan and does not re-select stock", () => {
  const reference = run("brace-16");
  const baseCatalog = run("brace-16-store-one-catalog");
  assert.equal(reference.allocationAuthority, "STORE_VERIFIED_PLAN");
  assert.equal(baseCatalog.allocationAuthority, "STORE_VERIFIED_PLAN");
  assert.equal(reference.boards[0]?.storeSku, "STB-ZERO-SPF-2X4-60-001");
  assert.equal(baseCatalog.boards[0]?.storeSku, "SPF-2X4-8");
  assert.ok(reference.storeComparison && Math.abs(reference.storeComparison.deltaSec) < 1e-6);
  assert.equal(reference.restraintEstablished, false);
  const alcove = run("alcove");
  const select = run("alcove-select-1");
  assert.equal(alcove.boards.length, 8);
  assert.equal(select.boards.length, 10);
  assert.ok(alcove.storeComparison && Math.abs(alcove.storeComparison.deltaSec) < 1e-4);
  assert.notEqual(alcove.nominalJobSeconds, select.nominalJobSeconds);
});

test("spot error is recorded at the spot operation, not copied from the later cut", () => {
  const result = run("brace-16");
  const board = result.boards[0];
  if (!board) throw new Error("missing");
  const spot = board.featureRecords.find((record) => record.featureId === "SPOT-1");
  const part = board.parts.find((item) => item.partId === "PART-1");
  assert.ok(spot && part);
  assert.equal(part?.featureErrorsIn[0]?.operationId, spot?.operationId);
  assert.ok(spot && !spot.operationId.startsWith("safe"));
  const saw = board.events.find((event) => event.separatesPartId === "PART-1");
  assert.notEqual(spot?.operationId, saw?.operationId);
  const sensitivity = JSON.parse(readFileSync(resolve(root, "config/sensitivity.json"), "utf8")) as Sensitivity;
  sensitivity.slipInPerInchAtTwoRoller = 0.0002;
  sensitivity.contactLossBowIn = 100;
  let separated = false;
  for (let seed = 1; seed <= 40 && !separated; seed += 1) {
    const varied = run("brace-16", 1, seed, null, sensitivity);
    const variedBoard = varied.boards[0];
    const variedPart = variedBoard?.parts.find((item) => item.partId === "PART-1" && item.rejectCause !== "NOT_SEPARATED" && item.rejectCause !== "LOST_REFERENCE" && item.rejectCause !== "CANDIDATE_LOST_TRACTION");
    const variedSpot = variedPart?.featureErrorsIn.find((feature) => feature.featureId === "SPOT-1");
    if (variedPart && variedSpot && Math.abs(variedSpot.alongIn - variedPart.lengthErrorIn) > 1e-9) separated = true;
  }
  assert.equal(separated, true);
});

test("a changed length does not move an unrelated spot", () => {
  const job = loadJob(resolve(root, "jobs/brace-16.json"));
  const original = JSON.parse(JSON.stringify(job)) as typeof job;
  const part = job.packages[0]?.parts[0];
  if (!part) throw new Error("missing");
  part.lengthIn = 17;
  assert.equal(job.packages[0]?.endCut.angleDeg, original.packages[0]?.endCut.angleDeg);
  assert.equal(job.packages[0]?.parts[1]?.lengthIn, 16);
  assert.equal(part.spots[0]?.xIn, 8);
  const storePlan = loadStorePlan(resolve(root, job.storePlan ?? ""));
  assert.throws(() => simulate({ model, job, catalog, boards: 1, seed: 1, sensitivity: null, fault: null, storePlan, candidate: null }), (error: unknown) => error instanceof Refusal && error.code === "CENTERED_SPOT_LOCATION_MISMATCH");
});

test("a candidate tool position is not adopted and does change the calculated index", () => {
  const candidate = JSON.parse(readFileSync(resolve(root, "config/candidate-tool-x-48.json"), "utf8")) as CandidateConfiguration;
  const baseline = run("brace-16");
  const moved = run("brace-16", 1, 1, null, null, candidate);
  assert.equal(moved.configuration.adopted, false);
  assert.equal(moved.configuration.authority, "CANDIDATE_ASSUMPTION");
  assert.ok(Math.abs(moved.nominalJobSeconds - baseline.nominalJobSeconds) > 0.01);
  const saw = JSON.parse(readFileSync(resolve(root, "config/candidate-saw-1-x-72.json"), "utf8")) as CandidateConfiguration;
  const placed = run("brace-16", 1, 1, null, null, saw);
  assert.equal(placed.nominalJobSeconds, baseline.nominalJobSeconds);
  const station = placed.stations.find((item) => item.id === "SAW-1");
  assert.equal(station?.xIn, 72);
  assert.equal(station?.assignable, false);
  assert.ok((placed.resources.find((item) => item.id === "SAW-1")?.starvedSec ?? 0) > 0);
});

test("critical-fit observations do not invent a manufacturing plan", () => {
  const result = run("critical-fit-alcove");
  assert.equal(result.allocationAuthority, "UNRESOLVED_NO_PLAN");
  assert.equal(result.boards.length, 0);
  assert.equal(result.physicalRelease, false);
  assert.ok(result.unknowns.some((line) => line.includes("does not invent")));
});
