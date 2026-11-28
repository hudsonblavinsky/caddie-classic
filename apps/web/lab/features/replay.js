// On-demand instant replay. Live modes replay buffered frames; uploaded videos replay the video itself.
import { matToPx } from "../core/index.js";

/**
 * Play buffered frames (slow motion) on a canvas, with the putt's path drawn on top.
 * @param {HTMLCanvasElement} canvas  full-size overlay canvas for the replay
 * @param {{t:number, blob:Blob, w:number, h:number, scale:number}[]} frames
 * @param {{calibration:any}} setup
 * @param {{path:{t:number,p:{x:number,y:number}}[]}} putt
 * @param {{speed?:number, label?:string}} opts
 * @returns {{stop:()=>void, done:Promise<void>}}
 */
export function playFrameReplay(canvas, frames, setup, putt, { speed = 0.5, label = "REPLAY ½×" } = {}) {
  let stopped = false;
  const ctx = canvas.getContext("2d");
  const done = (async () => {
    const bitmaps = [];
    for (const f of frames) bitmaps.push({ t: f.t, img: await createImageBitmap(f.blob), scale: f.scale });
    if (!bitmaps.length) return;
    const t0 = bitmaps[0].t;
    const startWall = performance.now();
    await new Promise((resolve) => {
      const draw = () => {
        if (stopped) return resolve();
        const t = t0 + ((performance.now() - startWall) / 1000) * speed;
        let k = 0;
        while (k + 1 < bitmaps.length && bitmaps[k + 1].t <= t) k++;
        const b = bitmaps[k];
        const dpr = window.devicePixelRatio || 1;
        canvas.width = canvas.clientWidth * dpr;
        canvas.height = canvas.clientHeight * dpr;
        const s = Math.min(canvas.width / b.img.width, canvas.height / b.img.height);
        const ox = (canvas.width - b.img.width * s) / 2;
        const oy = (canvas.height - b.img.height * s) / 2;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(b.img, ox, oy, b.img.width * s, b.img.height * s);
        // Putt path up to now (path is in inches; frames are downscaled by b.scale)
        const pts = putt.path.filter((q) => q.t <= t).map((q) => matToPx(setup.calibration, q.p));
        if (pts.length > 1) {
          ctx.strokeStyle = "#5ff2d2";
          ctx.lineWidth = 4 * dpr;
          ctx.lineJoin = "round";
          ctx.beginPath();
          pts.forEach((p, i) => {
            const x = ox + p.x * b.scale * s;
            const y = oy + p.y * b.scale * s;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          });
          ctx.stroke();
        }
        ctx.font = `800 ${22 * dpr}px system-ui, sans-serif`;
        ctx.fillStyle = "#f5c542";
        ctx.fillText(label, 16 * dpr, 34 * dpr);
        if (k >= bitmaps.length - 1 && t > bitmaps[bitmaps.length - 1].t + 0.6) return resolve();
        requestAnimationFrame(draw);
      };
      draw();
    });
    bitmaps.forEach((b) => b.img.close());
  })();
  return {
    stop: () => {
      stopped = true;
    },
    done,
  };
}

/** Replay part of an uploaded video in slow motion, then pause. */
export function playVideoReplay(video, fromT, toT, speed = 0.5) {
  const prevRate = video.playbackRate;
  video.currentTime = Math.max(0, fromT);
  video.playbackRate = speed;
  video.play().catch(() => {});
  return new Promise((resolve) => {
    const check = () => {
      if (video.currentTime >= toT || video.paused) {
        video.pause();
        video.playbackRate = prevRate;
        video.removeEventListener("timeupdate", check);
        resolve();
      }
    };
    video.addEventListener("timeupdate", check);
  });
}
