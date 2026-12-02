// Mapping between source-video pixels and the on-screen video, and the game overlay drawing.
import { matToPx } from "../core/index.js";
import { feetInches, feetPerSecond } from "../game/units.js";
import { stimpText } from "../game/surface.js";

/** Where the video is drawn inside its element (object-fit: contain), in CSS pixels. */
export function contentRect(video) {
  const w = video.clientWidth;
  const h = video.clientHeight;
  const vw = video.videoWidth || 1;
  const vh = video.videoHeight || 1;
  const s = Math.min(w / vw, h / vh);
  return { s, ox: (w - vw * s) / 2, oy: (h - vh * s) / 2, w, h };
}

/** Client (mouse) coordinates → source-video pixels. */
export function clientToVideo(video, clientX, clientY) {
  const r = video.getBoundingClientRect();
  const { s, ox, oy } = contentRect(video);
  return { x: (clientX - r.left - ox) / s, y: (clientY - r.top - oy) / s };
}

/** Prepare the overlay canvas to match the video element and return a context in CSS pixels. */
export function prepareCanvas(canvas, video) {
  const dpr = window.devicePixelRatio || 1;
  const w = video.clientWidth;
  const h = video.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

function pill(ctx, text, x, y, color, size = 14) {
  ctx.font = `700 ${size}px ui-monospace, Menlo, monospace`;
  const tw = ctx.measureText(text).width;
  const pad = 7;
  ctx.fillStyle = "rgba(0,0,0,0.72)";
  ctx.beginPath();
  ctx.roundRect(x - tw / 2 - pad, y - size - pad, tw + pad * 2, size + pad * 2 - 2, 6);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.fillText(text, x, y - 3);
  ctx.textAlign = "start";
}

/**
 * Game overlay: hole outline, other balls, the active ball with trail, speed and distance.
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLVideoElement} video
 * @param {{calibration:any, hole:any, holeBox:{x0:number,y0:number,x1:number,y1:number}}} setup
 * @param {any} snapshot SessionSnapshot from the core engine (inches)
 */
export function drawGame(ctx, video, setup, snapshot, last = null) {
  const { s, ox, oy } = contentRect(video);
  const px = (p) => ({ x: ox + p.x * s, y: oy + p.y * s });
  const fromMat = (p) => px(matToPx(setup.calibration, p));
  const { hole } = setup;

  // Hole outline (an ellipse inside the picked box)
  const b = setup.holeBox;
  const c0 = px({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
  ctx.save();
  ctx.shadowColor = "#f5c542";
  ctx.shadowBlur = 14;
  ctx.strokeStyle = "#f5c542";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(c0.x, c0.y, Math.max(3, ((b.x1 - b.x0) / 2) * s), Math.max(2, ((b.y1 - b.y0) / 2) * s), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Tee box
  if (setup.teeBox) {
    const t0 = px({ x: setup.teeBox.x0, y: setup.teeBox.y0 });
    const t1 = px({ x: setup.teeBox.x1, y: setup.teeBox.y1 });
    ctx.setLineDash([7, 6]);
    ctx.strokeStyle = "rgba(95,242,210,0.85)";
    ctx.lineWidth = 2;
    ctx.strokeRect(t0.x, t0.y, t1.x - t0.x, t1.y - t0.y);
    ctx.setLineDash([]);
    ctx.font = "700 12px system-ui, sans-serif";
    ctx.fillStyle = "rgba(95,242,210,0.95)";
    ctx.fillText("TEE", t0.x + 6, t0.y + 15);
  }

  // Last putt stays labelled where it finished, until the next putt starts.
  if (last) {
    const c = fromMat(last.rest);
    ctx.strokeStyle = last.holed ? "#f5c542" : "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 16, 0, Math.PI * 2);
    ctx.stroke();
    pill(ctx, last.text, c.x, c.y - 24, last.holed ? "#f5c542" : "#ffffff", 15);
  }

  if (!snapshot) return;

  // Other balls: ready ones faint, retired ones fading out.
  for (const b of snapshot.balls) {
    if (b.role === "active") continue;
    const c = fromMat(b.p);
    const alpha = b.role === "retired" ? 0.8 * b.opacity : b.role === "ready" ? 0.55 : 0.25;
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 14, 0, Math.PI * 2);
    ctx.stroke();
  }

  const a = snapshot.active;
  if (!a) return;
  // Trail coloured by speed
  const trail = a.trail.slice(-40);
  for (let i = 1; i < trail.length; i++) {
    const p0 = fromMat(trail[i - 1].p);
    const p1 = fromMat(trail[i].p);
    const dt = trail[i].t - trail[i - 1].t || 1e-3;
    const v = Math.hypot(trail[i].p.x - trail[i - 1].p.x, trail[i].p.y - trail[i - 1].p.y) / dt;
    const k = Math.min(1, v / 96);
    ctx.strokeStyle = `hsl(${180 - 160 * k}, 95%, 60%)`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  const c = fromMat(a.p);
  // Measuring line to the hole
  const hc = fromMat(hole.center);
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = "rgba(245,197,66,0.85)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(c.x, c.y);
  ctx.lineTo(hc.x, hc.y);
  ctx.stroke();
  ctx.setLineDash([]);
  pill(ctx, feetInches(a.distanceToEdge), (c.x + hc.x) / 2, (c.y + hc.y) / 2, "#f5c542");

  ctx.save();
  ctx.shadowColor = "#5ff2d2";
  ctx.shadowBlur = 14;
  ctx.strokeStyle = "#5ff2d2";
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(c.x, c.y, 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  pill(ctx, feetPerSecond(a.speed), c.x, c.y - 26, "#5ff2d2", 15);
}

/** Plain detections (no game set up yet): a ring per ball with its confidence. */
export function drawRawDets(ctx, video, dets, minConfidence) {
  const { s, ox, oy } = contentRect(video);
  for (const d of dets) {
    if (d.confidence < minConfidence) continue;
    const x = ox + d.x * s;
    const y = oy + d.y * s;
    const r = (Math.max(d.width, d.height) / 2) * s + 6;
    ctx.strokeStyle = "#5ff2d2";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    pill(ctx, `${Math.round(d.confidence * 100)}% sure`, x, y - r - 8, "#5ff2d2", 12);
  }
}

/** Setup mode: the click point and/or the box being dragged around the hole. */
export function drawSetupMarks(ctx, video, { click = null, box = null, hole = null }) {
  const { s, ox, oy } = contentRect(video);
  const px = (p) => ({ x: ox + p.x * s, y: oy + p.y * s });
  if (hole) {
    const a = px({ x: hole.x0, y: hole.y0 });
    const b = px({ x: hole.x1, y: hole.y1 });
    ctx.strokeStyle = "#f5c542";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (box) {
    const a = px({ x: box.x0, y: box.y0 });
    const b = px({ x: box.x1, y: box.y1 });
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = "#f5c542";
    ctx.lineWidth = 2;
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (click) {
    const q = px(click);
    ctx.fillStyle = "#f5c542";
    ctx.beginPath();
    ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Fast surface = hot (red), slow = cool (blue). t = 0 fastest .. 1 slowest. */
const surfaceHue = (t) => 8 + 212 * Math.max(0, Math.min(1, t));

/**
 * Estimated surface heat map under the game overlay: one tile per grid cell the balls rolled over,
 * coloured by how quickly the ball slowed there, plus small arrows where balls drifted sideways.
 * @param {ReturnType<import("../game/surface.js").buildSurfaceMap>} map
 */
export function drawSurface(ctx, video, setup, map) {
  if (!map || !map.cells.length) return;
  const { s, ox, oy, w, h } = contentRect(video);
  const fromMat = (p) => {
    const q = matToPx(setup.calibration, p);
    return { x: ox + q.x * s, y: oy + q.y * s };
  };
  // Colour scale: the map's own fast..slow range, but never narrower than ±12% of the median,
  // so an even surface reads as even instead of exaggerating noise.
  const mid = map.medianDecel;
  let lo = Math.min(map.fastDecel, mid * 0.88);
  let hi = Math.max(map.slowDecel, mid * 1.12);
  const tOf = (d) => (d - lo) / (hi - lo || 1);

  ctx.save();
  for (const c of map.cells) {
    const a = fromMat({ x: c.x0, y: c.y0 });
    const b = fromMat({ x: c.x1, y: c.y0 });
    const d = fromMat({ x: c.x1, y: c.y1 });
    const e = fromMat({ x: c.x0, y: c.y1 });
    const alpha = 0.16 + 0.32 * Math.min(1, c.weight / 4);
    ctx.fillStyle = `hsla(${surfaceHue(tOf(c.decel))}, 90%, 55%, ${alpha})`;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(d.x, d.y);
    ctx.lineTo(e.x, e.y);
    ctx.closePath();
    ctx.fill();
  }
  // Drift arrows on a sparser grid (every other cell), only where there's enough evidence.
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 1.5;
  for (const c of map.cells) {
    const i = Math.round(c.x0 / map.cellIn);
    const j = Math.round(c.y0 / map.cellIn);
    if ((i & 1) || (j & 1) || c.weight < 3) continue;
    const mag = Math.hypot(c.drift.x, c.drift.y);
    if (mag < 3) continue;
    const len = Math.min(1.6, mag / 8) * map.cellIn; // inches on the mat
    const cx = (c.x0 + c.x1) / 2;
    const cy = (c.y0 + c.y1) / 2;
    const p0 = fromMat({ x: cx, y: cy });
    const p1 = fromMat({ x: cx + (c.drift.x / mag) * len, y: cy + (c.drift.y / mag) * len });
    const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p1.x - 6 * Math.cos(ang - 0.5), p1.y - 6 * Math.sin(ang - 0.5));
    ctx.lineTo(p1.x - 6 * Math.cos(ang + 0.5), p1.y - 6 * Math.sin(ang + 0.5));
    ctx.closePath();
    ctx.fill();
  }

  // Legend, bottom-left of the picture.
  const lx = ox + 12;
  const ly = Math.min(h, oy + video.videoHeight * s) - 14;
  const barW = 150;
  const fmt = stimpText;
  const title = `Surface (est.) · Stimp ≈ ${fmt(mid)} · ${map.putts} putt${map.putts === 1 ? "" : "s"}`;
  ctx.font = "700 12px system-ui, sans-serif";
  const boxW = Math.max(barW, ctx.measureText(title).width) + 20;
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  ctx.beginPath();
  ctx.roundRect(lx, ly - 52, boxW, 52, 7);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(title, lx + 10, ly - 34);
  const grad = ctx.createLinearGradient(lx + 10, 0, lx + 10 + barW, 0);
  for (let k = 0; k <= 4; k++) grad.addColorStop(k / 4, `hsl(${surfaceHue(k / 4)}, 90%, 55%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(lx + 10, ly - 26, barW, 8);
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillText(`fast ${fmt(lo)}`, lx + 10, ly - 7);
  ctx.textAlign = "right";
  ctx.fillText(`${fmt(hi)} slow`, lx + 10 + barW, ly - 7);
  ctx.textAlign = "start";
  ctx.restore();
}
