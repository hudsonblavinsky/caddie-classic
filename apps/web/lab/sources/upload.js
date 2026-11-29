// Upload source: sample frames from a local video and run the ball model on each through /api/detect.
import { detectFrame } from "../api.js";
import { FrameSampler } from "../sampler.js";

export const MAX_FRAMES = 1200;
export const CONCURRENCY = 6;
/** Play live: 30 frames a second, checked while the video plays (up to 5 minutes). */
export const LIVE_FPS = 30;
export const LIVE_MAX_FRAMES = 9000;
export const LIVE_CONCURRENCY = 16;

export function plannedTimes(duration, fps, maxFrames = MAX_FRAMES) {
  const step = 1 / fps;
  const times = [];
  for (let t = 0; t < duration - 1e-3 && times.length < maxFrames; t += step) times.push(Number(t.toFixed(4)));
  return { times, step, capped: duration / step > maxFrames };
}

/**
 * Runs the model over `samples` (pre-built with t and dets:null), filling in dets.
 * @returns {Promise<{errors:number, fatal:Error|null, apiMs:number[]}>}
 */
export async function processVideo({ url, samples, model, signal, onProgress, concurrency = CONCURRENCY, maxWidth = 1280 }) {
  const sampler = new FrameSampler(url, { maxWidth, quality: 0.85 });
  let inFlight = 0;
  let finished = 0;
  let errors = 0;
  let fatal = null;
  const apiMs = [];
  const wake = [];
  const waitSlot = () => (inFlight < concurrency ? Promise.resolve() : new Promise((r) => wake.push(r)));
  try {
    await sampler.open();
    const inv = 1 / sampler.scale;
    const pending = [];
    for (const sample of samples) {
      if (fatal || signal.aborted) break;
      await waitSlot();
      const image = await sampler.frameAt(sample.t);
      inFlight++;
      pending.push(
        detectFrame({ image, model, t: sample.t, signal })
          .then((r) => {
            apiMs.push(r.ms);
            sample.dets = r.predictions.map((p) => ({
              x: p.x * inv,
              y: p.y * inv,
              width: p.width * inv,
              height: p.height * inv,
              confidence: p.confidence,
            }));
          })
          .catch((e) => {
            if (e.name === "AbortError") return;
            sample.error = e.message;
            errors++;
          })
          .finally(() => {
            inFlight--;
            finished++;
            wake.shift()?.();
            onProgress?.(finished, samples.length);
          }),
      );
    }
    await Promise.all(pending);
  } catch (e) {
    fatal = e;
  } finally {
    sampler.close();
  }
  return { errors, fatal, apiMs };
}

/**
 * Play live: a hidden copy of the video plays at normal speed a little ahead of the one on screen,
 * and every frame it shows (30 a second for a 30 fps video) is sent to the model. Samples are
 * appended to `samples` in time order and filled in as results come back. The hidden copy pauses
 * if it gets too far ahead of the playhead or too many requests are waiting.
 * @returns {Promise<{errors:number, fatal:Error|null, apiMs:number[]}>}
 */
export async function streamVideo({ url, samples, model, signal, onProgress, getPlayhead, concurrency = LIVE_CONCURRENCY, maxWidth = 1280, aheadS = 4 }) {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  // Kept in the page (invisible) so the browser decodes and presents its frames.
  Object.assign(v.style, { position: "fixed", left: "-10px", top: "0", width: "2px", height: "2px", opacity: "0", pointerEvents: "none" });
  document.body.appendChild(v);
  v.src = url;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  try {
    await new Promise((resolve, reject) => {
      v.addEventListener("loadedmetadata", resolve, { once: true });
      v.addEventListener("error", () => reject(new Error("The browser can't decode this video. Try exporting it as H.264 MP4.")), { once: true });
    });
  } catch (e) {
    v.remove();
    return { errors: 0, fatal: e, apiMs: [] };
  }
  const scale = Math.min(1, maxWidth / v.videoWidth);
  canvas.width = Math.round(v.videoWidth * scale);
  canvas.height = Math.round(v.videoHeight * scale);
  const inv = 1 / scale;
  const apiMs = [];
  let inFlight = 0;
  let errors = 0;
  let ended = false;
  let lastT = -1;

  return new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      clearInterval(timer);
      v.pause();
      v.remove();
      resolve({ errors, fatal: null, apiMs });
    };
    const check = () => {
      if (signal.aborted) return finish();
      if (ended) {
        if (inFlight === 0) finish();
        return;
      }
      const hold = inFlight >= concurrency * 2 || v.currentTime - getPlayhead() > aheadS;
      if (hold && !v.paused) v.pause();
      else if (!hold && v.paused) v.play().catch(() => {});
    };
    const grab = (t) => {
      if (signal.aborted || ended || !(t > lastT + 1e-4)) return;
      lastT = t;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      const sample = { t: Number(t.toFixed(4)), dets: null, error: null };
      samples.push(sample);
      inFlight++;
      detectFrame({ image: dataUrl.slice(dataUrl.indexOf(",") + 1), model, t, signal })
        .then((r) => {
          apiMs.push(r.ms);
          sample.dets = r.predictions.map((p) => ({ x: p.x * inv, y: p.y * inv, width: p.width * inv, height: p.height * inv, confidence: p.confidence }));
        })
        .catch((e) => {
          sample.error = e.name === "AbortError" ? "stopped" : e.message;
          if (e.name !== "AbortError") errors++;
        })
        .finally(() => {
          inFlight--;
          onProgress?.(v.currentTime, v.duration);
          check();
        });
      check();
    };
    if ("requestVideoFrameCallback" in v) {
      const onFrame = (_now, meta) => {
        grab(meta.mediaTime);
        if (!ended && !signal.aborted) v.requestVideoFrameCallback(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    } else {
      // Older browsers: grab about 30 times a second.
      const poll = setInterval(() => (ended || signal.aborted ? clearInterval(poll) : !v.paused && grab(v.currentTime)), 1000 / LIVE_FPS);
    }
    v.addEventListener("ended", () => {
      ended = true;
      check();
    });
    timer = setInterval(check, 150);
    v.play().catch(() => {});
  });
}
