import { simulate } from "./physics.js";
import { add, angleOf, dist, distToPolyline, dot, fromAngle, norm, scale, sideOf, sub } from "./vec.js";
export const DEFAULT_ROLL_PAST = 14;
export const CORRIDOR_HALF_WIDTH = 3;
export function reflectAcross(p, seg) {
    const d = norm(sub(seg.b, seg.a));
    const ap = sub(p, seg.a);
    const along = scale(d, dot(ap, d));
    const perp = sub(ap, along);
    return add(seg.a, sub(along, perp));
}
/**
 * Cost of a trial putt with the hole switched off: how close it passes the hole
 * centre, and how far it rolls on after that point versus the target roll-past.
 */
function trialCost(tee, aim, speed, hole, rails, prm, rollPast) {
    const r = simulate({ p: tee, v: fromAngle(aim, speed) }, hole, rails, prm, { ignoreHole: true, sampleEvery: 1 });
    let best = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < r.path.length; i++) {
        const d = dist(r.path[i], hole.center);
        if (d < best) {
            best = d;
            bestIdx = i;
        }
    }
    let after = 0;
    for (let i = bestIdx; i < r.path.length - 1; i++)
        after += dist(r.path[i], r.path[i + 1]);
    const miss = best / hole.radius;
    return miss * miss + 0.02 * (after - rollPast) ** 2;
}
export function planRoute(tee, hole, rails, prm, rollPast = DEFAULT_ROLL_PAST) {
    const seeds = [hole.center, ...rails.map((r) => reflectAcross(hole.center, r))];
    let best = { aim: angleOf(sub(hole.center, tee)), speed: 1, cost: Infinity };
    for (const target of seeds) {
        const d0 = dist(tee, target);
        const aim0 = angleOf(sub(target, tee));
        // Speed guess from v² = 2·a·(distance + roll-past) on a flat mat.
        let speed = Math.sqrt(2 * prm.decel * (d0 + rollPast));
        let aim = aim0;
        let cost = trialCost(tee, aim, speed, hole, rails, prm, rollPast);
        // Coarse-to-fine coordinate search around the seed.
        for (const [da, ds] of [
            [0.06, 0.15],
            [0.02, 0.05],
            [0.006, 0.015],
            [0.002, 0.005],
        ]) {
            let improved = true;
            let guard = 0;
            while (improved && guard++ < 40) {
                improved = false;
                for (const [ta, ts] of [
                    [aim + da, speed],
                    [aim - da, speed],
                    [aim, speed * (1 + ds)],
                    [aim, speed * (1 - ds)],
                ]) {
                    const c = trialCost(tee, ta, ts, hole, rails, prm, rollPast);
                    if (c < cost) {
                        cost = c;
                        aim = ta;
                        speed = ts;
                        improved = true;
                    }
                }
            }
        }
        if (cost < best.cost)
            best = { aim, speed, cost };
    }
    const final = simulate({ p: tee, v: fromAngle(best.aim, best.speed) }, hole, rails, prm, { sampleEvery: 2 });
    return { aimRad: best.aim, speed: best.speed, path: final.path, holed: final.holed };
}
/**
 * Classify the live ball against the corridor. `projected` is the noise-free
 * projected path from the current state (first ~1 s is what matters).
 */
export function checkCorridor(ball, route, projected, halfWidth = CORRIDOR_HALF_WIDTH, lookaheadPoints = 20) {
    const { d: offset } = distToPolyline(ball.p, route.path);
    if (offset > halfWidth)
        return { status: "out_of_route", offset, exitPoint: ball.p };
    const n = Math.min(projected.length, lookaheadPoints);
    for (let i = 0; i < n; i++) {
        const q = projected[i];
        const { d, seg } = distToPolyline(q, route.path);
        if (d > halfWidth) {
            const a = route.path[seg];
            const b = route.path[Math.min(seg + 1, route.path.length - 1)];
            // Mat y grows toward the camera's bottom, so flip the sign to get the player's left.
            const left = sideOf(q, a, b) < 0;
            return { status: left ? "trending_left" : "trending_right", offset, exitPoint: q };
        }
    }
    return { status: "in_route", offset, exitPoint: null };
}
export const ballStateAt = (p, v) => ({ p, v });
