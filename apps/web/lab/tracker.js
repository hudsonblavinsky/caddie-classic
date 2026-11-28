// Links per-frame ball detections into tracks (greedy nearest neighbour), so playback can draw trails.
// Pure module: no DOM. Coordinates are source-video pixels.

/**
 * @typedef {{x:number,y:number,width:number,height:number,confidence:number}} Det
 * @typedef {{t:number, dets: Det[]}} Sample
 * @typedef {{id:number, points: {t:number,x:number,y:number,confidence:number}[]}} Track
 */

/**
 * @param {Sample[]} samples sorted by t, processed ones only
 * @param {{gatePx:number, maxGapS:number, minConfidence?:number}} opts
 * @returns {Track[]}
 */
export function buildTracks(samples, { gatePx, maxGapS, minConfidence = 0 }) {
  /** @type {Track[]} */
  const tracks = [];
  /** @type {Track[]} */
  let open = [];
  let nextId = 1;
  for (const s of samples) {
    if (!s.dets) continue;
    open = open.filter((tr) => s.t - tr.points[tr.points.length - 1].t <= maxGapS);
    const dets = s.dets.filter((d) => d.confidence >= minConfidence);
    // All candidate pairs, closest first.
    const pairs = [];
    open.forEach((tr, ti) => {
      const last = tr.points[tr.points.length - 1];
      const gap = Math.max(1, (s.t - last.t) / 0.1);
      dets.forEach((d, di) => {
        const dist = Math.hypot(d.x - last.x, d.y - last.y);
        if (dist <= gatePx * gap) pairs.push({ ti, di, dist });
      });
    });
    pairs.sort((a, b) => a.dist - b.dist);
    const usedT = new Set();
    const usedD = new Set();
    for (const p of pairs) {
      if (usedT.has(p.ti) || usedD.has(p.di)) continue;
      usedT.add(p.ti);
      usedD.add(p.di);
      const d = dets[p.di];
      open[p.ti].points.push({ t: s.t, x: d.x, y: d.y, confidence: d.confidence });
    }
    dets.forEach((d, di) => {
      if (usedD.has(di)) return;
      const tr = { id: nextId++, points: [{ t: s.t, x: d.x, y: d.y, confidence: d.confidence }] };
      tracks.push(tr);
      open.push(tr);
    });
  }
  return tracks;
}

/** Pixel speed of a track at time t (px/s), from neighbouring points. */
export function speedAt(track, t) {
  const pts = track.points;
  let i = pts.findIndex((p) => p.t >= t);
  if (i <= 0) i = 1;
  if (i >= pts.length) i = pts.length - 1;
  const a = pts[i - 1];
  const b = pts[i];
  if (!a || !b || b.t === a.t) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t);
}

/** Index of the sample nearest to t (samples sorted by t). */
export function nearestSampleIndex(samples, t) {
  let lo = 0;
  let hi = samples.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(samples[lo - 1].t - t) < Math.abs(samples[lo].t - t)) lo--;
  return lo;
}

/** Summary numbers for the stats panel. */
export function summarize(samples, minConfidence = 0) {
  const done = samples.filter((s) => s.dets);
  let withBall = 0;
  let confSum = 0;
  let confN = 0;
  let maxBalls = 0;
  for (const s of done) {
    const d = s.dets.filter((x) => x.confidence >= minConfidence);
    if (d.length) withBall++;
    maxBalls = Math.max(maxBalls, d.length);
    for (const x of d) {
      confSum += x.confidence;
      confN++;
    }
  }
  return {
    processed: done.length,
    total: samples.length,
    framesWithBall: withBall,
    pctWithBall: done.length ? withBall / done.length : 0,
    meanConfidence: confN ? confSum / confN : null,
    maxBalls,
  };
}
