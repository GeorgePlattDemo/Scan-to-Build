import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog, loadJob } from "./job.js";
import { loadModel, type CandidateConfiguration } from "./model.js";
import { loadStorePlan } from "./plan.js";
import { renderReport } from "./report.js";
import { simulate, type FaultKind, type Sensitivity } from "./run.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function jobPath(name: string): string {
  if (name.endsWith(".json")) return resolve(name);
  return resolve(root, "jobs", name + ".json");
}

function loadSensitivity(path: string | undefined): Sensitivity | null {
  if (!path) return null;
  const raw = JSON.parse(readFileSync(path, "utf8")) as Sensitivity;
  if (raw.physicalRelease !== false || raw.authority !== "UNREGISTERED_SENSITIVITY") {
    throw new Error("SENSITIVITY_FILE_MUST_STAY_UNREGISTERED");
  }
  return raw;
}

function loadCandidate(path: string | undefined): CandidateConfiguration | null {
  if (!path) return null;
  const raw = JSON.parse(readFileSync(path, "utf8")) as CandidateConfiguration;
  if (raw.physicalRelease !== false || raw.adopted !== false || raw.authority !== "CANDIDATE_ASSUMPTION") {
    throw new Error("CANDIDATE_MUST_STAY_UNADOPTED");
  }
  return raw;
}

function runJob(name: string, boards: number, seed: number, sensitivity: Sensitivity | null, fault: FaultKind | null, candidate: CandidateConfiguration | null) {
  const model = loadModel(resolve(root, "config/cell.json"));
  const catalog = loadCatalog(resolve(root, "config/catalog.json"));
  const job = loadJob(jobPath(name));
  const storePlan = job.storePlan ? loadStorePlan(resolve(root, job.storePlan)) : null;
  return simulate({ model, job, catalog, boards, seed, sensitivity, fault, storePlan, candidate });
}

const [command, name] = process.argv.slice(2);
if (command === "calibrate") {
  const targets = JSON.parse(readFileSync(resolve(root, "config/calibration-targets.json"), "utf8")) as {
    toleranceSec: number;
    cases: Array<{ job: string; citedSeconds: number; display: string }>;
  };
  let failed = false;
  for (const item of targets.cases) {
    const result = runJob(item.job, 1, 1, null, null, null);
    const delta = result.nominalJobSeconds - item.citedSeconds;
    const pass = Math.abs(delta) <= targets.toleranceSec;
    if (!pass) failed = true;
    console.log(`${pass ? "REPRODUCED" : "FAIL"} ${item.job} derived ${result.nominalJobSeconds.toFixed(6)} s cited ${item.citedSeconds} (${item.display}) delta ${delta.toFixed(6)} s`);
    console.log("  evidence: calculated reproduction of the registered motion model, not a measured time and not physical validation");
  }
  process.exit(failed ? 1 : 0);
}

if (command === "run" && name) {
  const boards = Number(arg("--boards") ?? "1");
  const seed = Number(arg("--seed") ?? "1");
  const faultName = arg("--fault");
  const faults = ["slip", "lost-contact", "saw-stall", "missing-board", "operator-stop"] as const;
  const fault = faultName ? faults.find((f) => f === faultName) ?? null : null;
  if (faultName && !fault) throw new Error("UNKNOWN_FAULT");
  if (!Number.isInteger(boards) || boards < 1) throw new Error("BOARDS_REQUIRED");
  if (!Number.isInteger(seed)) throw new Error("SEED_MUST_BE_INTEGER");
  const sensitivity = loadSensitivity(arg("--variation"));
  const candidate = loadCandidate(arg("--candidate"));
  const result = runJob(name, boards, seed, sensitivity, fault, candidate);
  const outDir = resolve(arg("--out") ?? resolve(root, "out"));
  mkdirSync(outDir, { recursive: true });
  const stem = `${result.jobId}-seed${seed}`;
  writeFileSync(resolve(outDir, stem + ".json"), JSON.stringify(result, null, 2));
  writeFileSync(resolve(outDir, stem + ".html"), renderReport(result));
  console.log(JSON.stringify({
    label: result.label,
    physicalRelease: result.physicalRelease,
    jobId: result.jobId,
    allocationAuthority: result.allocationAuthority,
    evidenceClass: result.evidenceClass,
    yieldMeaning: result.yieldMeaning,
    restraintEstablished: result.restraintEstablished,
    configuration: result.configuration,
    storeComparison: result.storeComparison,
    nominalJobSeconds: result.nominalJobSeconds,
    occupiedSeconds: result.occupiedSeconds,
    yield: result.yield,
    conformingParts: result.conformingParts,
    attemptedParts: result.attemptedParts,
    partsPerShift: result.partsPerShift,
    oneRollerScreens: result.oneRollerScreens,
    rejectCauses: result.rejectCauses,
    report: resolve(outDir, stem + ".html"),
  }, null, 2));
} else {
  console.error("usage: sim run <job> --boards N --seed S [--variation file] [--candidate file] [--fault slip|lost-contact|saw-stall|missing-board|operator-stop]");
  console.error("       sim calibrate");
  process.exit(1);
}
