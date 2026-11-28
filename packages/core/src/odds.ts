/**
 * Live "odds of dropping": Monte Carlo rolls from the current ball state with
 * noise on speed, heading and friction, smoothed with an EMA.
 */
import type { Segment } from "./course.ts";
import { simulate, type BallState, type SimHole, type SimParams } from "./physics.ts";
import { gaussian, type Rng } from "./random.ts";
import { add, angleOf, fromAngle, len, scale, type Vec2 } from "./vec.ts";

export interface OddsNoise {
  /** Fractional 1σ on speed (0.06 = ±6%). */
  speed: number;
  /** 1σ on heading, degrees. */
  headingDeg: number;
  /** Fractional 1σ on deceleration. */
  decel: number;
}

export const DEFAULT_NOISE: OddsNoise = { speed: 0.06, headingDeg: 1.5, decel: 0.08 };

export interface OddsResult {
  /** Probability in [0, 1]. */
  p: number;
  /** Mean resting point of the misses (or hole centre if all drop). */
  projectedRest: Vec2;
  /** Deterministic (noise-free) projected path. */
  projectedPath: Vec2[];
  projectedHoled: boolean;
}

export function estimateOdds(
  state: BallState,
  hole: SimHole,
  rails: readonly Segment[],
  prm: SimParams,
  rng: Rng,
  rolls = 300,
  noise: OddsNoise = DEFAULT_NOISE,
): OddsResult {
  const speed = len(state.v);
  const heading = angleOf(state.v);
  const sampleOpts = { sampleEvery: 0 };
  let made = 0;
  let sx = 0;
  let sy = 0;
  let misses = 0;
  for (let i = 0; i < rolls; i++) {
    const sp = Math.max(0, speed * (1 + noise.speed * gaussian(rng)));
    const hd = heading + ((noise.headingDeg * Math.PI) / 180) * gaussian(rng);
    const dc = Math.max(0.1, prm.decel * (1 + noise.decel * gaussian(rng)));
    const r = simulate({ p: state.p, v: fromAngle(hd, sp) }, hole, rails, { ...prm, decel: dc }, sampleOpts);
    if (r.holed) made++;
    else {
      sx += r.rest.x;
      sy += r.rest.y;
      misses++;
    }
  }
  const det = simulate(state, hole, rails, prm, { sampleEvery: 3 });
  return {
    p: made / rolls,
    projectedRest: misses ? { x: sx / misses, y: sy / misses } : { ...hole.center },
    projectedPath: det.path,
    projectedHoled: det.holed,
  };
}

/** Exponential moving average with a configurable weight on the new sample. */
export class Ema {
  private value: number | null = null;
  private readonly alpha: number;
  constructor(alpha = 0.35) {
    this.alpha = alpha;
  }
  push(x: number): number {
    this.value = this.value === null ? x : this.value + this.alpha * (x - this.value);
    return this.value;
  }
  get(): number | null {
    return this.value;
  }
  reset(): void {
    this.value = null;
  }
}

/** Convenience: advance a state by dt without friction (for latency compensation). */
export const extrapolate = (s: BallState, dt: number): BallState => ({ p: add(s.p, scale(s.v, dt)), v: s.v });
