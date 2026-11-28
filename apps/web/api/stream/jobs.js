// GET /api/stream/jobs → this workspace's Cloud Streaming jobs (for picking the live camera).
import { listJobs } from "../_lib/cloudStream.js";
import { checkPasscode, sendError } from "../_lib/guard.js";

export default async function handler(req, res) {
  if (!checkPasscode(req, res)) return;
  try {
    const jobs = await listJobs();
    res.status(200).json({ jobs });
  } catch (e) {
    sendError(res, e);
  }
}
