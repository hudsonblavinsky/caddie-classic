// POST /api/pose { image } → the main person's body keypoints (for stroke analysis).
import { DEFAULT_WORKSPACE, parsePose, POSE_WORKFLOW, runWorkflowRaw } from "./_lib/roboflow.js";
import { checkPasscode, sendError } from "./_lib/guard.js";

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const apiKey = process.env.ROBOFLOW_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server is missing ROBOFLOW_API_KEY" });
  const image = req.body?.image;
  if (typeof image !== "string" || image.length < 100 || image.length > 4_000_000) return res.status(400).json({ error: "Bad image" });
  try {
    const out = await runWorkflowRaw({ apiKey, workspace: process.env.ROBOFLOW_WORKSPACE || DEFAULT_WORKSPACE, workflowId: POSE_WORKFLOW, imageBase64: image });
    res.status(200).json({ person: parsePose(out) });
  } catch (e) {
    sendError(res, e);
  }
}
