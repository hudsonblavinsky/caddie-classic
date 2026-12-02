// Estimated surface heat map: how fast each patch of the mat rolls, learned from the putts.
//
// Every finished putt carries its tracked path (flat-plane inches). Along that path we fit a small
// quadratic to x(t) and y(t) around each point, which gives the ball's velocity and acceleration
// there. The slowdown along the direction of travel is the surface's rolling deceleration at that
// spot (low = fast surface, high = slow), and the sideways part is drift (a tilt or nap pushing the
// ball off line). Points are splatted into a grid with a Gaussian, so each cell is a weighted
// average of every putt that rolled near it. Cells nobody has rolled over stay empty.
//
// Deceleration is also shown as a Stimpmeter reading: how many feet a ball released at the stimp
// speed (≈ 6 ft/s) would roll on that surface, v² / 2a.

export const STIMP_SPEED_IN_S = 72;
export const stimpFeet = (decel) => (decel > 0 ? (STIMP_SPEED_IN_S * STIMP_SPEED_IN_S) / (2 * decel) / 12 : Infinity);
/** Stimp as display text; anything over 30 ft (near-zero slowdown) is just noise, so cap it. */
export const stimpText = (decel) => {
  const f = stimpFeet(decel);
  return f > 30 ? "30+" : f.toFixed(1);
};

export const SURFACE_DEFAULTS = {
  windowIn: 8, // travel either side of a point used for its local fit (sharper map, more noise)
  minHalfS: 0.15, // ...but never less time than this either side
  maxHalfS: 0.4, // ...nor more
  minPoints: 5, // fewer points in the window = skip
  minSpeed: 8, // in/s; slower than this the fit is dominated by jitter and the stopping lurch
  skipStartS: 0.12, // putter impact and skid at the start
  holeClearIn: 6, // ignore points this close to the hole edge (drop-ins, bounces, ramp)
  // in/s². Outside this band it's a bounce or a bad track, not the surface. Kept wide and roughly
  // symmetric around real values (~10–40) so noisy readings average out instead of being biased.
  minDecel: -50,
  maxDecel: 100,
  cellIn: 4, // grid cell size
  sigmaIn: 4.5, // splat radius
  minWeight: 1.2, // cells with less evidence than this aren't drawn
};

/** Least-squares quadratic fit of v(τ) = c0 + c1·τ + c2·τ². Returns [c0, c1, c2] or null. */
function quadFit(ts, vs) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const t2 = t * t;
    s0 += 1; s1 += t; s2 += t2; s3 += t2 * t; s4 += t2 * t2;
    b0 += vs[i]; b1 += vs[i] * t; b2 += vs[i] * t2;
  }
  const m = [
    [s0, s1, s2],
    [s1, s2, s3],
    [s2, s3, s4],
  ];
  const det3 = (a) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det3(m);
  if (Math.abs(d) < 1e-12) return null;
  const b = [b0, b1, b2];
  return [0, 1, 2].map((col) => det3(m.map((row, r) => row.map((v, c) => (c === col ? b[r] : v)))) / d);
}

/**
 * Local speed / slowdown / drift samples along one putt.
 * @param {{t:number,p:{x:number,y:number}}[]} path flat-plane inches
 * @param {{center:{x:number,y:number}, radius:number}|null} hole
 * @returns {{p:{x:number,y:number}, speed:number, decel:number, drift:{x:number,y:number}}[]}
 */
export function rollSamples(path, hole = null, opts = {}) {
  const o = { ...SURFACE_DEFAULTS, ...opts };
  if (!path || path.length < o.minPoints) return [];
  const t0 = path[0].t;
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const { t, p } = path[i];
    if (t - t0 < o.skipStartS) continue;
    if (hole && Math.hypot(p.x - hole.center.x, p.y - hole.center.y) < hole.radius + o.holeClearIn) continue;
    // Window: about `windowIn` of travel either side (rough speed from the neighbours), widened
    // up to maxHalfS when the frame rate is too low to have enough points.
    const a0 = path[Math.max(0, i - 2)];
    const a1 = path[Math.min(path.length - 1, i + 2)];
    const rough = Math.hypot(a1.p.x - a0.p.x, a1.p.y - a0.p.y) / Math.max(1e-3, a1.t - a0.t);
    let half = Math.min(o.maxHalfS, Math.max(o.minHalfS, o.windowIn / Math.max(1, rough)));
    let lo, hi;
    for (;;) {
      lo = i;
      hi = i;
      while (lo > 0 && path[lo - 1].t >= t - half) lo--;
      while (hi + 1 < path.length && path[hi + 1].t <= t + half) hi++;
      if (hi - lo + 1 >= o.minPoints || half >= o.maxHalfS) break;
      half = Math.min(o.maxHalfS, half + 0.05);
    }
    // Need points on both sides, or the fit is an extrapolation.
    if (hi - lo + 1 < o.minPoints || lo === i || hi === i) continue;
    const ts = [], xs = [], ys = [];
    for (let k = lo; k <= hi; k++) {
      ts.push(path[k].t - t);
      xs.push(path[k].p.x);
      ys.push(path[k].p.y);
    }
    const fx = quadFit(ts, xs);
    const fy = quadFit(ts, ys);
    if (!fx || !fy) continue;
    const v = { x: fx[1], y: fy[1] };
    const a = { x: 2 * fx[2], y: 2 * fy[2] };
    const speed = Math.hypot(v.x, v.y);
    if (!(speed >= o.minSpeed)) continue;
    const u = { x: v.x / speed, y: v.y / speed };
    const along = a.x * u.x + a.y * u.y;
    const decel = -along;
    if (!(decel >= o.minDecel && decel <= o.maxDecel)) continue;
    out.push({ p: { x: fx[0], y: fy[0] }, speed, decel, drift: { x: a.x - along * u.x, y: a.y - along * u.y } });
  }
  return out;
}

/**
 * Build the heat map grid from finished putts.
 * @param {{path:any[], outcome?:string}[]} putts
 * @param {{center:{x:number,y:number}, radius:number}|null} hole
 */
export function buildSurfaceMap(putts, hole = null, opts = {}) {
  const o = { ...SURFACE_DEFAULTS, ...opts };
  const cells = new Map();
  const all = [];
  let used = 0;
  const reach = Math.ceil((2 * o.sigmaIn) / o.cellIn);
  for (const r of putts) {
    if (r.outcome === "lost") continue;
    const samples = rollSamples(r.path, hole, o);
    if (!samples.length) continue;
    used++;
    for (const s of samples) {
      all.push(s.decel);
      const ci = Math.floor(s.p.x / o.cellIn);
      const cj = Math.floor(s.p.y / o.cellIn);
      for (let i = ci - reach; i <= ci + reach; i++) {
        for (let j = cj - reach; j <= cj + reach; j++) {
          const cx = (i + 0.5) * o.cellIn;
          const cy = (j + 0.5) * o.cellIn;
          const d2 = (cx - s.p.x) ** 2 + (cy - s.p.y) ** 2;
          const w = Math.exp(-d2 / (2 * o.sigmaIn * o.sigmaIn));
          if (w < 0.05) continue;
          const key = `${i},${j}`;
          let c = cells.get(key);
          if (!c) cells.set(key, (c = { i, j, w: 0, wd: 0, wdx: 0, wdy: 0 }));
          c.w += w;
          c.wd += w * s.decel;
          c.wdx += w * s.drift.x;
          c.wdy += w * s.drift.y;
        }
      }
    }
  }
  const out = [];
  for (const c of cells.values()) {
    if (c.w < o.minWeight) continue;
    out.push({
      x0: c.i * o.cellIn,
      y0: c.j * o.cellIn,
      x1: (c.i + 1) * o.cellIn,
      y1: (c.j + 1) * o.cellIn,
      decel: c.wd / c.w,
      drift: { x: c.wdx / c.w, y: c.wdy / c.w },
      weight: c.w,
    });
  }
  all.sort((a, b) => a - b);
  const median = all.length ? all[Math.floor(all.length / 2)] : null;
  const decels = out.map((c) => c.decel).sort((a, b) => a - b);
  const q = (f) => decels[Math.min(decels.length - 1, Math.floor(f * decels.length))];
  return {
    cells: out,
    putts: used,
    samples: all.length,
    medianDecel: median,
    // 10th / 90th percentile of the cells, so one odd cell doesn't stretch the colour scale.
    fastDecel: decels.length ? q(0.1) : null,
    slowDecel: decels.length ? q(0.9) : null,
    cellIn: o.cellIn,
  };
}
