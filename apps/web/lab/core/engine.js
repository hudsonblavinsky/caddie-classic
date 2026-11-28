/**
 * Per-frame game engine: session tracking + ideal route + corridor + live odds.
 * Pure and deterministic given a seed, so replays reproduce exactly.
 */
import { railsOf, teeOf } from "./course.js";
import { Ema, estimateOdds, DEFAULT_NOISE } from "./odds.js";
import { DEFAULT_SIM } from "./physics.js";
import { mulberry32 } from "./random.js";
import { checkCorridor, planRoute } from "./route.js";
import { PuttSession } from "./session.js";
import { dist } from "./vec.js";
export const DEFAULT_ENGINE = {
    rolls: 300,
    noise: DEFAULT_NOISE,
    oddsWarmupFrames: 3,
    emaAlpha: 0.35,
    seed: 1,
    tuning: {},
};
const emptyRoute = () => ({ aimRad: 0, speed: 0, path: [], holed: false });
export class GameEngine {
    session;
    hole;
    rails;
    simHole;
    prm;
    rng;
    ema;
    opts;
    route;
    rollFrames = 0;
    trace = [];
    minAfterHalf = null;
    leftRoute = false;
    startDist = 0;
    constructor(hole, opts = {}) {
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
    setHole(hole) {
        this.hole = hole;
        this.session.setHole(hole);
        this.rails = railsOf(hole);
        this.simHole = { center: hole.center, radius: hole.radius, captureSpeed: hole.captureSpeed };
        this.prm = { ...DEFAULT_SIM, decel: hole.decel, slope: hole.slope };
        this.route = this.opts.rolls > 0 ? planRoute(teeOf(hole), this.simHole, this.rails, this.prm) : emptyRoute();
        this.resetRoll();
    }
    resetRoll() {
        this.rollFrames = 0;
        this.trace = [];
        this.minAfterHalf = null;
        this.leftRoute = false;
        this.ema.reset();
    }
    update(frame) {
        const { snapshot, events } = this.session.update(frame);
        let finished = null;
        for (const e of events) {
            if (e.type === "putt_started") {
                this.resetRoll();
                this.startDist = dist(e.start, this.hole.center);
            }
            else if (e.type === "putt_cancelled") {
                this.resetRoll();
            }
            else if (e.type === "putt_finished") {
                finished = this.enrich(e.result);
                this.resetRoll();
            }
        }
        const live = { odds: null, corridor: null, exitPoint: null, projectedPath: [], projectedRest: null };
        const a = snapshot.active;
        if (a && this.opts.rolls <= 0) {
            this.rollFrames++;
        }
        else if (a) {
            this.rollFrames++;
            const state = { p: a.p, v: a.v };
            const o = estimateOdds(state, this.simHole, this.rails, this.prm, this.rng, this.opts.rolls, this.opts.noise);
            const smoothed = this.ema.push(o.p);
            this.trace.push({ t: frame.t, p: smoothed });
            if (dist(a.p, this.hole.center) < this.startDist / 2) {
                this.minAfterHalf = this.minAfterHalf === null ? smoothed : Math.min(this.minAfterHalf, smoothed);
            }
            const c = checkCorridor(state, this.route, o.projectedPath);
            if (c.status === "out_of_route")
                this.leftRoute = true;
            if (this.rollFrames > this.opts.oddsWarmupFrames)
                live.odds = smoothed;
            live.corridor = c.status;
            live.exitPoint = c.exitPoint;
            live.projectedPath = o.projectedPath;
            live.projectedRest = o.projectedHoled ? this.hole.center : o.projectedRest;
        }
        return { snapshot, live, events, finished };
    }
    enrich(r) {
        const holed = r.outcome === "holed";
        let calledEarlyS = null;
        if (r.outcome !== "lost" && this.trace.length) {
            // Walk back from the end while the odds were on the correct side.
            let i = this.trace.length - 1;
            const right = (p) => (holed ? p >= 0.5 : p < 0.5);
            if (right(this.trace[i].p)) {
                while (i > 0 && right(this.trace[i - 1].p))
                    i--;
                calledEarlyS = Math.max(0, r.endT - this.trace[i].t);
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
