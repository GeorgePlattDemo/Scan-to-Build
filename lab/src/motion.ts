import { need } from "./refusal.js";

/**
 * Adopted Store profile: symmetric trapezoid.
 * STORE-ZERO-MASTER.md §5.6 and store-one core.mjs moveSeconds.
 * Long move: d/v + v/a. Short move: 2*sqrt(d/a). No jerk term.
 */
export function trapezoidSeconds(distance: number, velocity: number, acceleration: number): number {
  need(Number.isFinite(distance) && velocity > 0 && acceleration > 0, "MOTION_FACT_REQUIRED", "motion", "UNRESOLVED");
  const d = Math.abs(distance);
  if (d === 0) return 0;
  return d >= (velocity * velocity) / acceleration
    ? d / velocity + velocity / acceleration
    : 2 * Math.sqrt(d / acceleration);
}

interface Half {
  t: number;
  s: number;
}

/** Jerk-limited accel from rest to peak velocity vp, then the caller mirrors it. */
export function jerkAccelHalf(vp: number, aMax: number, jerk: number): Half {
  const vSwitch = (aMax * aMax) / jerk;
  if (vp <= vSwitch) {
    const tj = Math.sqrt(vp / jerk);
    const sUp = (jerk * tj * tj * tj) / 6;
    const v1 = 0.5 * jerk * tj * tj;
    const sDown = v1 * tj + (jerk * tj) * tj * tj / 2 - (jerk * tj * tj * tj) / 6;
    return { t: 2 * tj, s: sUp + sDown };
  }
  const tj = aMax / jerk;
  const ta = (vp - vSwitch) / aMax;
  const v1 = (aMax * aMax) / (2 * jerk);
  const s1 = (jerk * tj * tj * tj) / 6;
  const s2 = v1 * ta + 0.5 * aMax * ta * ta;
  const v2 = v1 + aMax * ta;
  const s3 = v2 * tj + (aMax * tj * tj) / 2 - (jerk * tj * tj * tj) / 6;
  return { t: 2 * tj + ta, s: s1 + s2 + s3 };
}

/**
 * S-curve time. Used only when a caller supplies a finite jerk.
 * The registered cell jerk is null, so calibration never takes this branch.
 */
export function sCurveSeconds(distance: number, velocity: number, acceleration: number, jerk: number): number {
  need(jerk > 0, "JERK_UNRESOLVED", "motion", "UNRESOLVED");
  const d = Math.abs(distance);
  if (d === 0) return 0;
  const full = jerkAccelHalf(velocity, acceleration, jerk);
  if (2 * full.s <= d) {
    return 2 * full.t + (d - 2 * full.s) / velocity;
  }
  let lo = 0;
  let hi = velocity;
  for (let i = 0; i < 64; i += 1) {
    const mid = (lo + hi) / 2;
    if (2 * jerkAccelHalf(mid, acceleration, jerk).s > d) hi = mid;
    else lo = mid;
  }
  return 2 * jerkAccelHalf(lo, acceleration, jerk).t;
}

export function profileSeconds(
  distance: number,
  velocity: number,
  acceleration: number,
  jerk: number | null,
): number {
  if (jerk == null) return trapezoidSeconds(distance, velocity, acceleration);
  return sCurveSeconds(distance, velocity, acceleration, jerk);
}
