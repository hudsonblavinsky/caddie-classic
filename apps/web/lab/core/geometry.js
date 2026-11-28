export function applyH(h, p) {
    const w = h[6] * p.x + h[7] * p.y + h[8];
    return {
        x: (h[0] * p.x + h[1] * p.y + h[2]) / w,
        y: (h[3] * p.x + h[4] * p.y + h[5]) / w,
    };
}
export function invert3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h;
    const B = -(d * i - f * g);
    const C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12)
        throw new Error("Calibration matrix is singular");
    const k = 1 / det;
    return [
        A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
        B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
        C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
    ];
}
/** Solve Ax = b by Gaussian elimination with partial pivoting (small dense systems). */
export function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; col++) {
        let pivot = col;
        for (let r = col + 1; r < n; r++) {
            if (Math.abs(M[r][col]) > Math.abs(M[pivot][col]))
                pivot = r;
        }
        if (Math.abs(M[pivot][col]) < 1e-12)
            throw new Error("Degenerate point configuration");
        [M[col], M[pivot]] = [M[pivot], M[col]];
        for (let r = 0; r < n; r++) {
            if (r === col)
                continue;
            const f = M[r][col] / M[col][col];
            for (let c = col; c <= n; c++)
                M[r][c] -= f * M[col][c];
        }
    }
    return M.map((row, i) => row[n] / row[i]);
}
/** Homography mapping 4 src points onto 4 dst points. */
export function homographyFrom4(src, dst) {
    if (src.length !== 4 || dst.length !== 4)
        throw new Error("Need exactly 4 point pairs");
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
        const { x, y } = src[i];
        const { x: u, y: w } = dst[i];
        A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
        b.push(u);
        A.push([0, 0, 0, x, y, 1, -w * x, -w * y]);
        b.push(w);
    }
    const s = solveLinear(A, b);
    return [s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], 1];
}
/**
 * Calibrate from the 4 mat corners clicked in order:
 * far-left, far-right, near-right, near-left.
 */
export function calibrateFromCorners(cornersPx, matWidthIn, matLengthIn, imageWidth, imageHeight) {
    const dst = [
        { x: 0, y: 0 },
        { x: matWidthIn, y: 0 },
        { x: matWidthIn, y: matLengthIn },
        { x: 0, y: matLengthIn },
    ];
    const toMat = homographyFrom4(cornersPx, dst);
    return { kind: "homography", toMat, toPx: invert3(toMat), imageWidth, imageHeight };
}
/**
 * Quick calibration: tee and hole clicked in pixels, plus the real distance between them.
 * Assumes a top-down camera square to the mat (uniform scale, no perspective, no rotation).
 * The tee becomes the mat origin and mat axes stay aligned with image axes.
 */
export function calibrateFromTeeHole(teePx, holePx, distanceIn, imageWidth, imageHeight) {
    const dpx = Math.hypot(holePx.x - teePx.x, holePx.y - teePx.y);
    if (dpx < 1)
        throw new Error("Tee and hole are the same point");
    const k = distanceIn / dpx; // inches per pixel
    // Pure scale + translation (camera assumed square to the mat).
    const toMat = [k, 0, -k * teePx.x, 0, k, -k * teePx.y, 0, 0, 1];
    return { kind: "similarity", toMat, toPx: invert3(toMat), imageWidth, imageHeight };
}
/** Rescale a pixel point from a frame of size (w, h) to the calibration's image size. */
export function rescalePx(p, w, h, cal) {
    if (w === cal.imageWidth && h === cal.imageHeight)
        return p;
    return { x: (p.x * cal.imageWidth) / w, y: (p.y * cal.imageHeight) / h };
}
export const pxToMat = (cal, p) => applyH(cal.toMat, p);
export const matToPx = (cal, p) => applyH(cal.toPx, p);
/** Local scale (pixels per inch) around a mat point, useful for drawing radii. */
export function pxPerInchAt(cal, p) {
    const a = matToPx(cal, p);
    const b = matToPx(cal, { x: p.x + 1, y: p.y });
    const c = matToPx(cal, { x: p.x, y: p.y + 1 });
    return (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - a.x, c.y - a.y)) / 2;
}
export function normRect(r) {
    return {
        x0: Math.min(r.x0, r.x1),
        y0: Math.min(r.y0, r.y1),
        x1: Math.max(r.x0, r.x1),
        y1: Math.max(r.y0, r.y1),
    };
}
export function inRect(p, r, pad = 0) {
    const n = normRect(r);
    return p.x >= n.x0 - pad && p.x <= n.x1 + pad && p.y >= n.y0 - pad && p.y <= n.y1 + pad;
}
