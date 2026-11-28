// Draws detections and trails over the playing video, and the detection timeline strip.
import { nearestSampleIndex, speedAt } from "./tracker.js";

const COLORS = ["#5ff2d2", "#f5c542", "#ff8a5b", "#9b8cff", "#5bc0ff", "#ff5bb4"];
export const colorFor = (id) => COLORS[(id - 1) % COLORS.length];

/** Where the video is actually drawn inside its element (object-fit: contain). */
function contentRect(video) {
  const w = video.clientWidth;
  const h = video.clientHeight;
  const vw = video.videoWidth || 1;
  const vh = video.videoHeight || 1;
  const s = Math.min(w / vw, h / vh);
  return { s, ox: (w - vw * s) / 2, oy: (h - vh * s) / 2 };
}

/**
 * @param {HTMLCanvasElement} canvas overlay canvas positioned over the video
 * @param {HTMLVideoElement} video
 * @param {{samples: any[], tracks: any[], step: number, minConfidence: number, trailS: number, showLabels: boolean}} state
 */
export function drawOverlay(canvas, video, state) {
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
  const { samples, tracks, step, minConfidence, trailS, showLabels } = state;
  if (!samples.length) return { shown: 0 };
  const t = video.currentTime;
  const { s, ox, oy } = contentRect(video);
  const px = (x) => ox + x * s;
  const py = (y) => oy + y * s;

  // Trails: track points within the last `trailS` seconds.
  for (const tr of tracks) {
    const pts = tr.points.filter((p) => p.t <= t + 1e-6 && p.t >= t - trailS && p.confidence >= minConfidence);
    if (pts.length < 2) continue;
    ctx.strokeStyle = colorFor(tr.id);
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(px(p.x), py(p.y)) : ctx.moveTo(px(p.x), py(p.y))));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Detections from the nearest processed sample (only if close in time).
  const i = nearestSampleIndex(samples, t);
  const sm = samples[i];
  if (!sm || !sm.dets || Math.abs(sm.t - t) > step * 0.75) return { shown: 0 };
  let shown = 0;
  for (const d of sm.dets) {
    if (d.confidence < minConfidence) continue;
    shown++;
    const tr = tracks.find((k) => k.points.some((p) => p.t === sm.t && p.x === d.x && p.y === d.y));
    const color = tr ? colorFor(tr.id) : COLORS[0];
    const r = (Math.max(d.width, d.height) / 2) * s + 6;
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px(d.x), py(d.y), r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (showLabels) {
      const parts = [`${Math.round(d.confidence * 100)}%`];
      if (tr) {
        parts.push(`#${tr.id}`);
        const v = speedAt(tr, sm.t);
        if (v > 20) parts.push(`${Math.round(v)} px/s`);
      }
      const label = parts.join("  ");
      ctx.font = "600 13px ui-monospace, Menlo, monospace";
      const tw = ctx.measureText(label).width;
      const lx = px(d.x) - tw / 2 - 6;
      const ly = py(d.y) - r - 26;
      ctx.fillStyle = "rgba(0,0,0,0.65)";
      ctx.fillRect(lx, ly, tw + 12, 20);
      ctx.fillStyle = color;
      ctx.fillText(label, lx + 6, ly + 14);
    }
  }
  return { shown };
}

/** Timeline strip: one cell per sample, coloured by how many balls were found. */
export function drawTimeline(canvas, samples, duration, currentTime, minConfidence) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#1a2522";
  ctx.fillRect(0, 0, w, h);
  if (!duration) return;
  const cell = Math.max(1, w / Math.max(1, samples.length));
  for (const sm of samples) {
    const x = (sm.t / duration) * w;
    if (!sm.dets) {
      ctx.fillStyle = sm.error ? "#ff5b5b" : "#2b3833";
    } else {
      const n = sm.dets.filter((d) => d.confidence >= minConfidence).length;
      ctx.fillStyle = n === 0 ? "#4a3a2a" : n === 1 ? "#3ddc84" : "#5ff2d2";
    }
    ctx.fillRect(x, 0, Math.ceil(cell), h);
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect((currentTime / duration) * w - 1, 0, 2, h);
}
