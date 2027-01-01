import { boardCycle, type CycleEvent, type CycleResult, type MachinePose } from "./cycle.js";
import type { Job, PartSpec, StockRow } from "./job.js";
import type { Model } from "./model.js";
import { profileSeconds } from "./motion.js";
import { planJob, consumeStorePlan, type Assignment, type StorePlan } from "./plan.js";
import { Refusal } from "./refusal.js";
import { rngFromSeed, type Rng } from "./rng.js";
import { applyCandidate, type CandidateConfiguration } from "./model.js";

export type FaultKind = "slip" | "lost-contact" | "saw-stall" | "missing-board" | "operator-stop";

export interface Sensitivity {
  authority: "UNREGISTERED_SENSITIVITY";
  physicalRelease: false;
  widthSigmaIn: number;
  bowSigmaIn: number;
  crookSigmaIn: number;
  slipInPerInchAtTwoRoller: number;
  slipMultiplierOneRoller: number;
  cuttingSlipMultiplier: number;
  contactLossBowIn: number;
  correctSubThreshold: boolean;
  reReference: boolean;
}

export interface ProducedPart {
  partId: string;
  nominalLengthIn: number;
  actualLengthIn: number;
  lengthErrorIn: number;
  nominalWidthIn: number;
  actualWidthIn: number;
  widthErrorIn: number;
  featureErrorsIn: Array<{ featureId: string; operationId: string; alongIn: number; acrossIn: number }>;
  conforming: boolean;
  rejectCause: string | null;
}

export interface FeatureRecord {
  featureId: string;
  partId: string;
  operationId: string;
  alongIn: number;
  acrossIn: number;
}

export interface StopRecord {
  operationId: string;
  reason: string;
  safeState: "FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF";
  datumCValid: boolean;
  pose: { C: number; Y: number; A: number; S: number; Z: number | null; RZ: number | null };
  rollerContacts: boolean[] | null;
  recovery: "REJECTED_REFERENCE_TRAVEL_UNREGISTERED" | "RE_REFERENCED_AT_SAW" | "NOT_REQUIRED";
  evidenceClass: "registered-screen" | "candidate-assumption" | "injected-fault" | "not-a-fault";
}

export interface BoardResult {
  boardIndex: number;
  storeSku: string;
  parentIn: number;
  partEnvelopeIn: number;
  kerfIn: number;
  remnantIn: number;
  scrapIn: number;
  seconds: number;
  nominalSeconds: number;
  parts: ProducedPart[];
  stop: StopRecord | null;
  datumCInvalidProductions: number;
  geometricOneRollerOverlays: number;
  oneRollerScreens: number;
  restraintEstablished: false;
  gaps: string[];
  events: CycleEvent[];
  status: "COMPLETED" | "STOPPED" | "MISSING_BOARD";
  endPose: MachinePose;
  featureRecords: FeatureRecord[];
  stockWidthIn: number;
  stockThicknessIn: number;
}

export interface ResourceReport {
  id: string;
  busySec: number;
  idleSec: number;
  blockedSec: number;
  starvedSec: number;
  note: string;
}

export interface RunResult {
  physicalRelease: false;
  label: "modeled, not measured";
  jobId: string;
  seed: number;
  boardsRequested: number;
  variationOn: boolean;
  variationAuthority: string | null;
  fault: FaultKind | null;
  allocationAuthority: "STORE_VERIFIED_PLAN" | "EXPERIMENTAL_ALLOCATION" | "EXPERIMENTAL_CONFLICT_PARENT" | "UNRESOLVED_NO_PLAN";
  evidenceClass: "simulated";
  inputClass: "REGISTERED_MODEL" | "CANDIDATE_ASSUMPTION" | "UNRESOLVED";
  yieldMeaning: string;
  configuration: { id: string; authority: string; adopted: false };
  storeComparison: { storeMachineSec: number; derivedSec: number; deltaSec: number; evidenceClass: "calculated-reproduction-of-store-ledger" } | null;
  nominalJobSeconds: number;
  occupiedSeconds: number;
  boards: BoardResult[];
  resources: ResourceReport[];
  shiftSeconds: number;
  conformingParts: number;
  attemptedParts: number;
  yield: number;
  rejectCauses: Record<string, number>;
  scrapIn: number;
  remnantIn: number;
  partsPerShift: number;
  geometricOneRollerOverlays: number;
  oneRollerScreens: number;
  restraintEstablished: false;
  conflicts: string[];
  unknowns: string[];
  kerfIn: number;
  stations: Array<{ id: string; role: string; xIn: number | null; status: string; assignable: boolean }>;
}

const EPS = 1e-9;

export function assertAssignable(model: Model, stationId: string): void {
  const station = model.stations.find((s) => s.id === stationId);
  if (!station || !station.assignable || station.xIn == null) {
    throw new Refusal("UNREGISTERED_OPERATION:" + stationId, stationId, "UNRESOLVED");
  }
}

function slipMagnitude(commanded: number, contacts: number, cutting: boolean, rng: Rng, sensitivity: Sensitivity): number {
  const rate = sensitivity.slipInPerInchAtTwoRoller
    * (contacts >= 2 ? 1 : sensitivity.slipMultiplierOneRoller)
    * (cutting ? sensitivity.cuttingSlipMultiplier : 1);
  return Math.abs(commanded) * rate * Math.abs(rng.normal());
}

interface Track {
  programC: number;
  boardC: number;
  roller: number;
  datum: boolean;
  pose: { C: number; Y: number; A: number; S: number; Z: number | null; RZ: number | null };
  contacts: boolean[] | null;
  thickness: number;
}

function disagreement(track: Track): number {
  return track.roller - track.boardC;
}

function emptyStop(
  model: Model,
  assignment: Assignment,
  boardIndex: number,
  nominal: CycleResult,
  reason: string,
  drawnWidth: number,
): BoardResult {
  const parts = assignment.parts.map((p) => ({
    partId: p.partId,
    nominalLengthIn: p.lengthIn,
    actualLengthIn: p.lengthIn,
    lengthErrorIn: 0,
    nominalWidthIn: nominal.preparedWidthIn,
    actualWidthIn: drawnWidth,
    widthErrorIn: drawnWidth - nominal.preparedWidthIn,
    featureErrorsIn: [],
    conforming: false,
    rejectCause: reason,
  }));
  return {
    boardIndex,
    storeSku: assignment.stock.storeSku,
    parentIn: assignment.stock.stockL_in,
    partEnvelopeIn: 0,
    kerfIn: 0,
    remnantIn: assignment.stock.stockL_in,
    scrapIn: 0,
    seconds: 0,
    nominalSeconds: nominal.events.reduce((s, e) => s + e.seconds, 0),
    parts,
    stop: {
      operationId: "op-0000",
      reason,
      safeState: "FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF",
      datumCValid: false,
      pose: { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null },
      rollerContacts: null,
      recovery: "NOT_REQUIRED",
      evidenceClass: "not-a-fault",
    },
    datumCInvalidProductions: 0,
    geometricOneRollerOverlays: 0,
    oneRollerScreens: 0,
    restraintEstablished: false,
    gaps: [reason],
    events: [],
    status: "STOPPED",
    endPose: { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null },
    featureRecords: [],
    stockWidthIn: assignment.stock.actualW,
    stockThicknessIn: assignment.stock.actualT,
  };
}

function interpret(
  model: Model,
  assignment: Assignment,
  cycle: CycleResult,
  rng: Rng,
  sensitivity: Sensitivity | null,
  fault: FaultKind | null,
  boardIndex: number,
  drawnWidth: number,
  bow: number,
  crook: number,
  initialPose: MachinePose | undefined,
): BoardResult {
  const track: Track = {
    programC: initialPose?.C ?? 0,
    boardC: initialPose?.C ?? 0,
    roller: initialPose?.C ?? 0,
    datum: false,
    pose: initialPose ? { ...initialPose } : { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null },
    contacts: null,
    thickness: assignment.stock.actualT,
  };
  const events: CycleEvent[] = [];
  let stop: StopRecord | null = null;
  let stopReason: string | null = null;
  let faultArmed = fault;
  let kerfCuts = 0;
  let remnant = assignment.stock.stockL_in;
  let partEnvelope = 0;
  const produced: ProducedPart[] = [];
  let invalidProductions = 0;
  let oneRoller = 0;
  const envelopeOf = new Map(cycle.envelopes.map((e, i) => [assignment.parts[i]?.partId, e]));
  const featureLog: FeatureRecord[] = [];
  const partIdForFeature = (featureId: string): string | null => {
    for (const part of assignment.parts) {
      if (part.spots.some((spot) => spot.featureId === featureId) || part.edgeProfiles.some((edge) => edge.featureId === featureId)) {
        return part.partId;
      }
    }
    return null;
  };

  const halt = (event: CycleEvent, reason: string, recovery: StopRecord["recovery"], evidenceClass: StopRecord["evidenceClass"]): void => {
    const retracts = retract(model, track);
    for (const extra of retracts) events.push(extra);
    stop = {
      operationId: event.operationId,
      reason,
      safeState: "FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF",
      datumCValid: false,
      pose: { ...track.pose },
      rollerContacts: track.contacts,
      recovery,
      evidenceClass,
    };
    stopReason = reason;
    track.datum = false;
  };

  const applyCommand = (delta: number, contacts: number, cutting: boolean, forceSlip: number | null): number => {
    const sign = Math.sign(delta) || 1;
    const slip = forceSlip ?? (sensitivity ? slipMagnitude(delta, contacts, cutting, rng, sensitivity) : 0);
    track.roller += delta;
    track.boardC += delta - sign * slip;
    track.programC += delta;
    return slip;
  };

  const contactsNow = (): number => (track.contacts ? track.contacts.filter(Boolean).length : 2);

  for (const event of cycle.events) {
    if (stop) break;
    const copy: CycleEvent = { ...event, rollerContacts: event.rollerContacts ? [...event.rollerContacts] : undefined };
    if (copy.axis === "C" && copy.kind === "MOVE" && copy.from !== undefined && copy.target !== undefined) {
      const delta = copy.target - copy.from;
      const force = faultArmed === "slip" && track.datum ? model.disagreementThresholdIn + 0.01 : null;
      if (force != null) faultArmed = null;
      applyCommand(delta, contactsNow(), copy.category === "MILL", force);
      if (sensitivity?.correctSubThreshold && Math.abs(track.programC - track.boardC) > 1e-9 && Math.abs(disagreement(track)) <= model.disagreementThresholdIn) {
        const lag = track.programC - track.boardC;
        const extraSlip = slipMagnitude(lag, contactsNow(), false, rng, sensitivity);
        const sign = Math.sign(lag) || 1;
        track.roller += lag;
        track.boardC += lag - sign * extraSlip;
        const corrSeconds = profileSeconds(lag, model.motion.X.velocity, model.motion.X.acceleration, model.motion.X.jerk);
        events.push({
          operationId: copy.operationId + "-corr",
          kind: "MOVE",
          subject: copy.subject,
          seconds: corrSeconds,
          category: "INDEX",
          resource: "FEED",
          axis: "C",
          from: copy.target,
          target: copy.target,
          velocity: model.motion.X.velocity,
          acceleration: model.motion.X.acceleration,
          jerk: model.motion.X.jerk,
          details: { correction: true },
        });
      }
    } else if (copy.kind === "ROUTER_CUT" && copy.from !== undefined && copy.target !== undefined) {
      applyCommand(copy.target - copy.from, contactsNow(), true, null);
    }
    if (copy.axis && copy.target !== undefined && copy.axis !== "C") {
      (track.pose as unknown as Record<string, number | null>)[copy.axis] = copy.target;
    } else if (copy.axis === "C" && copy.target !== undefined) track.pose.C = copy.target;
    if (copy.rollerContacts) {
      track.contacts = copy.rollerContacts;
      if (!copy.rollerContacts.every(Boolean)) oneRoller += 1;
    }
    events.push(copy);
    if (copy.kind === "LOAD_AND_SEAT") {
      track.programC = 0;
      track.boardC = 0;
      track.roller = 0;
      track.pose.C = 0;
      track.datum = false;
    }

    if (copy.establishesDatum) {
      if (Math.abs(disagreement(track)) > model.disagreementThresholdIn) {
        halt(copy, "LOST_REFERENCE", "REJECTED_REFERENCE_TRAVEL_UNREGISTERED", "registered-screen");
        break;
      }
      track.datum = true;
      track.programC = 0;
      track.boardC = 0;
      track.roller = 0;
      track.pose.C = 0;
    }

    if (Math.abs(disagreement(track)) > model.disagreementThresholdIn + EPS) {
      halt(copy, "LOST_REFERENCE", "REJECTED_REFERENCE_TRAVEL_UNREGISTERED", "registered-screen");
      break;
    }

    if (copy.rollerContacts && sensitivity && !copy.rollerContacts.every(Boolean) && bow >= sensitivity.contactLossBowIn) {
      halt(copy, "CANDIDATE_LOST_TRACTION", "REJECTED_REFERENCE_TRAVEL_UNREGISTERED", "candidate-assumption");
      break;
    }
    if (faultArmed === "lost-contact" && copy.kind === "CONTROL_SCREEN") {
      faultArmed = null;
      halt(copy, "LOST_CONTACT_INJECTED", "REJECTED_REFERENCE_TRAVEL_UNREGISTERED", "injected-fault");
      break;
    }
    if (faultArmed === "saw-stall" && copy.separatesPartId) {
      faultArmed = null;
      events.pop();
      halt(copy, "SAW_STALL", "NOT_REQUIRED", "injected-fault");
      break;
    }
    if (faultArmed === "operator-stop" && copy.axis === "Z" && copy.from !== undefined && copy.target !== undefined && copy.target < copy.from) {
      faultArmed = null;
      halt(copy, "OPERATOR_STOP", "NOT_REQUIRED", "injected-fault");
      break;
    }

    if (copy.answersFeatureId) {
      if (!track.datum) {
        invalidProductions += 1;
        halt(copy, "FEATURE_WHILE_DATUM_C_INVALID", "NOT_REQUIRED", "registered-screen");
        break;
      }
      if (!featureLog.some((record) => record.featureId === copy.answersFeatureId)) {
        const partId = partIdForFeature(copy.answersFeatureId);
        if (!partId) {
          halt(copy, "FEATURE_NOT_ON_ASSIGNED_PART", "NOT_REQUIRED", "registered-screen");
          break;
        }
        featureLog.push({
          featureId: copy.answersFeatureId,
          partId,
          operationId: copy.operationId,
          alongIn: track.boardC - track.programC,
          acrossIn: crook,
        });
      }
    }

    if (copy.separatesPartId) {
      if (!track.datum) {
        invalidProductions += 1;
        halt(copy, "CUT_WHILE_DATUM_C_INVALID", "NOT_REQUIRED", "registered-screen");
        break;
      }
      const env = envelopeOf.get(copy.separatesPartId);
      const nominalLength = env?.finishedLengthIn ?? 0;
      const envelope = env?.stockEnvelopeLengthIn ?? nominalLength;
      const lengthError = track.boardC - track.programC;
      const spec = assignment.parts.find((part) => part.partId === copy.separatesPartId);
      const expectedFeatures = (spec?.spots.length ?? 0) + (spec?.edgeProfiles.length ?? 0);
      const recorded = featureLog.filter((record) => record.partId === copy.separatesPartId);
      const featureErrors = recorded.map((record) => ({
        featureId: record.featureId,
        operationId: record.operationId,
        alongIn: record.alongIn,
        acrossIn: record.acrossIn,
      }));
      const stockError = drawnWidth - assignment.stock.actualW;
      const nominalWidth = env?.actualCutWidthIn ?? assignment.stock.actualW;
      const featuresComplete = recorded.length === expectedFeatures;
      const conforming = featuresComplete
        && Math.abs(lengthError) <= model.machineLinearTargetIn + EPS
        && Math.abs(stockError) <= model.machineLinearTargetIn + EPS
        && featureErrors.every((feature) => Math.abs(feature.alongIn) <= model.machineLinearTargetIn + EPS && Math.abs(feature.acrossIn) <= model.machineLinearTargetIn + EPS);
      produced.push({
        partId: copy.separatesPartId,
        nominalLengthIn: nominalLength,
        actualLengthIn: nominalLength + lengthError,
        lengthErrorIn: lengthError,
        nominalWidthIn: nominalWidth,
        actualWidthIn: nominalWidth + stockError,
        widthErrorIn: stockError,
        featureErrorsIn: featureErrors,
        conforming,
        rejectCause: !featuresComplete ? "FEATURE_NOT_RECORDED_AT_OPERATION" : (conforming ? null : "OUT_OF_TOLERANCE"),
      });
      partEnvelope += envelope;
      remnant -= envelope + model.kerfIn;
      kerfCuts += 1;
    }

    if (copy.kind === "SAW_OFF" && copy.subject === "REFERENCE_CUT") {
      kerfCuts = 1;
      remnant = assignment.stock.stockL_in - model.kerfIn;
    }
  }

  if (faultArmed === "operator-stop" && !stop) {
    const last = events[events.length - 1];
    if (last) halt(last, "OPERATOR_STOP", "NOT_REQUIRED", "injected-fault");
  }
  if (faultArmed === "lost-contact" && !stop) {
    const last = events[events.length - 1];
    if (last) halt(last, "LOST_CONTACT_CONDITION_ABSENT", "NOT_REQUIRED", "injected-fault");
  }

  const unproduced = assignment.parts.filter((p) => !produced.some((q) => q.partId === p.partId));
  for (const p of unproduced) {
    produced.push({
      partId: p.partId,
      nominalLengthIn: p.lengthIn,
      actualLengthIn: p.lengthIn,
      lengthErrorIn: 0,
      nominalWidthIn: cycle.preparedWidthIn,
      actualWidthIn: drawnWidth,
      widthErrorIn: drawnWidth - cycle.preparedWidthIn,
      featureErrorsIn: [],
      conforming: false,
      rejectCause: stopReason ?? "NOT_SEPARATED",
    });
  }

  return {
    boardIndex,
    storeSku: assignment.stock.storeSku,
    parentIn: assignment.stock.stockL_in,
    partEnvelopeIn: partEnvelope,
    kerfIn: kerfCuts * model.kerfIn,
    remnantIn: remnant,
    scrapIn: 0,
    seconds: events.reduce((s, e) => s + e.seconds, 0),
    nominalSeconds: cycle.events.reduce((s, e) => s + e.seconds, 0),
    parts: produced,
    stop,
    datumCInvalidProductions: invalidProductions,
    geometricOneRollerOverlays: oneRoller,
    oneRollerScreens: oneRoller,
    restraintEstablished: false,
    gaps: [...new Set(cycle.physicalGaps.map((g) => g.code))],
    events,
    status: stop ? "STOPPED" : "COMPLETED",
    endPose: { ...track.pose },
    featureRecords: featureLog,
    stockWidthIn: assignment.stock.actualW,
    stockThicknessIn: assignment.stock.actualT,
  };
}

function retract(model: Model, track: Track): CycleEvent[] {
  const out: CycleEvent[] = [];
  const add = (axis: "S" | "Z" | "RZ", target: number, velocity: number, acceleration: number, jerk: number | null): void => {
    const from = track.pose[axis];
    if (from == null || Math.abs(from - target) < EPS) return;
    out.push({
      operationId: "safe-" + axis,
      kind: "MOVE",
      subject: "SAFE_STOP",
      seconds: profileSeconds(target - from, velocity, acceleration, jerk),
      category: "FAULT",
      resource: axis === "S" ? "SAW-0" : "TOOL-36",
      axis,
      from,
      target,
      velocity,
      acceleration,
      jerk,
      blocked: true,
    });
    track.pose[axis] = target;
  };
  add("S", 0, model.motion.S.velocity, model.motion.S.acceleration, model.motion.S.jerk);
  const zClear = track.thickness + model.spotClearanceIn;
  const rzClear = track.thickness + model.routerClearanceIn;
  if (track.pose.Z != null && track.pose.Z < zClear - EPS) {
    add("Z", zClear, model.motion.Z.velocity, model.motion.Z.acceleration, model.motion.Z.jerk);
  }
  if (track.pose.RZ != null && track.pose.RZ < rzClear - EPS) {
    add("RZ", rzClear, model.motion.Z.velocity, model.motion.Z.acceleration, model.motion.Z.jerk);
  }
  out.push({
    operationId: "safe-spindle",
    kind: "SPINDLE_OFF",
    subject: "SAFE_STOP",
    seconds: 0,
    category: "FAULT",
    resource: "TOOL-36",
    blocked: true,
  });
  return out;
}

function resourcesOf(model: Model, boards: BoardResult[]): ResourceReport[] {
  let t = 0;
  const busy: Record<string, number> = { FEED: 0, "SAW-0": 0, "TOOL-36": 0 };
  const blocked: Record<string, number> = { FEED: 0, "SAW-0": 0, "TOOL-36": 0 };
  for (const board of boards) {
    for (const event of board.events) {
      t += event.seconds;
      const bucket = event.blocked ? blocked : busy;
      bucket[event.resource] = (bucket[event.resource] ?? 0) + event.seconds;
    }
  }
  const makespan = t;
  const active: ResourceReport[] = ["FEED", "SAW-0", "TOOL-36"].map((id) => {
    const b = busy[id] ?? 0;
    const k = blocked[id] ?? 0;
    return {
      id,
      busySec: b,
      blockedSec: k,
      idleSec: Math.max(0, makespan - b - k),
      starvedSec: 0,
      note: id === "FEED"
        ? "Both registered rollers are one feed. A second board cannot enter until this board releases."
        : "Busy only while this station's axis is moving or its allowance is running.",
    };
  });
  const idleStations = model.stations.filter((s) => !s.assignable).map((s) => ({
    id: s.id,
    busySec: 0,
    idleSec: 0,
    blockedSec: 0,
    starvedSec: makespan,
    note: s.status === "CANDIDATE_ASSUMPTION"
      ? "Candidate coordinate only. No second process is registered, so this station is not scheduled. adopted is false."
      : s.xIn == null
        ? "Position is unresolved. No operation is assigned. Starved for the whole makespan."
        : "Historical or non-cutting station. Not an occupancy resource. Geometric position is not restraint.",
  }));
  return [...active, ...idleStations];
}

export interface RunRequest {
  model: Model;
  job: Job;
  catalog: StockRow[];
  boards: number;
  seed: number;
  sensitivity: Sensitivity | null;
  fault: FaultKind | null;
  storePlan: StorePlan | null;
  candidate: CandidateConfiguration | null;
}

export function simulate(request: RunRequest): RunResult {
  if (request.job.manufacturingDefinition === "UNRESOLVED") return unresolved(request);
  const bound: RunRequest = { ...request, model: applyCandidate(request.model, request.candidate) };
  if (bound.fault === "missing-board") return missing(bound);
  const resolved = resolveAssignments(bound);
  let carried: MachinePose | undefined;
  let nominalJobSeconds = 0;
  const parentDerived: number[] = [];
  for (const assignment of resolved.assignments) {
    const cycle = boardCycle(bound.model, assignment.stock, packageOf(bound.job, assignment), assignment.parts, { pose: carried });
    const seconds = cycle.events.reduce((sum, event) => sum + event.seconds, 0);
    parentDerived.push(seconds);
    nominalJobSeconds += seconds;
    carried = cycle.pose;
  }
  const rng = rngFromSeed(bound.seed);
  const boards: BoardResult[] = [];
  let pose: MachinePose | undefined;
  for (let i = 0; i < bound.boards; i += 1) {
    for (const assignment of resolved.assignments) {
      const board = runOne(bound, assignment, rng, i, pose);
      boards.push(board);
      pose = board.endPose;
    }
  }
  return summarize(bound, boards, nominalJobSeconds, resolved, parentDerived);
}

function resolveAssignments(request: RunRequest): { assignments: Assignment[]; authority: RunResult["allocationAuthority"]; plan: StorePlan | null } {
  const known = new Set(["CROSSCUT", "MITER_LIMITED", "SPOT_ON_LOCATION", "MILL_LONGITUDINAL_PROFILE"]);
  for (const group of request.job.packages) {
    for (const op of group.requiredOps) {
      if (!known.has(op)) throw new Refusal("UNREGISTERED_OPERATION:" + op, group.packageId);
    }
  }
  if (request.job.storePlan) {
    if (!request.storePlan) throw new Refusal("STORE_PLAN_REQUIRED", request.job.id);
    return {
      assignments: consumeStorePlan(request.job, request.storePlan),
      authority: "STORE_VERIFIED_PLAN",
      plan: request.storePlan,
    };
  }
  return {
    assignments: planJob(request.model, request.job, request.catalog),
    authority: request.job.conflictParent ? "EXPERIMENTAL_CONFLICT_PARENT" : "EXPERIMENTAL_ALLOCATION",
    plan: null,
  };
}

function packageOf(job: Job, assignment: Assignment): Job["packages"][number] {
  const found = job.packages.find((p) => p.packageId === assignment.packageId);
  if (!found) throw new Refusal("PACKAGE_MISSING", assignment.packageId);
  return found;
}

function runOne(
  request: RunRequest,
  assignment: Assignment,
  rng: Rng,
  boardIndex: number,
  initialPose: MachinePose | undefined,
): BoardResult {
  const sensitivity = request.sensitivity;
  const drawnWidth = sensitivity ? assignment.stock.actualW + sensitivity.widthSigmaIn * rng.normal() : assignment.stock.actualW;
  const bow = sensitivity ? Math.abs(sensitivity.bowSigmaIn * rng.normal()) : 0;
  const crook = sensitivity ? sensitivity.crookSigmaIn * rng.normal() : 0;
  const nominal = boardCycle(request.model, assignment.stock, packageOf(request.job, assignment), assignment.parts, { pose: initialPose });
  if (!Number.isFinite(drawnWidth) || (sensitivity && (drawnWidth < request.model.minWidthIn || drawnWidth > request.model.maxWidthIn))) {
    return emptyStop(request.model, assignment, boardIndex, nominal, "STOCK_VARIATION_OUTSIDE_ENVELOPE", drawnWidth);
  }
  const cycle = Math.abs(drawnWidth - assignment.stock.actualW) < 1e-12
    ? nominal
    : boardCycle(request.model, assignment.stock, packageOf(request.job, assignment), assignment.parts, { pose: initialPose, cutWidthIn: drawnWidth });
  const interpreted = interpret(request.model, assignment, cycle, rng, sensitivity, request.fault, boardIndex, drawnWidth, bow, crook, initialPose);
  interpreted.nominalSeconds = nominal.events.reduce((s, e) => s + e.seconds, 0);
  return interpreted;
}

function missing(request: RunRequest): RunResult {
  const resolved = resolveAssignments(request);
  const nominalCycles = resolved.assignments.map((assignment) => boardCycle(request.model, assignment.stock, packageOf(request.job, assignment), assignment.parts));
  const nominalJobSeconds = nominalCycles.reduce((sum, cycle) => sum + cycle.events.reduce((n, event) => n + event.seconds, 0), 0);
  const parentDerived = nominalCycles.map((cycle) => cycle.events.reduce((n, event) => n + event.seconds, 0));
  const boards: BoardResult[] = [];
  for (let i = 0; i < request.boards; i += 1) {
    for (let p = 0; p < resolved.assignments.length; p += 1) {
      const assignment = resolved.assignments[p] as Assignment;
      const nominal = nominalCycles[p] as CycleResult;
      boards.push({
        boardIndex: i,
        storeSku: assignment.stock.storeSku,
        parentIn: 0,
        partEnvelopeIn: 0,
        kerfIn: 0,
        remnantIn: 0,
        scrapIn: 0,
        seconds: 0,
        nominalSeconds: nominal.events.reduce((s, e) => s + e.seconds, 0),
        parts: assignment.parts.map((part) => ({
          partId: part.partId,
          nominalLengthIn: part.lengthIn,
          actualLengthIn: part.lengthIn,
          lengthErrorIn: 0,
          nominalWidthIn: nominal.preparedWidthIn,
          actualWidthIn: nominal.preparedWidthIn,
          widthErrorIn: 0,
          featureErrorsIn: [],
          conforming: false,
          rejectCause: "MISSING_BOARD",
        })),
        stop: {
          operationId: "op-0000",
          reason: "MISSING_BOARD",
          safeState: "FEED_HALTED_TOOLS_RETRACTED_SPINDLE_OFF",
          datumCValid: false,
          pose: { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null },
          rollerContacts: null,
          recovery: "NOT_REQUIRED",
          evidenceClass: "not-a-fault",
        },
        datumCInvalidProductions: 0,
        geometricOneRollerOverlays: 0,
        oneRollerScreens: 0,
        restraintEstablished: false,
        gaps: ["MISSING_BOARD"],
        events: [],
        status: "MISSING_BOARD",
        endPose: { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null },
        featureRecords: [],
        stockWidthIn: assignment.stock.actualW,
        stockThicknessIn: assignment.stock.actualT,
      });
    }
  }
  return summarize(request, boards, nominalJobSeconds, resolved, parentDerived);
}

function unresolved(request: RunRequest): RunResult {
  const empty = summarize(request, [], 0, { assignments: [], authority: "UNRESOLVED_NO_PLAN", plan: null }, []);
  empty.inputClass = "UNRESOLVED";
  empty.yieldMeaning = "NO_MANUFACTURING_DEFINITION";
  empty.unknowns = [
    ...(request.job.observations ?? []),
    "No separate Store manufacturing plan was consumed for this specimen. Part lengths were not invented.",
    ...empty.unknowns,
  ];
  return empty;
}

function summarize(
  request: RunRequest,
  boards: BoardResult[],
  nominalJobSeconds: number,
  resolved: { assignments: Assignment[]; authority: RunResult["allocationAuthority"]; plan: StorePlan | null },
  parentDerived: number[],
): RunResult {
  const attempted = boards.reduce((s, b) => s + b.parts.length, 0);
  const conforming = boards.reduce((s, b) => s + b.parts.filter((p) => p.conforming).length, 0);
  const causes: Record<string, number> = {};
  for (const board of boards) {
    for (const part of board.parts) {
      if (!part.conforming) {
        const key = part.rejectCause ?? "UNSTATED";
        causes[key] = (causes[key] ?? 0) + 1;
      }
    }
  }
  const occupied = boards.reduce((s, b) => s + b.seconds, 0);
  const conflicts: string[] = [...(resolved.plan?.disagreements ?? [])];
  if (resolved.authority !== "STORE_VERIFIED_PLAN") {
    conflicts.push("This run used the laboratory allocator. It is not a Store answer and it does not select stock for the baseline specimens.");
  }
  if (request.job.conflictParent) {
    conflicts.push("Parent " + request.job.conflictParent.storeSku + " is a Store Zero specimen. It is not in the Store One catalog. " + request.job.conflictParent.source);
  }
  conflicts.push("Store One C3-FOLLOW-ONE-JOB.md states an 18 in cycle of 86.7691 s. The current store-one core.mjs evaluation does not. The executable model wins.");
  conflicts.push("SUPERVISED-LABORATORY-CELL-TRIAL proposes two saws and up to three routers. store-one core.mjs registers one saw at X=0 and one tool station at X=36. A candidate coordinate does not adopt a second process.");
  const unknowns = [
    "Cleanup allowance beyond the reference kerf is null.",
    "Retained-face versus kerf transform is unregistered. A coordinate reset is not that transform.",
    "Jerk limits are unregistered. Motion is trapezoidal unless a finite jerk is passed as a candidate.",
    "Bow, crook, width and slip magnitudes are unregistered candidate assumptions. A sensitivity fraction is not production yield.",
    "Geometric overlap of a roller with the board span is not contact, traction, or restraint. Restraint evidence is unresolved.",
    "Automatic travel back to the saw after a lost Datum C is unregistered, so the twin rejects instead of inventing that move.",
    "Saw stroke is the virtual width/cos(theta) benchmark, not a measured slide.",
    "Wheel X=30 is a historical nominal station, not an adopted timing input.",
    "Agreement with a Store ledger is mathematical reproduction of a model, not a measured cycle and not physical validation.",
  ];
  const variation = request.sensitivity != null;
  const candidate = request.candidate;
  const storeComparison = resolved.plan
    ? {
      storeMachineSec: resolved.plan.storeMachineSec,
      derivedSec: nominalJobSeconds,
      deltaSec: nominalJobSeconds - resolved.plan.storeMachineSec,
      evidenceClass: "calculated-reproduction-of-store-ledger" as const,
    }
    : null;
  void parentDerived;
  return {
    physicalRelease: false,
    label: "modeled, not measured",
    jobId: request.job.id,
    seed: request.seed,
    boardsRequested: request.boards,
    variationOn: variation,
    variationAuthority: request.sensitivity?.authority ?? null,
    fault: request.fault,
    allocationAuthority: resolved.authority,
    evidenceClass: "simulated",
    inputClass: candidate ? "CANDIDATE_ASSUMPTION" : (resolved.authority === "UNRESOLVED_NO_PLAN" ? "UNRESOLVED" : "REGISTERED_MODEL"),
    yieldMeaning: variation
      ? "SIMULATED_SENSITIVITY_FRACTION_NOT_PRODUCTION_YIELD"
      : "SIMULATED_COMPLETION_NOT_INSPECTED_YIELD",
    configuration: candidate
      ? { id: candidate.id, authority: "CANDIDATE_ASSUMPTION", adopted: false }
      : { id: "REGISTERED_D001_BASELINE", authority: "STORE_ONE_CREATE_MODEL", adopted: false },
    storeComparison,
    nominalJobSeconds,
    occupiedSeconds: occupied,
    boards,
    resources: resourcesOf(request.model, boards),
    shiftSeconds: request.model.shiftSeconds,
    conformingParts: conforming,
    attemptedParts: attempted,
    yield: attempted === 0 ? 0 : conforming / attempted,
    rejectCauses: causes,
    scrapIn: boards.reduce((s, b) => s + b.scrapIn, 0),
    remnantIn: boards.reduce((s, b) => s + b.remnantIn, 0),
    partsPerShift: occupied > 0 ? (conforming / occupied) * request.model.shiftSeconds : 0,
    geometricOneRollerOverlays: boards.reduce((s, b) => s + b.geometricOneRollerOverlays, 0),
    oneRollerScreens: boards.reduce((s, b) => s + b.oneRollerScreens, 0),
    restraintEstablished: false,
    conflicts,
    unknowns,
    kerfIn: request.model.kerfIn,
    stations: request.model.stations.map((s) => ({
      id: s.id,
      role: s.role,
      xIn: s.xIn,
      status: s.status,
      assignable: s.assignable,
    })),
  };
}

export function lengthClosingError(board: BoardResult): number {
  return board.partEnvelopeIn + board.kerfIn + board.remnantIn + board.scrapIn - board.parentIn;
}

export type { PartSpec };
