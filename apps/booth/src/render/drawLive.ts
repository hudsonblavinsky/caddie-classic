/** Phase 1 renderer: the camera frame plus an outline on every detected ball. */
import type { LiveFrame } from "../agent/agentClient.ts";
import { theme } from "../theme.ts";
import { fitContain, toCanvas, type Viewport } from "./viewport.ts";

export function drawLive(ctx: CanvasRenderingContext2D, frame: LiveFrame, opts: { showConfidence: boolean }): Viewport {
  const { width: cw, height: ch } = ctx.canvas;
  const { header, bitmap } = frame;
  const vp = fitContain(header.width, header.height, cw, ch);

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(bitmap, vp.offsetX, vp.offsetY, header.width * vp.scale, header.height * vp.scale);

  const dpr = window.devicePixelRatio || 1;
  for (const d of header.detections) {
    const c = toCanvas(vp, d.x, d.y);
    const r = (Math.max(d.width, d.height) / 2) * vp.scale + 8 * dpr;
    ctx.save();
    ctx.shadowColor = theme.ballGlow;
    ctx.shadowBlur = 12 * dpr;
    ctx.strokeStyle = theme.ball;
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (opts.showConfidence) {
      ctx.font = `${600} ${13 * dpr}px ${theme.fontMono}`;
      ctx.fillStyle = theme.ball;
      ctx.textAlign = "center";
      const label = `${Math.round(d.confidence * 100)}%${d.trackerId !== null ? ` #${d.trackerId}` : ""}`;
      ctx.fillText(label, c.x, c.y - r - 6 * dpr);
    }
  }
  return vp;
}

export function drawNoSignal(ctx: CanvasRenderingContext2D, message: string): void {
  const { width: cw, height: ch } = ctx.canvas;
  const dpr = window.devicePixelRatio || 1;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, cw, ch);
  ctx.fillStyle = theme.textDim;
  ctx.font = `500 ${22 * dpr}px ${theme.font}`;
  ctx.textAlign = "center";
  ctx.fillText(message, cw / 2, ch / 2);
}
