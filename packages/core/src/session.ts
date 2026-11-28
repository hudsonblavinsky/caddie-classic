/**
 * Active-ball state machine.
 *
 * Several balls may sit on the mat. Only the ball being putted matters:
 *  - WAITING: balls at rest in the tee zone are "ready".
 *  - A ready ball moving faster than START_SPEED becomes the active ball (ROLLING).
 *  - Only the active ball is followed (gated nearest-neighbour), tolerating short dropouts.
 *  - It stops (< STOP_SPEED for STOP_HOLD_S) → result, then it is retired: its spot is
 *    ignored until something knocks it more than KNOCK_DIST away.
 *
 * Input positions are mat inches (already converted from pixels by the caller).
 */
import type { HoleConfig } from "./course.ts";
import { inRect } from "./geometry.ts";
import { fitVelocity, type Sample } from "./kinematics.ts";
import { dist, dot, sideOf, sub, norm, type Vec2 } from "./vec.ts";

export interface SessionTuning {
  startSpeed: number; // in/s
  /** Ball must also have moved this far from where it rested (filters detector jitter). */
  startDisplacement: number; // inches
  minStartSamples: number;
  stopSpeed: number; // in/s
  stopHoldS: number;
  missToleranceS: number;
  vanishFrames: number;
  vanishRadiusFactor: number;
  gateBase: number; // inches
  gateFrames: number;
  reversalWindowS: number;
  knockDist: number; // inches
  retireFadeS: number;
  candidateGate: number; // inches, for non-active balls
  /** Fastest putt expected (in/s). Lets a resting ball be matched on the frame it's struck, even at low frame rates. */
  maxBallSpeed: number;
  candidateTtlS: number;
}

export const DEFAULT_TUNING: SessionTuning = {
  startSpeed: 8,
  startDisplacement: 0.75,
  minStartSamples: 4,
  stopSpeed: 3,
  stopHoldS: 0.3,
  missToleranceS: 0.3,
  vanishFrames: 3,
  vanishRadiusFactor: 2.2,
  gateBase: 8,
  gateFrames: 3,
  reversalWindowS: 0.3,
  knockDist: 2,
  retireFadeS: 2,
  candidateGate: 4,
  maxBallSpeed: 120,
  candidateTtlS: 1,
};

export interface FrameInput {
  /** Capture time in seconds (monotonic, from the camera/agent). */
  t: number;
  /** Ball centres in mat inches, with detector confidence. */
  balls: readonly { p: Vec2; confidence: number }[];
}

export type Phase = "waiting" | "rolling";
export type Outcome = "holed" | "missed" | "lost";

export interface PuttResult {
  id: number;
  outcome: Outcome;
  startT: number;
  endT: number;
  start: Vec2;
  rest: Vec2;
  /** Ball centre to hole edge at rest, inches (0 if holed). */
  finalDistance: number;
  /** Closest ball-centre-to-edge distance during the roll, inches. */
  closestApproach: number;
  startSpeed: number;
  maxSpeed: number;
  /** Relative to the start→hole line. */
  depth: "short" | "long" | "in";
  side: "left" | "right" | "center";
  path: Sample[];
}

export interface BallView {
  p: Vec2;
  role: "ready" | "active" | "retired" | "other";
  /** For retired balls: 1 → 0 over the fade period. */
  opacity: number;
}

export interface SessionSnapshot {
  phase: Phase;
  t: number;
  strokes: number;
  active: null | {
    p: Vec2;
    v: Vec2;
    speed: number;
    distanceToEdge: number;
    closestApproach: number;
    elapsed: number;
    start: Vec2;
    trail: Sample[];
  };
  balls: BallView[];
}

export type SessionEvent =
  | { type: "putt_started"; id: number; t: number; start: Vec2; speed: number }
  | { type: "putt_cancelled"; id: number; t: number; reason: "reversal" }
  | { type: "putt_finished"; result: PuttResult };

interface Candidate {
  samples: Sample[];
  lastT: number;
  restPos: Vec2;
}

interface Retired {
  p: Vec2;
  at: number;
}

interface Active {
  id: number;
  startT: number;
  start: Vec2;
  heading: Vec2;
  samples: Sample[];
  lastSeenT: number;
  missFrames: number;
  slowSince: number | null;
  startSpeed: number;
  maxSpeed: number;
  closest: number;
}

export class PuttSession {
  private phase: Phase = "waiting";
  private candidates: Candidate[] = [];
  private retired: Retired[] = [];
  private active: Active | null = null;
  private nextId = 1;
  private strokes = 0;
  private lastT = 0;
  readonly tuning: SessionTuning;
  private hole: HoleConfig;

  constructor(hole: HoleConfig, tuning: Partial<SessionTuning> = {}) {
    this.hole = hole;
    this.tuning = { ...DEFAULT_TUNING, ...tuning };
  }

  setHole(hole: HoleConfig): void {
    this.hole = hole;
    this.reset();
  }

  /** Staff "reset": forget everything on the mat. */
  reset(): void {
    this.phase = "waiting";
    this.candidates = [];
    this.retired = [];
    this.active = null;
    this.strokes = 0;
  }

  resetStrokes(): void {
    this.strokes = 0;
  }

  private edgeDist(p: Vec2): number {
    return Math.max(0, dist(p, this.hole.center) - this.hole.radius);
  }

  private isRetiredSpot(p: Vec2): boolean {
    return this.retired.some((r) => dist(r.p, p) < this.tuning.knockDist);
  }

  update(frame: FrameInput): { snapshot: SessionSnapshot; events: SessionEvent[] } {
    const events: SessionEvent[] = [];
    const tu = this.tuning;
    // Gaps between frames longer than 0.2 s don't widen the match distance any further:
    // after a pause, a ball far away is a different ball, not a fast-moving one.
    const dtFrame = this.lastT > 0 ? Math.min(0.2, Math.max(1 / 240, frame.t - this.lastT)) : 1 / 30;
    this.lastT = frame.t;
    const unclaimed = frame.balls.map((b) => b.p);

    // 1. Follow the active ball first so it can't be stolen by a nearby ball.
    if (this.active) {
      const a = this.active;
      const k = fitVelocity(a.samples);
      const last = a.samples[a.samples.length - 1]!;
      const dtSince = frame.t - last.t;
      const predicted = k ? { x: k.p.x + k.v.x * dtSince, y: k.p.y + k.v.y * dtSince } : last.p;
      const gate = tu.gateBase + tu.gateFrames * (k?.speed ?? 0) * dtFrame;
      let bestI = -1;
      let bestD = gate;
      unclaimed.forEach((p, i) => {
        const d = dist(p, predicted);
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      });
      if (bestI >= 0) {
        const p = unclaimed.splice(bestI, 1)[0]!;
        a.samples.push({ t: frame.t, p });
        a.lastSeenT = frame.t;
        a.missFrames = 0;
        a.closest = Math.min(a.closest, this.edgeDist(p));
      } else {
        a.missFrames++;
      }
      this.advanceActive(frame.t, events);
    }

    // 2. Associate remaining detections with candidate (non-active) balls.
    for (const c of this.candidates) {
      const last = c.samples[c.samples.length - 1]!;
      let bestI = -1;
      const fitted = fitVelocity(c.samples)?.speed ?? 0;
      let bestD = tu.candidateGate + Math.max(tu.gateFrames * fitted, tu.maxBallSpeed) * dtFrame;
      unclaimed.forEach((p, i) => {
        const d = dist(p, last.p);
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      });
      if (bestI >= 0) {
        const p = unclaimed.splice(bestI, 1)[0]!;
        c.samples.push({ t: frame.t, p });
        if (c.samples.length > 30) c.samples.shift();
        c.lastT = frame.t;
      }
    }
    for (const p of unclaimed) {
      this.candidates.push({ samples: [{ t: frame.t, p }], lastT: frame.t, restPos: p });
    }
    this.candidates = this.candidates.filter((c) => frame.t - c.lastT <= tu.candidateTtlS);

    // 3. Update rest positions, clear knocked retirements, and look for a new putt.
    for (const c of [...this.candidates]) {
      const k = fitVelocity(c.samples);
      if (!k) continue;
      if (k.speed < tu.stopSpeed) c.restPos = k.p;
      // A retired ball that's been knocked away is a normal ball again.
      this.retired = this.retired.filter((r) => !(dist(r.p, c.restPos) < tu.knockDist) || dist(k.p, r.p) < tu.knockDist);
      if (
        this.phase === "waiting" &&
        k.speed > tu.startSpeed &&
        c.samples.length >= tu.minStartSamples &&
        dist(k.p, c.restPos) > tu.startDisplacement &&
        inRect(c.restPos, this.hole.teeZone, 1) &&
        !this.isRetiredSpot(c.restPos)
      ) {
        this.startPutt(c, k.speed, k.v, frame.t, events);
        this.candidates = this.candidates.filter((x) => x !== c);
      }
    }

    this.retired = this.retired.filter((r) => frame.t - r.at < 3600);
    return { snapshot: this.snapshot(frame.t), events };
  }

  private startPutt(c: Candidate, speed: number, v: Vec2, t: number, events: SessionEvent[]): void {
    const id = this.nextId++;
    this.active = {
      id,
      startT: t,
      start: c.restPos,
      heading: norm(v),
      samples: c.samples.filter((s) => s.t >= t - 0.25),
      lastSeenT: t,
      missFrames: 0,
      slowSince: null,
      startSpeed: speed,
      maxSpeed: speed,
      closest: this.edgeDist(c.restPos),
    };
    this.phase = "rolling";
    this.strokes++;
    events.push({ type: "putt_started", id, t, start: c.restPos, speed });
  }

  private advanceActive(t: number, events: SessionEvent[]): void {
    const a = this.active!;
    const tu = this.tuning;
    const k = fitVelocity(a.samples);
    const last = a.samples[a.samples.length - 1]!;
    if (k) {
      a.maxSpeed = Math.max(a.maxSpeed, k.speed);
      // The fit at the trigger frame still includes rest samples; settle start speed over the first 0.15 s.
      if (t - a.startT <= 0.15) a.startSpeed = Math.max(a.startSpeed, k.speed);
    }

    // Putter head: a real putt rolls one way. Reversal early on → not a putt.
    if (k && t - a.startT <= tu.reversalWindowS && k.speed > tu.stopSpeed && dot(k.v, a.heading) < 0) {
      this.active = null;
      this.phase = "waiting";
      this.strokes = Math.max(0, this.strokes - 1);
      events.push({ type: "putt_cancelled", id: a.id, t, reason: "reversal" });
      return;
    }

    // Vanished near the hole while heading toward it → holed (ramp/cup swallowed it).
    if (a.missFrames >= tu.vanishFrames && k) {
      const toHole = sub(this.hole.center, last.p);
      const near = dist(last.p, this.hole.center) <= this.hole.radius * tu.vanishRadiusFactor;
      if (near && dot(k.v, toHole) > 0) {
        this.finish("holed", t, this.hole.center, events);
        return;
      }
    }
    if (t - a.lastSeenT > tu.missToleranceS) {
      this.finish("lost", t, last.p, events);
      return;
    }

    if (k && k.speed < tu.stopSpeed) {
      a.slowSince ??= t;
      if (t - a.slowSince >= tu.stopHoldS) {
        const holed = dist(k.p, this.hole.center) <= this.hole.radius;
        this.finish(holed ? "holed" : "missed", t, k.p, events);
      }
    } else {
      a.slowSince = null;
    }
  }

  private finish(outcome: Outcome, t: number, rest: Vec2, events: SessionEvent[]): void {
    const a = this.active!;
    const finalDistance = outcome === "holed" ? 0 : this.edgeDist(rest);
    const dir = norm(sub(this.hole.center, a.start));
    const along = dot(sub(rest, this.hole.center), dir);
    const lateral = sideOf(rest, a.start, this.hole.center);
    const latDist = Math.abs(lateral) / Math.max(1e-9, dist(a.start, this.hole.center));
    const result: PuttResult = {
      id: a.id,
      outcome,
      startT: a.startT,
      endT: t,
      start: a.start,
      rest,
      finalDistance,
      closestApproach: outcome === "holed" ? 0 : a.closest,
      startSpeed: a.startSpeed,
      maxSpeed: a.maxSpeed,
      depth: outcome === "holed" ? "in" : along > 0 ? "long" : "short",
      // y grows toward the camera's bottom, so positive cross = player's right.
      side: outcome === "holed" || latDist < 0.5 ? "center" : lateral > 0 ? "right" : "left",
      path: a.samples,
    };
    if (outcome !== "lost") this.retired.push({ p: rest, at: t });
    this.active = null;
    this.phase = "waiting";
    events.push({ type: "putt_finished", result });
  }

  /** Staff override: drop the active ball without a result. */
  voidActive(): void {
    if (this.active) this.strokes = Math.max(0, this.strokes - 1);
    this.active = null;
    this.phase = "waiting";
  }

  snapshot(t: number): SessionSnapshot {
    const tu = this.tuning;
    const balls: BallView[] = [];
    for (const r of this.retired) {
      const age = t - r.at;
      if (age < tu.retireFadeS) balls.push({ p: r.p, role: "retired", opacity: 1 - age / tu.retireFadeS });
    }
    for (const c of this.candidates) {
      const last = c.samples[c.samples.length - 1]!.p;
      if (this.isRetiredSpot(last)) continue;
      const ready = this.phase === "waiting" && inRect(last, this.hole.teeZone, 1);
      balls.push({ p: last, role: ready ? "ready" : "other", opacity: 1 });
    }
    let active: SessionSnapshot["active"] = null;
    if (this.active) {
      const a = this.active;
      const k = fitVelocity(a.samples);
      const p = k?.p ?? a.samples[a.samples.length - 1]!.p;
      balls.push({ p, role: "active", opacity: 1 });
      active = {
        p,
        v: k?.v ?? { x: 0, y: 0 },
        speed: k?.speed ?? 0,
        distanceToEdge: this.edgeDist(p),
        closestApproach: a.closest,
        elapsed: t - a.startT,
        start: a.start,
        trail: a.samples,
      };
    }
    return { phase: this.phase, t, strokes: this.strokes, active, balls };
  }
}
