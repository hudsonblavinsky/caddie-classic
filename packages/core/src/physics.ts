/**
 * Ball-roll simulator. Units: inches, seconds.
 *
 * Model: constant rolling deceleration opposite the velocity, optional constant
 * slope acceleration, inelastic rail bounces, and hole capture when the ball is
 * slow enough for how centrally it crosses the cup:
 *   holed  ⇔  speed ≤ captureSpeed · sqrt(1 − (d / r)²)
 */
import type { Segment } from "./course.ts";
import { add, closestOnSegment, dist, dot, len, norm, scale, sub, type Vec2 } from "./vec.ts";

export interface BallState {
  p: Vec2;
  v: Vec2;
}

export interface SimParams {
  decel: number;
  slope: Vec2;
  restitution: number;
  tangentialKeep: number;
  ballRadius: number;
  dt: number;
  maxTime: number;
  /** Below this speed (in/s) the ball is considered at rest. */
  restSpeed: number;
}

export const DEFAULT_SIM: SimParams = {
  decel: 18.1,
  slope: { x: 0, y: 0 },
  restitution: 0.55,
  tangentialKeep: 0.9,
  ballRadius: 0.84,
  dt: 1 / 60,
  maxTime: 15,
  restSpeed: 0.5,
};

export interface SimHole {
  center: Vec2;
  radius: number;
  captureSpeed: number;
}

export interface SimResult {
  holed: boolean;
  rest: Vec2;
  /** Sampled path, starting at the initial position. */
  path: Vec2[];
  time: number;
  /** Smallest distance from ball centre to the hole edge (0 if it crossed the hole). */
  closestEdge: number;
  bounces: number;
}

export interface SimOptions {
  /** Record every Nth step into `path` (default 2). 0 = don't record. */
  sampleEvery?: number;
  /** Ignore hole capture (used by the route planner to measure roll-past). */
  ignoreHole?: boolean;
  /** Stop after this many seconds of simulated time (overrides params.maxTime). */
  horizon?: number;
}

export function captureOk(speed: number, dFromCenter: number, hole: SimHole): boolean {
  if (dFromCenter >= hole.radius) return false;
  const f = 1 - (dFromCenter / hole.radius) ** 2;
  return speed <= hole.captureSpeed * Math.sqrt(f);
}

function collideRails(s: BallState, rails: readonly Segment[], prm: SimParams): number {
  let hits = 0;
  for (const r of rails) {
    const { point } = closestOnSegment(s.p, r.a, r.b);
    const off = sub(s.p, point);
    const d = len(off);
    if (d >= prm.ballRadius || d === 0) continue;
    const n = scale(off, 1 / d);
    const vn = dot(s.v, n);
    if (vn >= 0) continue; // moving away already
    const vNormal = scale(n, vn);
    const vTan = sub(s.v, vNormal);
    s.v = add(scale(vTan, prm.tangentialKeep), scale(vNormal, -prm.restitution));
    s.p = add(point, scale(n, prm.ballRadius));
    hits++;
  }
  return hits;
}

export function simulate(
  start: BallState,
  hole: SimHole | null,
  rails: readonly Segment[],
  prm: SimParams = DEFAULT_SIM,
  opts: SimOptions = {},
): SimResult {
  const sampleEvery = opts.sampleEvery ?? 2;
  const horizon = opts.horizon ?? prm.maxTime;
  const s: BallState = { p: { ...start.p }, v: { ...start.v } };
  const path: Vec2[] = sampleEvery > 0 ? [{ ...s.p }] : [];
  const slopeMag = len(prm.slope);
  let t = 0;
  let step = 0;
  let bounces = 0;
  let closestEdge = hole ? Math.max(0, dist(s.p, hole.center) - hole.radius) : Infinity;

  while (t < horizon) {
    const speed = len(s.v);
    if (speed < prm.restSpeed && slopeMag <= prm.decel) break;

    // Friction opposite velocity; never reverses direction within a step.
    const dv = prm.decel * prm.dt;
    s.v = speed <= dv ? { x: 0, y: 0 } : scale(norm(s.v), speed - dv);
    if (slopeMag > 0) s.v = add(s.v, scale(prm.slope, prm.dt));
    s.p = add(s.p, scale(s.v, prm.dt));
    if (rails.length) bounces += collideRails(s, rails, prm);

    t += prm.dt;
    step++;
    if (sampleEvery > 0 && step % sampleEvery === 0) path.push({ ...s.p });

    if (hole) {
      const d = dist(s.p, hole.center);
      closestEdge = Math.min(closestEdge, Math.max(0, d - hole.radius));
      if (!opts.ignoreHole && captureOk(len(s.v), d, hole)) {
        if (sampleEvery > 0) path.push({ ...s.p });
        return { holed: true, rest: { ...hole.center }, path, time: t, closestEdge: 0, bounces };
      }
    }
  }
  if (sampleEvery > 0) path.push({ ...s.p });
  return { holed: false, rest: { ...s.p }, path, time: t, closestEdge, bounces };
}
