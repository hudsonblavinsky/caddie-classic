// POST /api/stream/watch { jobId, output } → WHEP playback grant for the job's annotated video.
// The browser renews it every ~30 s while watching.
import { watchJob } from "../_lib/cloudStream.js";
import { checkPasscode, sendError } from "../_lib/guard.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const { jobId, output } = req.body ?? {};
  if (typeof jobId !== "string" || !jobId) return res.status(400).json({ error: "Missing jobId" });
  try {
    const g = await watchJob(jobId, typeof output === "string" && output ? output : "annotated");
    res.status(200).json({
      whepUrl: g.whepUrl ?? null,
      requestedUntil: g.watch?.requestedUntil ?? g.requestedUntil ?? null,
      executionGeneration: g.executionGeneration ?? null,
    });
  } catch (e) {
    sendError(res, e);
  }
}
