/** Default capture speeds (in/s) by hole type. Cup: fast balls lip out. Ramp: catches fast balls. */
export const DEFAULT_CAPTURE_SPEED = { cup: 52, ramp: 200 };
export const DEFAULT_DECEL = 18.1;
/** All rail segments for a hole: bumpers plus blocker edges. */
export function railsOf(hole) {
    const rails = [...hole.bumpers];
    for (const r of hole.blockers) {
        const p = [
            { x: r.x0, y: r.y0 },
            { x: r.x1, y: r.y0 },
            { x: r.x1, y: r.y1 },
            { x: r.x0, y: r.y1 },
        ];
        for (let i = 0; i < 4; i++)
            rails.push({ a: p[i], b: p[(i + 1) % 4] });
    }
    return rails;
}
/** Tee position used for route planning: centre of the tee zone. */
export function teeOf(hole) {
    const t = hole.teeZone;
    return { x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 };
}
