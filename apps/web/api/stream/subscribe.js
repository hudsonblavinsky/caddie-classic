// POST /api/stream/subscribe { jobId } → short-lived, results-only feed grant for the browser.
// The workspace key stays here; the browser only gets the 10-minute results token.
import { subscribeResults } from "../_lib/cloudStream.js";
import { checkPasscode, sendError } from "../_lib/guard.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const jobId = req.body?.jobId;
  if (typeof jobId !== "string" || !jobId) return res.status(400).json({ error: "Missing jobId" });
  try {
    const g = await subscribeResults(jobId);
    res.status(200).json({
      ended: Boolean(g.ended),
      successorJobId: g.successorJobId ?? null,
      retryAfterSeconds: g.retryAfterSeconds ?? null,
      eventsUrl: g.eventsUrl ?? null,
      pollUrl: g.pollUrl ?? null,
      accessToken: g.accessToken ?? null,
      accessTokenExpiresAt: g.accessTokenExpiresAt ?? null,
      executionGeneration: g.executionGeneration ?? null,
    });
  } catch (e) {
    sendError(res, e);
  }
}
