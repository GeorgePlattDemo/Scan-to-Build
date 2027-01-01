import type { EndCut, PackageSpec, PartSpec, StockRow } from "./job.js";
import type { Model } from "./model.js";
import { pointHeightIn, sawProcessFeedInPerSec, spotPlungeFeedInPerSec } from "./model.js";
import { profileSeconds } from "./motion.js";
import { need, Refusal } from "./refusal.js";

const EPS = 1e-9;

export interface Envelope {
  finishedLengthIn: number;
  stockEnvelopeLengthIn: number;
  endOffsetIn: number;
  actualCutWidthIn: number;
  lengthDatum: string;
}

export interface MachinePose {
  C: number;
  Y: number;
  A: number;
  S: number;
  Z: number | null;
  RZ: number | null;
}

export type ResourceId = "FEED" | "SAW-0" | "TOOL-36";

export interface CycleEvent {
  operationId: string;
  kind: string;
  subject: string;
  seconds: number;
  category: string;
  resource: ResourceId;
  axis?: string;
  from?: number;
  target?: number;
  velocity?: number;
  acceleration?: number;
  jerk?: number | null;
  establishesDatum?: boolean;
  separatesPartId?: string;
  answersFeatureId?: string;
  nominalCIn?: number;
  remainingLengthIn?: number;
  rollerContacts?: boolean[];
  blocked?: boolean;
  details?: Record<string, number | string | boolean | null>;
}

export interface CycleResult {
  events: CycleEvent[];
  pose: MachinePose;
  remainingLengthIn: number;
  physicalGaps: Array<{ code: string; subject: string; nominalCIn?: number; remainingLengthIn?: number }>;
  envelopes: Envelope[];
  preparedWidthIn: number;
  parentLengthIn: number;
  kerfCuts: number;
}

export function stockEnvelope(end: EndCut, part: PartSpec, widthIn: number, maxAngle: number): Envelope {
  need(widthIn > 0 && part.lengthIn > 0, "STOCK_ENVELOPE_INPUT_INVALID", part.partId);
  need(end.angleDeg >= 0 && end.angleDeg <= maxAngle, "END_ANGLE_OUTSIDE_MODEL", part.partId);
  if (end.angleDeg > 0) {
    need(end.plane === "miter-face", "CUT_PLANE_NOT_REGISTERED", part.partId, "UNRESOLVED");
    need(end.endRelation === "parallel", "END_RELATION_NOT_REGISTERED", part.partId, "UNRESOLVED");
  }
  const offset = widthIn * Math.tan((end.angleDeg * Math.PI) / 180);
  let length: number;
  if (end.angleDeg === 0 || end.lengthDatum === "long-long-outer-edge") length = part.lengthIn;
  else if (end.lengthDatum === "long-point-to-short-point") {
    need(end.endPointOrientation === "long-to-short", "END_POINT_ORIENTATION_CONTRADICTS_DATUM", part.partId, "UNRESOLVED");
    length = part.lengthIn + offset;
  } else throw new Refusal("LENGTH_DATUM_GEOMETRY_UNRESOLVED", part.partId, "UNRESOLVED");
  return {
    finishedLengthIn: part.lengthIn,
    stockEnvelopeLengthIn: length,
    endOffsetIn: length - part.lengthIn,
    actualCutWidthIn: widthIn,
    lengthDatum: end.lengthDatum,
  };
}

function resourceFor(kind: string, axis?: string): ResourceId {
  if (axis === "S" || axis === "A" || kind.startsWith("SAW") || kind === "ANGLE_SETTLE") return "SAW-0";
  if (axis === "Y" || axis === "Z" || axis === "RZ" || kind.startsWith("SPOT") || kind.startsWith("ROUTER") || kind === "FEATURE_ANSWERED") {
    return "TOOL-36";
  }
  return "FEED";
}

class Ledger {
  events: CycleEvent[] = [];
  gaps: CycleResult["physicalGaps"] = [];
  pose: MachinePose;
  private n = 0;
  constructor(
    private readonly model: Model,
    private readonly cutWidthIn: number,
    pose?: MachinePose,
  ) {
    this.pose = pose ?? { C: 0, Y: 0, A: 0, S: 0, Z: null, RZ: null };
  }

  private push(partial: Omit<CycleEvent, "operationId" | "resource"> & { resource?: ResourceId }): CycleEvent {
    this.n += 1;
    const event: CycleEvent = {
      ...partial,
      operationId: "op-" + String(this.n).padStart(4, "0"),
      resource: partial.resource ?? resourceFor(partial.kind, partial.axis),
    };
    this.events.push(event);
    return event;
  }

  move(axis: keyof MachinePose, target: number, subject: string, category: string, velocity?: number): void {
    const axisName = axis === "C" ? "X" : axis === "RZ" ? "Z" : axis;
    const axisModel = this.model.motion[axisName as "X"];
    const from = this.pose[axis];
    need(typeof from === "number" && Number.isFinite(target), "AXIS_POSE_REQUIRED", subject, "UNRESOLVED");
    if (axis === "C") {
      const clearZ = this.cutWidthIn >= 0; // thickness checked by caller via pose
      need(this.pose.S === 0, "INDEX_WITH_TOOL_ENGAGED", subject);
      if (this.pose.Z != null) need(this.pose.Z >= (this.thickness + this.model.spotClearanceIn - EPS), "INDEX_WITH_TOOL_ENGAGED", subject);
      if (this.pose.RZ != null) need(this.pose.RZ >= (this.thickness + this.model.routerClearanceIn - EPS), "INDEX_WITH_TOOL_ENGAGED", subject);
      void clearZ;
    }
    const seconds = profileSeconds(target - (from as number), velocity ?? axisModel.velocity, axisModel.acceleration, axisModel.jerk);
    this.push({
      kind: "MOVE",
      subject,
      seconds,
      category,
      axis,
      from: from as number,
      target,
      velocity: velocity ?? axisModel.velocity,
      acceleration: axisModel.acceleration,
      jerk: axisModel.jerk,
    });
    (this.pose as unknown as Record<string, number>)[axis] = target;
  }

  delay(kind: string, seconds: number, subject: string, category: string, extra: Partial<CycleEvent> = {}): void {
    this.push({ kind, seconds, subject, category, ...extra });
  }

  contact(subject: string, remaining: number): void {
    const contacts = this.model.rollersXIn.map((x) => x >= this.pose.C - EPS && x <= this.pose.C + remaining + EPS);
    this.push({
      kind: "CONTROL_SCREEN",
      subject,
      seconds: 0,
      category: "INDEX",
      nominalCIn: this.pose.C,
      remainingLengthIn: remaining,
      rollerContacts: contacts,
    });
    if (!contacts.every(Boolean)) {
      this.gaps.push({
        code: "TWO_ROLLER_CONTACT_NOT_ESTABLISHED",
        subject,
        nominalCIn: this.pose.C,
        remainingLengthIn: remaining,
      });
    }
  }

  index(target: number, subject: string, remaining: number): void {
    this.move("C", target, subject, "INDEX");
    this.delay("VERIFY_POSITION_ALLOWANCE", this.model.positionVerifySec, subject, "INDEX");
    this.contact(subject, remaining);
  }

  thickness = 0;
}

function sawEvent(ledger: Ledger, model: Model, width: number, angle: number, subject: string, category: string, separatesPartId?: string): void {
  const feed = sawProcessFeedInPerSec(model);
  ledger.delay("SAW_ON", 0, subject, category);
  ledger.move("S", model.sawApproachIn, subject, category);
  const stroke = model.sawApproachIn + width / Math.cos((angle * Math.PI) / 180);
  ledger.move("S", stroke, subject, category, feed);
  const last = ledger.events[ledger.events.length - 1];
  if (last && separatesPartId) last.separatesPartId = separatesPartId;
  ledger.move("S", 0, subject, category);
  ledger.delay("SAW_OFF_ALLOWANCE", model.sawOffSec, subject, category);
  ledger.delay("SAW_OFF", 0, subject, category);
}

function captureC(ledger: Ledger, model: Model, subject: string): void {
  ledger.delay("NOMINAL_DATUM_CAPTURE", model.referenceCaptureSec, subject, "REFERENCE", { establishesDatum: true });
  ledger.pose.C = 0;
}

function spotY(feature: PartSpec["spots"][number], width: number, model: Model): number {
  need(feature.kind === "SPOT_ON_LOCATION", "UNREGISTERED_OPERATION:" + feature.kind, feature.featureId);
  if (feature.toolDiameterIn !== undefined) need(feature.toolDiameterIn === model.spotDiameterIn, "SPOT_DIAMETER_NOT_DECLARED", feature.featureId);
  if (feature.fullDiameterDepthIn !== undefined) {
    need(feature.fullDiameterDepthIn > 0 && feature.fullDiameterDepthIn <= model.spotMaximumFullDiameterDepthIn, "SPOT_FULL_DIAMETER_DEPTH_EXCEEDS_MAX", feature.featureId);
  }
  let y: number;
  if (feature.acrossWidthRule === "CENTERED_ON_WIDE_FACE" || feature.acrossWidthRule === undefined) {
    need(feature.insetFromEdgeIn === undefined, "CENTERED_SPOT_HAS_INSET", feature.featureId);
    y = width / 2;
  } else {
    need(feature.acrossWidthRule === "INSET_FROM_EDGE" && model.spotInsetsIn.includes(feature.insetFromEdgeIn ?? NaN), "SPOT_INSET_NOT_DECLARED", feature.featureId);
    y = feature.insetFromEdgeIn as number;
  }
  need(y >= model.spotDiameterIn / 2 && y + model.spotDiameterIn / 2 <= width + EPS, "SPOT_TOOL_LEAVES_FACE", feature.featureId);
  return y;
}

function routerPasses(
  ledger: Ledger,
  model: Model,
  path: number,
  y: number,
  depth: number,
  startC: number,
  subject: string,
  remaining: number,
): void {
  need(path > 0 && depth > 0 && depth <= ledger.thickness + EPS, "ROUTER_GEOMETRY_INVALID", subject);
  need(Math.abs(y) <= model.routerMaxTravelYIn + EPS, "ROUTER_Y_TRAVEL_EXCEEDED", subject);
  const count = Math.ceil(depth / model.routerPassDepthIn - EPS);
  ledger.move("Y", y, subject, "MILL");
  ledger.delay("ROUTER_READY_ALLOWANCE", model.routerStartupSec, subject, "MILL");
  for (let pass = 1; pass <= count; pass += 1) {
    ledger.move("C", startC, subject, "MILL");
    ledger.contact(subject, remaining);
    ledger.move("RZ", ledger.thickness, subject, "MILL");
    const axial = Math.min(depth, pass * model.routerPassDepthIn);
    ledger.move("RZ", ledger.thickness - axial, subject, "MILL", model.routerPlungeFeedInPerMin / 60);
    const target = startC - path;
    const seconds = profileSeconds(path, model.routerFeedInPerMin / 60, model.motion.X.acceleration, model.motion.X.jerk);
    ledger.delay("ROUTER_CUT", seconds, subject, "MILL", {
      axis: "C",
      from: ledger.pose.C,
      target,
      velocity: model.routerFeedInPerMin / 60,
      acceleration: model.motion.X.acceleration,
      jerk: model.motion.X.jerk,
    });
    ledger.pose.C = target;
    ledger.contact(subject, remaining);
    ledger.move("RZ", ledger.thickness + model.routerClearanceIn, subject, "MILL");
  }
  ledger.move("C", 0, subject, "MILL");
}

export interface CycleOptions {
  cutWidthIn?: number;
  skipLoad?: boolean;
  pose?: MachinePose;
}

export function boardCycle(model: Model, stock: StockRow, group: PackageSpec, parts: PartSpec[], options: CycleOptions = {}): CycleResult {
  const ledger = new Ledger(model, options.cutWidthIn ?? stock.actualW, options.pose);
  ledger.thickness = stock.actualT;
  const angle = group.endCut.angleDeg;
  for (const axis of ["Z", "RZ"] as const) {
    const clearance = axis === "Z" ? model.spotClearanceIn : model.routerClearanceIn;
    if (ledger.pose[axis] == null) ledger.pose[axis] = stock.actualT + clearance;
    else ledger.move(axis, Math.max(ledger.pose[axis] as number, stock.actualT + clearance), "NEXT_STOCK_CLEARANCE", "INDEX");
  }
  if (!options.skipLoad) {
    ledger.delay("LOAD_AND_SEAT", model.loadSeatSec, stock.storeSku, "LOAD");
    ledger.pose.C = 0;
  }
  if (ledger.pose.A !== angle) {
    ledger.move("A", angle, "PARENT_END_ANGLE", "INDEX");
    ledger.delay("ANGLE_SETTLE", model.angleSettleSec, stock.storeSku, "INDEX");
  }
  ledger.delay("CLAMP_ALLOWANCE", model.clampSec, stock.storeSku, "INDEX");
  sawEvent(ledger, model, options.cutWidthIn ?? stock.actualW, angle, "REFERENCE_CUT", "REFERENCE");
  captureC(ledger, model, "REFERENCE_CUT");
  let remaining = stock.stockL_in - model.kerfIn;
  const width = group.finishedWidthIn ?? stock.actualW;
  const far = group.edgePreparation?.farEdgeRemovalIn ?? stock.actualW - width;
  const fence = group.edgePreparation?.fenceEdgeRemovalIn ?? 0;
  need(width >= model.minWidthIn - EPS && width <= stock.actualW + EPS, "PREPARED_WIDTH_OUTSIDE_CONTROL_ENVELOPE", group.packageId);
  need(Math.abs(stock.actualW - far - fence - width) < 1e-6, "EDGE_REMOVALS_DO_NOT_RECONCILE", group.packageId);
  need(far >= -EPS && fence >= -EPS, "EDGE_REMOVAL_NEGATIVE", group.packageId);
  if (!group.edgePreparation && far > model.routerDiameterIn + EPS) {
    ledger.delay("RIP_PROCESS_DECLARED", 0, group.packageId, "MILL");
    ledger.gaps.push({ code: "LONGITUDINAL_OFFCUT_CONTROL_NOT_ESTABLISHED", subject: group.packageId });
  }
  const cutWidth = options.cutWidthIn ?? width;
  if (far > EPS) routerPasses(ledger, model, remaining, fence + width + model.routerDiameterIn / 2, stock.actualT, model.toolXIn, "FAR_EDGE", remaining);
  if (fence > EPS) {
    ledger.gaps.push({ code: "FENCE_EDGE_TOOL_AND_DATUM_CLEARANCE_NOT_ESTABLISHED", subject: group.packageId });
    routerPasses(ledger, model, remaining, fence - model.routerDiameterIn / 2, stock.actualT, model.toolXIn, "FENCE_EDGE", remaining);
  }
  let start = 0;
  const envelopes = parts.map((p) => stockEnvelope(group.endCut, p, width, model.maxAngleDeg));
  const spots: Array<PartSpec["spots"][number] & { partId: string; globalXIn: number; yIn: number }> = [];
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i] as PartSpec;
    const envelope = envelopes[i] as Envelope;
    for (const f of p.edgeProfiles) {
      need(f.kind === "MILL_LONGITUDINAL_PROFILE", "UNREGISTERED_OPERATION:" + f.kind, f.featureId);
      need(f.pathLengthIn > 0 && f.totalDepthIn > 0, "PROFILE_GEOMETRY_REQUIRED", f.featureId);
      need(f.pathLengthIn <= p.lengthIn + EPS && f.totalDepthIn <= stock.actualT + EPS, "PROFILE_EXCEEDS_PART", f.featureId);
      if (far > EPS || fence > EPS) {
        ledger.delay("FEATURE_COVERED_BY_PARENT_EDGE_PREPARATION", 0, f.featureId, "MILL", { answersFeatureId: f.featureId });
      } else {
        need(f.pathLengthIn <= model.routerMaxProfileLengthIn, "STATION_PROFILE_LENGTH_EXCEEDED", f.featureId);
        routerPasses(ledger, model, f.pathLengthIn, f.yIn, f.totalDepthIn, model.toolXIn - start, f.featureId, remaining);
        ledger.delay("FEATURE_ANSWERED", 0, f.featureId, "MILL", { answersFeatureId: f.featureId });
      }
    }
    for (const f of p.spots) {
      need(f.xIn >= model.spotDiameterIn / 2 && f.xIn <= p.lengthIn - model.spotDiameterIn / 2, "SPOT_TOOL_LEAVES_PART_END", f.featureId);
      if (f.locationRule === "CENTERED_ON_PART") need(Math.abs(f.xIn - p.lengthIn / 2) < EPS, "CENTERED_SPOT_LOCATION_MISMATCH", f.featureId);
      spots.push({ ...f, partId: p.partId, globalXIn: start + f.xIn, yIn: spotY(f, width, model) + fence });
    }
    start += envelope.stockEnvelopeLengthIn + model.kerfIn;
  }
  spots.sort((a, b) => a.globalXIn - b.globalXIn || a.featureId.localeCompare(b.featureId));
  let spindleOn = false;
  for (const f of spots) {
    ledger.index(model.toolXIn - f.globalXIn, f.featureId, remaining);
    ledger.move("Y", f.yIn, f.featureId, "SPOT");
    if (!spindleOn) {
      ledger.delay("SPOT_SPINDLE_ON", 0, f.featureId, "SPOT");
      ledger.delay("SPOT_READY_ALLOWANCE", model.spindleReadySec, f.featureId, "SPOT");
      spindleOn = true;
    }
    const full = f.fullDiameterDepthIn ?? model.spotFullDiameterDepthIn;
    const plunge = pointHeightIn(model) + full;
    need(plunge <= stock.actualT + EPS, "SPOT_PENETRATION_EXCEEDS_STOCK", f.featureId);
    ledger.move("Z", stock.actualT, f.featureId, "SPOT");
    ledger.move("Z", stock.actualT - plunge, f.featureId, "SPOT", spotPlungeFeedInPerSec(model));
    const plungeEvent = ledger.events[ledger.events.length - 1];
    if (plungeEvent) plungeEvent.answersFeatureId = f.featureId;
    ledger.move("Z", stock.actualT + model.spotClearanceIn, f.featureId, "SPOT");
    ledger.delay("FEATURE_ANSWERED", 0, f.featureId, "SPOT", { answersFeatureId: f.featureId });
  }
  let kerfCuts = 1;
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i] as PartSpec;
    const envelope = envelopes[i] as Envelope;
    ledger.index(-envelope.stockEnvelopeLengthIn, p.partId, remaining);
    sawEvent(ledger, model, cutWidth, angle, p.partId, "SAW", p.partId);
    remaining -= envelope.stockEnvelopeLengthIn + model.kerfIn;
    kerfCuts += 1;
    captureC(ledger, model, p.partId);
    need(remaining >= model.minRetainedLengthIn - EPS, "RETAINED_CONTROL_LENGTH_TOO_SHORT", p.partId);
  }
  if (spindleOn) ledger.delay("SPOT_SPINDLE_OFF", 0, "PARENT_COMPLETE", "SPOT");
  ledger.delay("RELEASE_AND_LABEL", model.releaseLabelSec, stock.storeSku, "RELEASE");
  ledger.gaps.push(
    { code: "RETAINED_FACE_AND_KERF_TRANSFORM_NOT_REGISTERED", subject: stock.storeSku },
    { code: "SAW_STROKE_IS_VIRTUAL_BENCHMARK", subject: stock.storeSku },
  );
  if (model.cleanupAllowanceIn == null) {
    ledger.gaps.push({ code: "CLEANUP_ALLOWANCE_UNRESOLVED", subject: stock.storeSku });
  }
  return {
    events: ledger.events,
    pose: ledger.pose,
    remainingLengthIn: remaining,
    physicalGaps: ledger.gaps,
    envelopes,
    preparedWidthIn: width,
    parentLengthIn: stock.stockL_in,
    kerfCuts,
  };
}
