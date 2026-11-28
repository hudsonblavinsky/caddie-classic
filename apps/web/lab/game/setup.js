// One-click hole setup. The staff click the hole (or drag a box around it); everything else is
// measured relative to the picture, using the golf ball itself as the ruler (a ball is 1.68 in wide).
//
// Geometry: pixels are mapped to a flat, hole-centred plane. The hole's outline tells us how
// squashed the floor looks from this camera (a round hole seen from a low angle is a wide, short
// ellipse), so vertical pixels are stretched by width/height to undo that near the hole. The scale
// comes from the ball's width in pixels, or from the hole (assumed a 4.25 in cup) if no ball is seen.
import { DEFAULT_CAPTURE_SPEED, DEFAULT_DECEL, invert3 } from "../core/index.js";

export const BALL_DIAMETER_IN = 1.68;
export const CUP_DIAMETER_IN = 4.25;
const HUGE = 1e6;

/**
 * @typedef {{x0:number,y0:number,x1:number,y1:number}} Box  source-video pixels
 * @typedef {{frameWidth:number, frameHeight:number, holeBox:Box, teeBox?:Box, ballWidthPx:number|null, holeType:"target"|"cup"|"ramp"}} SetupInput
 */

export function normBox(b) {
  return { x0: Math.min(b.x0, b.x1), y0: Math.min(b.y0, b.y1), x1: Math.max(b.x0, b.x1), y1: Math.max(b.y0, b.y1) };
}

/** Build the calibration and core HoleConfig from the hole outline. */
export function buildGameSetup(s) {
  if (!s?.holeBox) throw new Error("Pick the hole first");
  const box = normBox(s.holeBox);
  const W = box.x1 - box.x0;
  const H = box.y1 - box.y0;
  if (W < 4 || H < 2) throw new Error("That outline is too small. Drag a box around the whole hole.");
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const squash = Math.min(8, Math.max(1, W / H));
  const ballPx = s.ballWidthPx && s.ballWidthPx > 2 ? s.ballWidthPx : null;
  const k = ballPx ? BALL_DIAMETER_IN / ballPx : CUP_DIAMETER_IN / W; // inches per pixel
  const toMat = [k, 0, -k * cx, 0, k * squash, -k * squash * cy, 0, 0, 1];
  const calibration = {
    kind: "similarity",
    toMat,
    toPx: invert3(toMat),
    imageWidth: s.frameWidth,
    imageHeight: s.frameHeight,
  };
  const type = s.holeType === "ramp" ? "ramp" : "cup";
  // Tee box: putts only count when the ball starts inside it. Mapped to the flat plane.
  let teeZone = { x0: -HUGE, y0: -HUGE, x1: HUGE, y1: HUGE };
  let teeBox = null;
  if (s.teeBox) {
    teeBox = normBox(s.teeBox);
    const a = { x: k * (teeBox.x0 - cx), y: k * squash * (teeBox.y0 - cy) };
    const b = { x: k * (teeBox.x1 - cx), y: k * squash * (teeBox.y1 - cy) };
    teeZone = { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }
  const hole = {
    id: "hole-1",
    name: "Hole 1",
    center: { x: 0, y: 0 },
    radius: (k * W) / 2,
    type,
    captureSpeed: DEFAULT_CAPTURE_SPEED[type],
    teeZone,
    bumpers: [],
    blockers: [],
    decel: DEFAULT_DECEL,
    slope: { x: 0, y: 0 },
    par: 2,
  };
  return { calibration, hole, holeBox: box, teeBox, scaleFrom: ballPx ? "ball" : "hole", inchesPerPx: k };
}


/** Median width of the balls the model is sure about, to use as the ruler. */
export function medianBallWidth(dets, minConfidence = 0.5) {
  const w = dets.filter((d) => d.confidence >= minConfidence && d.width > 2).map((d) => d.width).sort((a, b) => a - b);
  if (!w.length) return null;
  return w[Math.floor(w.length / 2)];
}

/**
 * Floor contact point of a detected ball in source pixels. The bottom of the box touches the
 * floor; 40% of the height below the centre sits close to it for overhead and low side views.
 */
export const groundPoint = (d) => ({ x: d.x, y: d.y + d.height * 0.4 });


/**
 * Did the ball reach the target? It counts if it touched it, dropped in, or bounced off it.
 * The camera only sees a few frames a second, so check the whole path between frames (segments,
 * not just the frames), and treat a sharp change of direction near the target as a bounce off it.
 * @param {{t:number,p:{x:number,y:number}}[]} path  ball centre, flat-plane inches
 * @param {{center:{x:number,y:number}, radius:number}} hole
 */
export function touchedTarget(path, hole, { slackIn = 1.5, bounceZoneIn = 6, minStepIn = 0.75 } = {}) {
  if (!path?.length) return false;
  const reach = hole.radius + BALL_DIAMETER_IN / 2 + slackIn;
  const c = hole.center;
  const near = (p, r) => Math.hypot(p.x - c.x, p.y - c.y) <= r;
  const segDist = (a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y);
  };
  for (let i = 0; i < path.length; i++) {
    const d = i ? segDist(path[i - 1].p, path[i].p) : Math.hypot(path[0].p.x - c.x, path[0].p.y - c.y);
    if (d <= reach) return true;
  }
  // Bounce: ignore jitter (tiny steps), then look for a turn sharper than ~75° close to the target.
  const pts = [path[0].p];
  for (const q of path) {
    const last = pts[pts.length - 1];
    if (Math.hypot(q.p.x - last.x, q.p.y - last.y) >= minStepIn) pts.push(q.p);
  }
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 2];
    const b = pts[i - 1];
    const d = pts[i];
    const v1 = { x: b.x - a.x, y: b.y - a.y };
    const v2 = { x: d.x - b.x, y: d.y - b.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    if (cos < 0.26 && near(b, reach + bounceZoneIn)) return true;
  }
  return false;
}
