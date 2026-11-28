import { dist } from "./vec.js";
export function fitRollDecel(samples) {
    if (samples.length < 6)
        return null;
    const t0 = samples[0].t;
    let d = 0;
    const pts = [{ t: 0, d: 0 }];
    for (let i = 1; i < samples.length; i++) {
        d += dist(samples[i - 1].p, samples[i].p);
        pts.push({ t: samples[i].t - t0, d });
    }
    // Least squares for d = v0·t + c·t², with c = −a/2. Normal equations on [t, t²].
    let s11 = 0;
    let s12 = 0;
    let s22 = 0;
    let b1 = 0;
    let b2 = 0;
    for (const { t, d: y } of pts) {
        const t2 = t * t;
        s11 += t * t;
        s12 += t * t2;
        s22 += t2 * t2;
        b1 += t * y;
        b2 += t2 * y;
    }
    const det = s11 * s22 - s12 * s12;
    if (Math.abs(det) < 1e-12)
        return null;
    const v0 = (b1 * s22 - b2 * s12) / det;
    const c = (s11 * b2 - s12 * b1) / det;
    const decel = -2 * c;
    if (!(decel > 0) || !(v0 > 0))
        return null;
    return { v0, decel };
}
export function fitMatDecel(rolls) {
    const fits = rolls.map(fitRollDecel).filter((f) => f !== null);
    if (fits.length === 0)
        return null;
    const sorted = fits.map((f) => f.decel).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const decel = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return { decel, used: fits.length };
}
