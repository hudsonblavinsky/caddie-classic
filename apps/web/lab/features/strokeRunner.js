// Runs the pose Workflow on frames from just before a putt and turns them into stroke tips.
import { analyzeStroke } from "../game/stroke.js";
import { blobToBase64 } from "../ui/framebuffer.js";
import { postJson } from "./post.js";

/**
 * @param {{t:number, image?:string, blob?:Blob}[]} frames candidate frames around the stroke
 * @param {number} impactT when the ball started moving (same clock as frames' t)
 */
export async function runStrokeAnalysis(frames, impactT, passcode, { maxFrames = 10, concurrency = 3 } = {}) {
  const window = frames.filter((f) => f.t >= impactT - 2.2 && f.t <= impactT + 0.25);
  if (window.length < 3) return analyzeStroke([], impactT);
  const step = Math.max(1, Math.ceil(window.length / maxFrames));
  const pick = window.filter((_, i) => i % step === 0);
  const poses = [];
  let i = 0;
  async function worker() {
    while (i < pick.length) {
      const f = pick[i++];
      try {
        const image = f.image ?? (await blobToBase64(f.blob));
        const { person } = await postJson("/api/pose", { image }, passcode);
        if (person) poses.push({ t: f.t, keypoints: person.keypoints });
      } catch {
        /* one bad frame shouldn't spoil the analysis */
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  poses.sort((a, b) => a.t - b.t);
  return analyzeStroke(poses, impactT);
}
