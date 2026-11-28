/**
 * Per-frame game engine: session tracking + ideal route + corridor + live odds.
 * Pure and deterministic given a seed, so replays reproduce exactly.
 */
import { railsOf, teeOf, type HoleConfig, type Segment } from "./course.ts";
import { Ema, estimateOdds, type OddsNoise, DEFAULT_NOISE } from "./odds.ts";
import { DEFAULT_SIM, type SimHole, type SimParams } from "./physics.ts";
import { mulberry32, type Rng } from "./random.ts";
import { checkCorridor, planRoute, type CorridorStatus, type Route } from "./route.ts";
import { PuttSession, type FrameInput, type PuttResult, type SessionEvent, type SessionSnapshot, type SessionTuning } from "./session.ts";
import { dist, type Vec2 } from "./vec.ts";

export interface EngineOptions {
  /** Monte Carlo rolls per frame for live odds. 0 turns odds and the route corridor off (cheap mode). */
  rolls: number;
  noise: OddsNoise;
  /** Hide odds for the first N frames of a roll (speed fit is noisy). */
  oddsWarmupFrames: number;
  emaAlpha: number;
  seed: number;
  tuning: Partial<SessionTuning>;
}

export const DEFAULT_ENGINE: EngineOptions = {
  rolls: 300,
  noise: DEFAULT_NOISE,
  oddsWarmupFrames: 3,
  emaAlpha: 0.35,
  seed: 1,
  tuning: {},
};

const emptyRoute = (): Route => ({ aimRad: 0, speed: 0, path: [], holed: false });

export interface OddsPoint {
  t: number;
  p: number;
}

export interface LiveState {
  odds: number | null;
  corridor: CorridorStatus | null;
  exitPoint: Vec2 | null;
  projectedPath: Vec2[];
  projectedRest: Vec2 | null;
}

export interface EnrichedResult extends PuttResult {
  oddsTrace: OddsPoint[];
  /** Lowest odds seen after the ball passed halfway to the hole. */
  minOddsAfterHalf: number | null;
  stayedInRoute: boolean;
  /** Seconds before the stop that the odds settled on the right side of 50%. */
  calledEarlyS: number | null;
}

export interface EngineFrame {
  snapshot: SessionSnapshot;
  live: LiveState;
  events: SessionEvent[];
  finished: EnrichedResult | null;
}

export class GameEngine {
  readonly session: PuttSession;
  private hole: HoleConfig;
  private rails: Segment[];
  private simHole: SimHole;
  private prm: SimParams;
  private rng: Rng;
  private ema: Ema;
  private opts: EngineOptions;
  route: Route;

  private rollFrames = 0;
  private trace: OddsPoint[] = [];
  private minAfterHalf: number | null = null;
  private leftRoute = false;
  private startDist = 0;

  constructor(hole: HoleConfig, opts: Partial<EngineOptions> = {}) {
    this.opts = { ...DEFAULT_ENGINE, ...opts };
    this.hole = hole;
    this.session = new PuttSession(hole, this.opts.tuning);
    this.rails = railsOf(hole);
    this.simHole = { center: hole.center, radius: hole.radius, captureSpeed: hole.captureSpeed };
    this.prm = { ...DEFAULT_SIM, decel: hole.decel, slope: hole.slope };
    this.rng = mulberry32(this.opts.seed);
    this.ema = new Ema(this.opts.emaAlpha);
    this.route = this.opts.rolls > 0 ? planRoute(teeOf(hole), this.simHole, this.rails, this.prm) : emptyRoute();
  }

  setHole(hole: HoleConfig): void {
    this.hole = hole;
    this.session.setHole(hole);
    this.rails = railsOf(hole);
    this.simHole = { center: hole.center, radius: hole.radius, captureSpeed: hole.captureSpeed };
    this.prm = { ...DEFAULT_SIM, decel: hole.decel, slope: hole.slope };
    this.route = this.opts.rolls > 0 ? planRoute(teeOf(hole), this.simHole, this.rails, this.prm) : emptyRoute();
    this.resetRoll();
  }

  private resetRoll(): void {
    this.rollFrames = 0;
    this.trace = [];
    this.minAfterHalf = null;
    this.leftRoute = false;
    this.ema.reset();
  }

  update(frame: FrameInput): EngineFrame {
    const { snapshot, events } = this.session.update(frame);
    let finished: EnrichedResult | null = null;

    for (const e of events) {
      if (e.type === "putt_started") {
        this.resetRoll();
        this.startDist = dist(e.start, this.hole.center);
      } else if (e.type === "putt_cancelled") {
        this.resetRoll();
      } else if (e.type === "putt_finished") {
        finished = this.enrich(e.result);
        this.resetRoll();
      }
    }

    const live: LiveState = { odds: null, corridor: null, exitPoint: null, projectedPath: [], projectedRest: null };
    const a = snapshot.active;
    if (a && this.opts.rolls <= 0) {
      this.rollFrames++;
    } else if (a) {
      this.rollFrames++;
      const state = { p: a.p, v: a.v };
      const o = estimateOdds(state, this.simHole, this.rails, this.prm, this.rng, this.opts.rolls, this.opts.noise);
      const smoothed = this.ema.push(o.p);
      this.trace.push({ t: frame.t, p: smoothed });
      if (dist(a.p, this.hole.center) < this.startDist / 2) {
        this.minAfterHalf = this.minAfterHalf === null ? smoothed : Math.min(this.minAfterHalf, smoothed);
      }
      const c = checkCorridor(state, this.route, o.projectedPath);
      if (c.status === "out_of_route") this.leftRoute = true;
      if (this.rollFrames > this.opts.oddsWarmupFrames) live.odds = smoothed;
      live.corridor = c.status;
      live.exitPoint = c.exitPoint;
      live.projectedPath = o.projectedPath;
      live.projectedRest = o.projectedHoled ? this.hole.center : o.projectedRest;
    }
    return { snapshot, live, events, finished };
  }

  private enrich(r: PuttResult): EnrichedResult {
    const holed = r.outcome === "holed";
    let calledEarlyS: number | null = null;
    if (r.outcome !== "lost" && this.trace.length) {
      // Walk back from the end while the odds were on the correct side.
      let i = this.trace.length - 1;
      const right = (p: number) => (holed ? p >= 0.5 : p < 0.5);
      if (right(this.trace[i]!.p)) {
        while (i > 0 && right(this.trace[i - 1]!.p)) i--;
        calledEarlyS = Math.max(0, r.endT - this.trace[i]!.t);
      }
    }
    return {
      ...r,
      oddsTrace: this.trace.slice(),
      minOddsAfterHalf: this.minAfterHalf,
      stayedInRoute: !this.leftRoute,
      calledEarlyS,
    };
  }
}
