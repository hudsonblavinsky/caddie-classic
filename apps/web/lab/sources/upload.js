// Upload source: sample frames from a local video and run the ball model on each through /api/detect.
import { AuthError, detectFrame } from "../api.js";
import { FrameSampler } from "../sampler.js";

export const MAX_FRAMES = 1200;
export const CONCURRENCY = 6;

export function plannedTimes(duration, fps) {
  const step = 1 / fps;
  const times = [];
  for (let t = 0; t < duration - 1e-3 && times.length < MAX_FRAMES; t += step) times.push(Number(t.toFixed(4)));
  return { times, step, capped: duration / step > MAX_FRAMES };
}

/**
 * Runs the model over `samples` (pre-built with t and dets:null), filling in dets.
 * @returns {Promise<{errors:number, fatal:Error|null, apiMs:number[]}>}
 */
export async function processVideo({ url, samples, model, passcode, signal, onProgress }) {
  const sampler = new FrameSampler(url, { maxWidth: 1280, quality: 0.85 });
  let inFlight = 0;
  let finished = 0;
  let errors = 0;
  let fatal = null;
  const apiMs = [];
  const wake = [];
  const waitSlot = () => (inFlight < CONCURRENCY ? Promise.resolve() : new Promise((r) => wake.push(r)));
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
        detectFrame({ image, model, t: sample.t, passcode, signal })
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
            if (e instanceof AuthError) fatal = e;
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
