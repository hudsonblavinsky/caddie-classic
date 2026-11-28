import { add, closestOnSegment, dist, dot, len, norm, scale, sub } from "./vec.js";
export const DEFAULT_SIM = {
    decel: 18.1,
    slope: { x: 0, y: 0 },
    restitution: 0.55,
    tangentialKeep: 0.9,
    ballRadius: 0.84,
    dt: 1 / 60,
    maxTime: 15,
    restSpeed: 0.5,
};
export function captureOk(speed, dFromCenter, hole) {
    if (dFromCenter >= hole.radius)
        return false;
    const f = 1 - (dFromCenter / hole.radius) ** 2;
    return speed <= hole.captureSpeed * Math.sqrt(f);
}
function collideRails(s, rails, prm) {
    let hits = 0;
    for (const r of rails) {
        const { point } = closestOnSegment(s.p, r.a, r.b);
        const off = sub(s.p, point);
        const d = len(off);
        if (d >= prm.ballRadius || d === 0)
            continue;
        const n = scale(off, 1 / d);
        const vn = dot(s.v, n);
        if (vn >= 0)
            continue; // moving away already
        const vNormal = scale(n, vn);
        const vTan = sub(s.v, vNormal);
        s.v = add(scale(vTan, prm.tangentialKeep), scale(vNormal, -prm.restitution));
        s.p = add(point, scale(n, prm.ballRadius));
        hits++;
    }
    return hits;
}
export function simulate(start, hole, rails, prm = DEFAULT_SIM, opts = {}) {
    const sampleEvery = opts.sampleEvery ?? 2;
    const horizon = opts.horizon ?? prm.maxTime;
    const s = { p: { ...start.p }, v: { ...start.v } };
    const path = sampleEvery > 0 ? [{ ...s.p }] : [];
    const slopeMag = len(prm.slope);
    let t = 0;
    let step = 0;
    let bounces = 0;
    let closestEdge = hole ? Math.max(0, dist(s.p, hole.center) - hole.radius) : Infinity;
    while (t < horizon) {
        const speed = len(s.v);
        if (speed < prm.restSpeed && slopeMag <= prm.decel)
            break;
        // Friction opposite velocity; never reverses direction within a step.
        const dv = prm.decel * prm.dt;
        s.v = speed <= dv ? { x: 0, y: 0 } : scale(norm(s.v), speed - dv);
        if (slopeMag > 0)
            s.v = add(s.v, scale(prm.slope, prm.dt));
        s.p = add(s.p, scale(s.v, prm.dt));
        if (rails.length)
            bounces += collideRails(s, rails, prm);
        t += prm.dt;
        step++;
        if (sampleEvery > 0 && step % sampleEvery === 0)
            path.push({ ...s.p });
        if (hole) {
            const d = dist(s.p, hole.center);
            closestEdge = Math.min(closestEdge, Math.max(0, d - hole.radius));
            if (!opts.ignoreHole && captureOk(len(s.v), d, hole)) {
                if (sampleEvery > 0)
                    path.push({ ...s.p });
                return { holed: true, rest: { ...hole.center }, path, time: t, closestEdge: 0, bounces };
            }
        }
    }
    if (sampleEvery > 0)
        path.push({ ...s.p });
    return { holed: false, rest: { ...s.p }, path, time: t, closestEdge, bounces };
}
