// Turns staff clicks on a video frame into a calibrated hole configuration.
// Pixel coordinates are source-video pixels. Game geometry is inches on the floor plane.
import { calibrateFromCorners, DEFAULT_CAPTURE_SPEED, DEFAULT_DECEL, matToPx, pxToMat } from "../core/index.js";

/**
 * @typedef {{x:number,y:number}} P
 * @typedef {{
 *   frameWidth:number, frameHeight:number,
 *   corners: P[],            // 4 floor points: far-left, far-right, near-right, near-left
 *   widthFt:number, lengthFt:number,
 *   holeCenter: P, holeEdge: P,
 *   tee: P,
 *   holeType: "cup"|"ramp",
 * }} SetupClicks
 */

export const SETUP_STEPS = [
  { key: "corner0", label: "Click the FAR-LEFT corner of the mat" },
  { key: "corner1", label: "Click the FAR-RIGHT corner of the mat" },
  { key: "corner2", label: "Click the NEAR-RIGHT corner of the mat" },
  { key: "corner3", label: "Click the NEAR-LEFT corner of the mat" },
  { key: "holeCenter", label: "Click the CENTRE of the hole" },
  { key: "holeEdge", label: "Click the EDGE of the hole" },
  { key: "tee", label: "Click where players PUTT FROM" },
];

export const TEE_HALF_SIZE_IN = 15;

/** Build the calibration + core HoleConfig from completed setup clicks. */
export function buildGameSetup(s) {
  if (!s || s.corners?.length !== 4 || !s.holeCenter || !s.holeEdge || !s.tee) throw new Error("Setup isn't finished");
  if (!(s.widthFt > 0 && s.lengthFt > 0)) throw new Error("Enter the mat's width and length in feet");
  const calibration = calibrateFromCorners(s.corners, s.widthFt * 12, s.lengthFt * 12, s.frameWidth, s.frameHeight);
  const center = pxToMat(calibration, s.holeCenter);
  const edge = pxToMat(calibration, s.holeEdge);
  const radius = Math.max(1, Math.hypot(edge.x - center.x, edge.y - center.y));
  const tee = pxToMat(calibration, s.tee);
  const h = TEE_HALF_SIZE_IN;
  const type = s.holeType === "ramp" ? "ramp" : "cup";
  const hole = {
    id: "hole-1",
    name: "Hole 1",
    center,
    radius,
    type,
    captureSpeed: DEFAULT_CAPTURE_SPEED[type],
    teeZone: { x0: tee.x - h, y0: tee.y - h, x1: tee.x + h, y1: tee.y + h },
    bumpers: [],
    blockers: [],
    decel: DEFAULT_DECEL,
    slope: { x: 0, y: 0 },
    par: 2,
  };
  const distanceIn = Math.hypot(center.x - tee.x, center.y - tee.y);
  return { calibration, hole, distanceIn };
}

/**
 * Floor contact point of a detected ball in source pixels. The bottom of the
 * box touches the floor; 40% of the height below the centre sits close to it
 * for both overhead and low side views.
 */
export const groundPoint = (d) => ({ x: d.x, y: d.y + d.height * 0.4 });

/** Project a circle on the floor into pixels (polyline), for drawing the hole/tee in perspective. */
export function floorCirclePx(calibration, center, radius, n = 40) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(matToPx(calibration, { x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius }));
  }
  return pts;
}

export function floorRectPx(calibration, r) {
  return [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
    { x: r.x0, y: r.y0 },
  ].map((p) => matToPx(calibration, p));
}

export { matToPx, pxToMat };
