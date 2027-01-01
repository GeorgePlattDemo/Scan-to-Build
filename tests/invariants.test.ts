import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stockEnvelope } from "../src/cycle.js";
import { loadCatalog, loadJob } from "../src/job.js";
import { loadModel } from "../src/model.js";
import { jerkAccelHalf, profileSeconds, trapezoidSeconds } from "../src/motion.js";
import { assertAssignable, lengthClosingError, simulate, type FaultKind, type ProducedPart } from "../src/run.js";
import { Refusal } from "../src/refusal.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const model = loadModel(resolve(root, "config/cell.json"));
const catalog = loadCatalog(resolve(root, "config/catalog.json"));

function run(job: string, boards = 1, seed = 1, fault: FaultKind | null = null) {
  return simulate({
    model,
    job: loadJob(resolve(root, "jobs", job + ".json")),
    catalog,
    boards,
    seed,
    sensitivity: null,
    fault,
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
  assert.throws(() => simulate({ model, job, catalog, boards: 1, seed: 1, sensitivity: null, fault: null }), (error: unknown) => error instanceof Refusal && String(error).includes("UNREGISTERED_OPERATION"));
});

test("angle past the registered limit is refused", () => {
  const job = loadJob(resolve(root, "jobs/brace-16.json"));
  const end = job.packages[0]?.endCut;
  if (!end) throw new Error("missing");
  end.angleDeg = 46;
  assert.throws(() => simulate({ model, job, catalog, boards: 1, seed: 1, sensitivity: null, fault: null }), (error: unknown) => error instanceof Refusal && error.code === "END_ANGLE_OUTSIDE_MODEL");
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
  }
});
