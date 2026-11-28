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
 * @typedef {{frameWidth:number, frameHeight:number, holeBox:Box, ballWidthPx:number|null, holeType:"cup"|"ramp"}} SetupInput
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
  const hole = {
    id: "hole-1",
    name: "Hole 1",
    center: { x: 0, y: 0 },
    radius: (k * W) / 2,
    type,
    captureSpeed: DEFAULT_CAPTURE_SPEED[type],
    // No tee to set up: turns are started with Enter, so any ball that starts rolling counts.
    teeZone: { x0: -HUGE, y0: -HUGE, x1: HUGE, y1: HUGE },
    bumpers: [],
    blockers: [],
    decel: DEFAULT_DECEL,
    slope: { x: 0, y: 0 },
    par: 2,
  };
  return { calibration, hole, holeBox: box, scaleFrom: ballPx ? "ball" : "hole", inchesPerPx: k };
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
