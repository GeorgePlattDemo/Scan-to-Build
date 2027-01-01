import { readFileSync } from "node:fs";
import { need, Refusal } from "./refusal.js";

interface CitedNumber {
  value: number | null;
  source: string;
}

interface CitedString {
  value: string;
  source: string;
}

interface AxisCited {
  velocity: CitedNumber;
  acceleration: CitedNumber;
  jerk: CitedNumber;
}

export interface Station {
  id: string;
  role: string;
  xIn: number | null;
  status: string;
  assignable: boolean;
  source: string;
}

export interface Model {
  physicalRelease: false;
  label: "modeled, not measured";
  machineLinearTargetIn: number;
  loadSeatSec: number;
  releaseLabelSec: number;
  motion: Record<"X" | "Y" | "A" | "S" | "Z", { velocity: number; acceleration: number; jerk: number | null }>;
  angleSettleSec: number;
  clampSec: number;
  sawOffSec: number;
  referenceCaptureSec: number;
  positionVerifySec: number;
  spindleReadySec: number;
  sawDiameterIn: number;
  sawRpm: number;
  sawTeeth: number;
  sawChipLoadIn: number;
  sawFinishFactor: number;
  sawApproachIn: number;
  kerfIn: number;
  maxAngleDeg: number;
  strokeBasis: string;
  spotDiameterIn: number;
  spotRpm: number;
  spotFeedPerRevIn: number;
  spotPointAngleDeg: number;
  spotFullDiameterDepthIn: number;
  spotMaximumFullDiameterDepthIn: number;
  spotClearanceIn: number;
  spotInsetsIn: number[];
  routerDiameterIn: number;
  routerPassDepthIn: number;
  routerFeedInPerMin: number;
  routerPlungeFeedInPerMin: number;
  routerClearanceIn: number;
  routerStartupSec: number;
  routerMaxProfileLengthIn: number;
  routerMaxRadialRemovalPerSideIn: number;
  routerMaxTravelYIn: number;
  sawXIn: number;
  toolXIn: number;
  rollersXIn: number[];
  wheelXIn: number | null;
  stations: Station[];
  minWidthIn: number;
  maxWidthIn: number;
  minThicknessIn: number;
  maxSawThicknessIn: number;
  maxRouterThicknessIn: number;
  minRetainedLengthIn: number;
  faceConvention: string;
  cleanupAllowanceIn: number | null;
  disagreementThresholdIn: number;
  shiftSeconds: number;
  wheelCircumferenceMm: number;
  wheelSteps: number;
}

function num(c: CitedNumber, path: string, allowNull = false): number | null {
  need(typeof c?.source === "string" && c.source.length > 0, "CITATION_REQUIRED:" + path, path, "UNRESOLVED");
  if (c.value == null) {
    need(allowNull, "VALUE_UNRESOLVED:" + path, path, "UNRESOLVED");
    return null;
  }
  need(typeof c.value === "number" && Number.isFinite(c.value), "NUMBER_REQUIRED:" + path, path, "UNRESOLVED");
  return c.value;
}

function cited(record: Record<string, CitedNumber>, key: string): CitedNumber {
  const value = record[key];
  if (!value) throw new Refusal("VALUE_UNRESOLVED:" + key, key, "UNRESOLVED");
  return value;
}

function req(c: CitedNumber, path: string): number {
  const value = num(c, path, false);
  if (value == null) throw new Refusal("VALUE_UNRESOLVED:" + path, path, "UNRESOLVED");
  return value;
}

export function loadModel(path: string): Model {
  const raw = JSON.parse(readFileSync(path, "utf8")) as {
    physicalRelease: boolean;
    label: string;
    machineLinearTargetIn: CitedNumber;
    handling: { loadSeatSec: CitedNumber; releaseLabelSec: CitedNumber };
    motion: Record<"X" | "Y" | "A" | "S" | "Z", AxisCited>;
    allowances: Record<string, CitedNumber>;
    saw: Record<string, CitedNumber | CitedString>;
    spot: Record<string, CitedNumber> & { insetsIn: { value: number[]; source: string } };
    router: Record<string, CitedNumber>;
    stations: Array<{ id: string; role: string; xIn: CitedNumber; status: string; assignable: boolean }>;
    wheel: { circumferenceMm: CitedNumber; stepsPerRevolution: CitedNumber };
    stock: Record<string, CitedNumber>;
    faceConvention: CitedString;
    cleanupAllowanceIn: CitedNumber;
    disagreementThresholdIn: CitedNumber;
    shiftSeconds: CitedNumber;
  };
  need(raw.physicalRelease === false, "PHYSICAL_RELEASE_FORBIDDEN", "cell");
  need(raw.label === "modeled, not measured", "LABEL_REQUIRED", "cell");
  const motion = {} as Model["motion"];
  for (const axis of ["X", "Y", "A", "S", "Z"] as const) {
    const a = raw.motion[axis];
    motion[axis] = {
      velocity: req(a.velocity, "motion." + axis + ".velocity"),
      acceleration: req(a.acceleration, "motion." + axis + ".acceleration"),
      jerk: num(a.jerk, "motion." + axis + ".jerk", true),
    };
  }
  const stations: Station[] = raw.stations.map((s) => ({
    id: s.id,
    role: s.role,
    xIn: num(s.xIn, "station." + s.id, true),
    status: s.status,
    assignable: s.assignable,
    source: s.xIn.source,
  }));
  for (const s of stations) {
    if (s.assignable) need(s.xIn != null, "ASSIGNABLE_STATION_WITHOUT_POSITION:" + s.id, s.id, "UNRESOLVED");
  }
  const sawX = stations.find((s) => s.id === "SAW-0");
  const tool = stations.find((s) => s.id === "TOOL-36");
  const rollers = stations.filter((s) => s.role === "roller").map((s) => s.xIn);
  need(sawX?.xIn != null && tool?.xIn != null, "REGISTERED_STATION_MISSING", "cell", "UNRESOLVED");
  if (sawX == null || sawX.xIn == null || tool == null || tool.xIn == null) {
    throw new Refusal("REGISTERED_STATION_MISSING", "cell", "UNRESOLVED");
  }
  const sawXIn = sawX.xIn;
  const toolXIn = tool.xIn;
  need(rollers.length === 2 && rollers.every((x) => x != null), "ROLLERS_REQUIRED", "cell", "UNRESOLVED");
  const rollerX = stations.filter((s) => s.role === "roller").map((s) => s.xIn).filter((x): x is number => x != null);
  const stroke = raw.saw.strokeBasis as CitedString;
  need(stroke.value === "VIRTUAL_WIDTH_OVER_COSINE_BENCHMARK", "STROKE_BASIS_NOT_REGISTERED", "saw", "UNRESOLVED");
  const face = raw.faceConvention;
  return {
    physicalRelease: false,
    label: "modeled, not measured",
    machineLinearTargetIn: req(raw.machineLinearTargetIn, "machineLinearTargetIn"),
    loadSeatSec: req(raw.handling.loadSeatSec, "handling.loadSeatSec"),
    releaseLabelSec: req(raw.handling.releaseLabelSec, "handling.releaseLabelSec"),
    motion,
    angleSettleSec: req(cited(raw.allowances, "angleSettleSec"), "allowances.angleSettleSec"),
    clampSec: req(cited(raw.allowances, "clampSec"), "allowances.clampSec"),
    sawOffSec: req(cited(raw.allowances, "sawOffSec"), "allowances.sawOffSec"),
    referenceCaptureSec: req(cited(raw.allowances, "referenceCaptureSec"), "allowances.referenceCaptureSec"),
    positionVerifySec: req(cited(raw.allowances, "positionVerifySec"), "allowances.positionVerifySec"),
    spindleReadySec: req(cited(raw.allowances, "spindleReadySec"), "allowances.spindleReadySec"),
    sawDiameterIn: req(cited(raw.saw as Record<string, CitedNumber>, "diameterIn"), "saw.diameterIn"),
    sawRpm: req(cited(raw.saw as Record<string, CitedNumber>, "rpm"), "saw.rpm"),
    sawTeeth: req(cited(raw.saw as Record<string, CitedNumber>, "teeth"), "saw.teeth"),
    sawChipLoadIn: req(cited(raw.saw as Record<string, CitedNumber>, "chipLoadIn"), "saw.chipLoadIn"),
    sawFinishFactor: req(cited(raw.saw as Record<string, CitedNumber>, "finishFactor"), "saw.finishFactor"),
    sawApproachIn: req(cited(raw.saw as Record<string, CitedNumber>, "approachIn"), "saw.approachIn"),
    kerfIn: req(cited(raw.saw as Record<string, CitedNumber>, "kerfIn"), "saw.kerfIn"),
    maxAngleDeg: req(cited(raw.saw as Record<string, CitedNumber>, "maxAngleDeg"), "saw.maxAngleDeg"),
    strokeBasis: stroke.value,
    spotDiameterIn: req(cited(raw.spot, "diameterIn"), "spot.diameterIn"),
    spotRpm: req(cited(raw.spot, "rpm"), "spot.rpm"),
    spotFeedPerRevIn: req(cited(raw.spot, "feedPerRevIn"), "spot.feedPerRevIn"),
    spotPointAngleDeg: req(cited(raw.spot, "pointAngleDeg"), "spot.pointAngleDeg"),
    spotFullDiameterDepthIn: req(cited(raw.spot, "fullDiameterDepthIn"), "spot.fullDiameterDepthIn"),
    spotMaximumFullDiameterDepthIn: req(cited(raw.spot, "maximumFullDiameterDepthIn"), "spot.maximumFullDiameterDepthIn"),
    spotClearanceIn: req(cited(raw.spot, "clearanceIn"), "spot.clearanceIn"),
    spotInsetsIn: raw.spot.insetsIn.value,
    routerDiameterIn: req(cited(raw.router, "diameterIn"), "router.diameterIn"),
    routerPassDepthIn: req(cited(raw.router, "axialPassDepthIn"), "router.axialPassDepthIn"),
    routerFeedInPerMin: req(cited(raw.router, "longitudinalFeedInPerMin"), "router.longitudinalFeedInPerMin"),
    routerPlungeFeedInPerMin: req(cited(raw.router, "plungeFeedInPerMin"), "router.plungeFeedInPerMin"),
    routerClearanceIn: req(cited(raw.router, "clearanceIn"), "router.clearanceIn"),
    routerStartupSec: req(cited(raw.router, "startupSec"), "router.startupSec"),
    routerMaxProfileLengthIn: req(cited(raw.router, "maxProfileLengthIn"), "router.maxProfileLengthIn"),
    routerMaxRadialRemovalPerSideIn: req(cited(raw.router, "maxRadialRemovalPerSideIn"), "router.maxRadialRemovalPerSideIn"),
    routerMaxTravelYIn: req(cited(raw.router, "maxTravelYIn"), "router.maxTravelYIn"),
    sawXIn,
    toolXIn,
    rollersXIn: rollerX,
    wheelXIn: stations.find((s) => s.id === "WHEEL")?.xIn ?? null,
    stations,
    minWidthIn: req(cited(raw.stock, "minWidthIn"), "stock.minWidthIn"),
    maxWidthIn: req(cited(raw.stock, "maxWidthIn"), "stock.maxWidthIn"),
    minThicknessIn: req(cited(raw.stock, "minThicknessIn"), "stock.minThicknessIn"),
    maxSawThicknessIn: req(cited(raw.stock, "maxSawThicknessIn"), "stock.maxSawThicknessIn"),
    maxRouterThicknessIn: req(cited(raw.stock, "maxRouterThicknessIn"), "stock.maxRouterThicknessIn"),
    minRetainedLengthIn: req(cited(raw.stock, "minRetainedLengthIn"), "stock.minRetainedLengthIn"),
    faceConvention: face.value,
    cleanupAllowanceIn: num(raw.cleanupAllowanceIn, "cleanupAllowanceIn", true),
    disagreementThresholdIn: req(raw.disagreementThresholdIn, "disagreementThresholdIn"),
    shiftSeconds: req(raw.shiftSeconds, "shiftSeconds"),
    wheelCircumferenceMm: req(raw.wheel.circumferenceMm, "wheel.circumferenceMm"),
    wheelSteps: req(raw.wheel.stepsPerRevolution, "wheel.stepsPerRevolution"),
  };
}

export function sawProcessFeedInPerSec(model: Model): number {
  return (model.sawRpm * model.sawTeeth * model.sawChipLoadIn * model.sawFinishFactor) / 60;
}

export function spotPlungeFeedInPerSec(model: Model): number {
  return (model.spotRpm * model.spotFeedPerRevIn) / 60;
}

export function pointHeightIn(model: Model): number {
  return (model.spotDiameterIn / 2) / Math.tan((model.spotPointAngleDeg * Math.PI) / 360);
}

export interface CandidateConfiguration {
  authority: "CANDIDATE_ASSUMPTION";
  id: string;
  adopted: false;
  physicalRelease: false;
  provenance: string;
  toolXIn?: number;
  saw1XIn?: number;
}

/** A candidate layout is not adopted. SAW-1 may receive an assumed X and still stay unschedulable. */
export function applyCandidate(model: Model, candidate: CandidateConfiguration | null): Model {
  if (!candidate) return model;
  need(candidate.authority === "CANDIDATE_ASSUMPTION", "CANDIDATE_AUTHORITY", candidate.id ?? "candidate");
  need(candidate.adopted === false, "CANDIDATE_NOT_ADOPTED", candidate.id);
  need(candidate.physicalRelease === false, "PHYSICAL_RELEASE_FORBIDDEN", candidate.id);
  const next = structuredClone(model);
  if (candidate.toolXIn != null) {
    need(Number.isFinite(candidate.toolXIn), "CANDIDATE_TOOL_X", candidate.id);
    next.toolXIn = candidate.toolXIn;
    const tool = next.stations.find((station) => station.id === "TOOL-36");
    if (tool) {
      tool.xIn = candidate.toolXIn;
      tool.status = "CANDIDATE_ASSUMPTION";
    }
  }
  if (candidate.saw1XIn != null) {
    need(Number.isFinite(candidate.saw1XIn), "CANDIDATE_SAW_X", candidate.id);
    const saw = next.stations.find((station) => station.id === "SAW-1");
    if (saw) {
      saw.xIn = candidate.saw1XIn;
      saw.status = "CANDIDATE_ASSUMPTION";
      saw.assignable = false;
    }
  }
  return next;
}
