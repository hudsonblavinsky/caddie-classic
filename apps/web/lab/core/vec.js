export const v = (x, y) => ({ x, y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a, k) => ({ x: a.x * k, y: a.y * k });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function norm(a) {
    const l = len(a);
    return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}
export function rotate(a, rad) {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}
export const fromAngle = (rad, mag = 1) => ({
    x: Math.cos(rad) * mag,
    y: Math.sin(rad) * mag,
});
export const angleOf = (a) => Math.atan2(a.y, a.x);
/** Closest point on segment ab to p, and its parameter t in [0, 1]. */
export function closestOnSegment(p, a, b) {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    return { point: add(a, scale(ab, t)), t };
}
/** Distance from p to a polyline, plus the index of the nearest segment. */
export function distToPolyline(p, line) {
    if (line.length === 0)
        return { d: Infinity, seg: -1 };
    if (line.length === 1)
        return { d: dist(p, line[0]), seg: 0 };
    let best = Infinity;
    let seg = 0;
    for (let i = 0; i < line.length - 1; i++) {
        const { point } = closestOnSegment(p, line[i], line[i + 1]);
        const d = dist(p, point);
        if (d < best) {
            best = d;
            seg = i;
        }
    }
    return { d: best, seg };
}
/** Signed side of p relative to the directed line a→b: >0 left, <0 right (y-up convention). */
export const sideOf = (p, a, b) => cross(sub(b, a), sub(p, a));
