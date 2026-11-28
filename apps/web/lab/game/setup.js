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

/**
 * Choose the detected hole nearest the click. Prefers boxes containing the click; ignores
 * anything bigger than a third of the frame (that's the mat or the floor, not a hole).
 * @param {{x:number,y:number,width:number,height:number,confidence:number}[]} preds centre-format boxes
 */
export function pickHole(preds, click, frameWidth, frameHeight) {
  const boxes = preds
    .map((p) => ({ x0: p.x - p.width / 2, y0: p.y - p.height / 2, x1: p.x + p.width / 2, y1: p.y + p.height / 2, p }))
    .filter((b) => (b.x1 - b.x0) * (b.y1 - b.y0) < (frameWidth * frameHeight) / 3);
  if (!boxes.length) return null;
  const pad = Math.max(frameWidth, frameHeight) * 0.02;
  const score = (b) => {
    const inside = click.x >= b.x0 - pad && click.x <= b.x1 + pad && click.y >= b.y0 - pad && click.y <= b.y1 + pad;
    const d = Math.hypot(click.x - (b.x0 + b.x1) / 2, click.y - (b.y0 + b.y1) / 2);
    return (inside ? 0 : 1e6) + d;
  };
  const best = boxes.sort((a, b) => score(a) - score(b))[0];
  const maxDist = Math.max(frameWidth, frameHeight) * 0.12;
  const inside = score(best) < 1e6;
  if (!inside && Math.hypot(click.x - (best.x0 + best.x1) / 2, click.y - (best.y0 + best.y1) / 2) > maxDist) return null;
  return { x0: best.x0, y0: best.y0, x1: best.x1, y1: best.y1 };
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
 * For an upright target (a can), the ball touches its base, not the whole object. Turn a detected
 * box that is taller than it is wide into a flat footprint ellipse at its bottom edge.
 */
export function footprintOf(box) {
  const b = normBox(box);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  if (h < w * 0.6) return b;
  return { x0: b.x0, x1: b.x1, y0: b.y1 - w * 0.3, y1: b.y1 + w * 0.04 };
}

/**
 * Did the ball touch the target? The camera only sees a few frames a second, so check the whole
 * path between frames (segments), not just the frames themselves, and treat a bounce back off
 * the target as a hit.
 * @param {{t:number,p:{x:number,y:number}}[]} path  ball centre, flat-plane inches
 * @param {{center:{x:number,y:number}, radius:number}} hole
 */
export function touchedTarget(path, hole, { slackIn = 1.5 } = {}) {
  if (!path?.length) return false;
  const reach = hole.radius + BALL_DIAMETER_IN / 2 + slackIn;
  const c = hole.center;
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
  // Bounce: heading toward the target, then away, while close to it.
  for (let i = 2; i < path.length; i++) {
    const a = path[i - 2].p;
    const b = path[i - 1].p;
    const d = path[i].p;
    const toward = (b.x - a.x) * (c.x - a.x) + (b.y - a.y) * (c.y - a.y) > 0;
    const away = (d.x - b.x) * (c.x - b.x) + (d.y - b.y) * (c.y - b.y) < 0;
    if (toward && away && Math.hypot(b.x - c.x, b.y - c.y) <= reach + 3) return true;
  }
  return false;
}
