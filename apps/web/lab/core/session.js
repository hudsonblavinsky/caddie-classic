import { inRect } from "./geometry.js";
import { fitVelocity } from "./kinematics.js";
import { dist, dot, sideOf, sub, norm } from "./vec.js";
export const DEFAULT_TUNING = {
    startSpeed: 8,
    startDisplacement: 0.75,
    minStartSamples: 4,
    minRestS: 0.3,
    requireTowardHole: false,
    towardCos: 0.34,
    minTravel: 0,
    confirmS: 0.5,
    minLaunchSpeed: 0,
    stopSpeed: 3,
    stopHoldS: 0.3,
    missToleranceS: 0.9,
    vanishS: 0.35,
    vanishRadiusFactor: 2.2,
    lostSlowSpeed: 15,
    minConfidence: 0,
    gateBase: 8,
    gateFrames: 3,
    reversalWindowS: 0.3,
    knockDist: 2,
    retireFadeS: 2,
    candidateGate: 4,
    maxBallSpeed: 120,
    candidateTtlS: 1,
};
export class PuttSession {
    phase = "waiting";
    candidates = [];
    retired = [];
    active = null;
    nextId = 1;
    strokes = 0;
    lastT = 0;
    tuning;
    hole;
    constructor(hole, tuning = {}) {
        this.hole = hole;
        this.tuning = { ...DEFAULT_TUNING, ...tuning };
    }
    setHole(hole) {
        this.hole = hole;
        this.reset();
    }
    /** Staff "reset": forget everything on the mat. */
    reset() {
        this.phase = "waiting";
        this.candidates = [];
        this.retired = [];
        this.active = null;
        this.strokes = 0;
    }
    resetStrokes() {
        this.strokes = 0;
    }
    edgeDist(p) {
        return Math.max(0, dist(p, this.hole.center) - this.hole.radius);
    }
    isRetiredSpot(p) {
        return this.retired.some((r) => dist(r.p, p) < this.tuning.knockDist);
    }
    update(frame) {
        const events = [];
        const tu = this.tuning;
        // Gaps between frames longer than 0.2 s don't widen the match distance any further:
        // after a pause, a ball far away is a different ball, not a fast-moving one.
        const dtFrame = this.lastT > 0 ? Math.min(0.2, Math.max(1 / 240, frame.t - this.lastT)) : 1 / 30;
        this.lastT = frame.t;
        const unclaimed = frame.balls.map((b) => ({ p: b.p, c: b.confidence }));
        // 1. Follow the active ball first so it can't be stolen by a nearby ball.
        if (this.active) {
            const a = this.active;
            const k = fitVelocity(a.samples);
            const last = a.samples[a.samples.length - 1];
            const dtSince = frame.t - last.t;
            // Predict where it is now, letting it slow down (it may have stopped while unseen).
            const speed = k?.speed ?? 0;
            const decel = Math.max(1, this.hole.decel);
            const travel = speed > 0 ? Math.min(speed * dtSince - 0.5 * decel * dtSince * dtSince, (speed * speed) / (2 * decel)) : 0;
            const predicted = k && speed > 0 ? { x: k.p.x + (k.v.x / speed) * Math.max(0, travel), y: k.p.y + (k.v.y / speed) * Math.max(0, travel) } : last.p;
            // The longer it's been unseen, the less sure we are where it is.
            const gate = tu.gateBase + tu.gateFrames * speed * dtFrame + 0.5 * speed * Math.min(1, Math.max(0, dtSince - dtFrame));
            let bestI = -1;
            let bestD = gate;
            unclaimed.forEach(({ p }, i) => {
                const d = dist(p, predicted);
                if (d < bestD) {
                    bestD = d;
                    bestI = i;
                }
            });
            if (bestI >= 0) {
                const { p } = unclaimed.splice(bestI, 1)[0];
                a.samples.push({ t: frame.t, p });
                a.lastSeenT = frame.t;
                a.missFrames = 0;
                a.closest = Math.min(a.closest, this.edgeDist(p));
            }
            else {
                a.missFrames++;
            }
            this.advanceActive(frame.t, events, frame.balls);
        }
        // 2. Associate remaining detections with candidate (non-active) balls. Only confident
        //    detections can become candidates (and so start a putt).
        for (let i = unclaimed.length - 1; i >= 0; i--)
            if (unclaimed[i].c < tu.minConfidence)
                unclaimed.splice(i, 1);
        //    Match all balls at once, closest pairs first, so one ball can't take another's detection.
        const pairs = [];
        this.candidates.forEach((c, ci) => {
            const last = c.samples[c.samples.length - 1];
            const fitted = fitVelocity(c.samples)?.speed ?? 0;
            const gate = tu.candidateGate + Math.max(tu.gateFrames * fitted, tu.maxBallSpeed) * dtFrame;
            unclaimed.forEach(({ p }, di) => {
                const d = dist(p, last.p);
                if (d < gate)
                    pairs.push({ ci, di, d });
            });
        });
        pairs.sort((a, b) => a.d - b.d);
        const usedC = new Set();
        const usedD = new Set();
        for (const { ci, di } of pairs) {
            if (usedC.has(ci) || usedD.has(di))
                continue;
            usedC.add(ci);
            usedD.add(di);
            const c = this.candidates[ci];
            c.samples.push({ t: frame.t, p: unclaimed[di].p });
            if (c.samples.length > 30)
                c.samples.shift();
            c.lastT = frame.t;
        }
        for (let i = unclaimed.length - 1; i >= 0; i--)
            if (usedD.has(i))
                unclaimed.splice(i, 1);
        for (const { p } of unclaimed) {
            this.candidates.push({ samples: [{ t: frame.t, p }], lastT: frame.t, restPos: p, restSince: frame.t, lastSlowT: frame.t });
        }
        this.candidates = this.candidates.filter((c) => frame.t - c.lastT <= tu.candidateTtlS);
        // 3. Update rest positions, clear knocked retirements, and look for a new putt.
        for (const c of [...this.candidates]) {
            const k = fitVelocity(c.samples);
            if (!k)
                continue;
            if (k.speed < tu.stopSpeed) {
                c.restPos = k.p;
                c.restSince ??= frame.t;
                c.lastSlowT = frame.t;
            }
            const restedFor = c.restSince === null ? 0 : c.lastSlowT - c.restSince;
            const toHole = sub(this.hole.center, c.restPos);
            const towardOk = !tu.requireTowardHole || dot(k.v, toHole) >= tu.towardCos * Math.hypot(k.v.x, k.v.y) * Math.hypot(toHole.x, toHole.y);
            // A retired ball that's been knocked away is a normal ball again.
            this.retired = this.retired.filter((r) => !(dist(r.p, c.restPos) < tu.knockDist) || dist(k.p, r.p) < tu.knockDist);
            if (this.phase === "waiting" &&
                k.speed > tu.startSpeed &&
                c.samples.length >= tu.minStartSamples &&
                dist(k.p, c.restPos) > tu.startDisplacement &&
                restedFor >= tu.minRestS &&
                towardOk &&
                inRect(c.restPos, this.hole.teeZone, 1) &&
                !this.isRetiredSpot(c.restPos)) {
                this.startPutt(c, k.speed, k.v, frame.t, events);
                this.candidates = this.candidates.filter((x) => x !== c);
                continue;
            }
            // Moving without qualifying as a putt (dragged, carried, rolled back): it has to settle again first.
            if (k.speed > tu.startSpeed && dist(k.p, c.restPos) > tu.startDisplacement)
                c.restSince = null;
        }
        this.retired = this.retired.filter((r) => frame.t - r.at < 3600);
        return { snapshot: this.snapshot(frame.t), events };
    }
    startPutt(c, speed, v, t, events) {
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
    advanceActive(t, events, frameBalls = []) {
        const a = this.active;
        const tu = this.tuning;
        // Wrong ball? The tee ball is still sitting where the putt supposedly started.
        if (t - a.startT <= tu.confirmS) {
            const here = a.samples[a.samples.length - 1].p;
            const stillThere = frameBalls.some((b) => b.confidence >= tu.minConfidence && dist(b.p, a.start) < tu.startDisplacement * 2 && dist(b.p, here) > 3);
            if (stillThere) {
                this.active = null;
                this.phase = "waiting";
                this.strokes = Math.max(0, this.strokes - 1);
                events.push({ type: "putt_cancelled", id: a.id, t, reason: "wrong_ball" });
                return;
            }
        }
        else if (tu.minLaunchSpeed > 0 && a.maxSpeed < tu.minLaunchSpeed) {
            this.active = null;
            this.phase = "waiting";
            this.strokes = Math.max(0, this.strokes - 1);
            events.push({ type: "putt_cancelled", id: a.id, t, reason: "pushed" });
            return;
        }
        const k = fitVelocity(a.samples);
        const last = a.samples[a.samples.length - 1];
        if (k) {
            a.maxSpeed = Math.max(a.maxSpeed, k.speed);
            // The fit at the trigger frame still includes rest samples; settle start speed over the first 0.15 s.
            if (t - a.startT <= 0.15)
                a.startSpeed = Math.max(a.startSpeed, k.speed);
        }
        // Putter head: a real putt rolls one way. Reversal early on → not a putt.
        if (k && t - a.startT <= tu.reversalWindowS && k.speed > tu.stopSpeed && dot(k.v, a.heading) < 0) {
            this.active = null;
            this.phase = "waiting";
            this.strokes = Math.max(0, this.strokes - 1);
            events.push({ type: "putt_cancelled", id: a.id, t, reason: "reversal" });
            return;
        }
        const unseen = t - a.lastSeenT;
        if (unseen > 0 && k) {
            // Vanished near the hole while still rolling into it → holed (the cup/ramp swallowed it).
            const toHole = sub(this.hole.center, last.p);
            const near = dist(last.p, this.hole.center) <= this.hole.radius * tu.vanishRadiusFactor;
            const rollingIn = near && k.speed > tu.stopSpeed && dot(k.v, toHole) > 0;
            if (rollingIn && unseen >= tu.vanishS) {
                this.finish("holed", t, this.hole.center, events);
                return;
            }
            if (unseen > tu.missToleranceS) {
                if (k.speed < tu.lostSlowSpeed) {
                    // It was nearly stopped when the model lost it: score it where it would have come to rest.
                    const decel = Math.max(1, this.hole.decel);
                    const roll = (k.speed * k.speed) / (2 * decel);
                    const dir = k.speed > 0 ? { x: k.v.x / k.speed, y: k.v.y / k.speed } : { x: 0, y: 0 };
                    const rest = { x: k.p.x + dir.x * roll, y: k.p.y + dir.y * roll };
                    const holed = dist(rest, this.hole.center) <= this.hole.radius;
                    this.finish(holed ? "holed" : "missed", t, holed ? this.hole.center : rest, events);
                }
                else {
                    this.finish("lost", t, last.p, events);
                }
                return;
            }
        }
        else if (unseen > tu.missToleranceS) {
            this.finish("lost", t, last.p, events);
            return;
        }
        if (k && k.speed < tu.stopSpeed) {
            a.slowSince ??= t;
            if (t - a.slowSince >= tu.stopHoldS) {
                const holed = dist(k.p, this.hole.center) <= this.hole.radius;
                this.finish(holed ? "holed" : "missed", t, k.p, events);
            }
        }
        else {
            a.slowSince = null;
        }
    }
    finish(outcome, t, rest, events) {
        const a = this.active;
        if (outcome !== "holed" && this.tuning.minTravel > 0) {
            let travel = 0;
            for (let i = 1; i < a.samples.length; i++)
                travel += dist(a.samples[i - 1].p, a.samples[i].p);
            travel = Math.max(travel, dist(a.start, rest));
            if (travel < this.tuning.minTravel) {
                // A nudge (lining the ball up), not a putt.
                this.active = null;
                this.phase = "waiting";
                this.strokes = Math.max(0, this.strokes - 1);
                events.push({ type: "putt_cancelled", id: a.id, t, reason: "nudge" });
                return;
            }
        }
        const finalDistance = outcome === "holed" ? 0 : this.edgeDist(rest);
        const dir = norm(sub(this.hole.center, a.start));
        const along = dot(sub(rest, this.hole.center), dir);
        const lateral = sideOf(rest, a.start, this.hole.center);
        const latDist = Math.abs(lateral) / Math.max(1e-9, dist(a.start, this.hole.center));
        const result = {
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
        if (outcome !== "lost")
            this.retired.push({ p: rest, at: t });
        this.active = null;
        this.phase = "waiting";
        events.push({ type: "putt_finished", result });
    }
    /** Staff override: drop the active ball without a result. */
    voidActive() {
        if (this.active)
            this.strokes = Math.max(0, this.strokes - 1);
        this.active = null;
        this.phase = "waiting";
    }
    snapshot(t) {
        const tu = this.tuning;
        const balls = [];
        for (const r of this.retired) {
            const age = t - r.at;
            if (age < tu.retireFadeS)
                balls.push({ p: r.p, role: "retired", opacity: 1 - age / tu.retireFadeS });
        }
        for (const c of this.candidates) {
            const last = c.samples[c.samples.length - 1].p;
            if (this.isRetiredSpot(last))
                continue;
            const ready = this.phase === "waiting" && inRect(last, this.hole.teeZone, 1);
            balls.push({ p: last, role: ready ? "ready" : "other", opacity: 1 });
        }
        let active = null;
        if (this.active) {
            const a = this.active;
            const k = fitVelocity(a.samples);
            const p = k?.p ?? a.samples[a.samples.length - 1].p;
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
