import { simulate } from "./physics.js";
import { gaussian } from "./random.js";
import { add, angleOf, fromAngle, len, scale } from "./vec.js";
export const DEFAULT_NOISE = { speed: 0.06, headingDeg: 1.5, decel: 0.08 };
export function estimateOdds(state, hole, rails, prm, rng, rolls = 300, noise = DEFAULT_NOISE) {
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
        if (r.holed)
            made++;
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
    value = null;
    alpha;
    constructor(alpha = 0.35) {
        this.alpha = alpha;
    }
    push(x) {
        this.value = this.value === null ? x : this.value + this.alpha * (x - this.value);
        return this.value;
    }
    get() {
        return this.value;
    }
    reset() {
        this.value = null;
    }
}
/** Convenience: advance a state by dt without friction (for latency compensation). */
export const extrapolate = (s, dt) => ({ p: add(s.p, scale(s.v, dt)), v: s.v });
