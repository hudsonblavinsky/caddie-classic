// POST /api/find-hole { image: <base64 JPEG> } → candidate holes/cups found by SAM 3.
// Used once during setup: the page picks the one nearest the staff's click.
import { DEFAULT_WORKSPACE, HOLE_FINDER_WORKFLOW, runBallWorkflow } from "./_lib/roboflow.js";
import { checkPasscode, sendError } from "./_lib/guard.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const apiKey = process.env.ROBOFLOW_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server is missing ROBOFLOW_API_KEY" });
  const image = req.body?.image;
  if (typeof image !== "string" || image.length < 100) return res.status(400).json({ error: "Missing image" });
  if (image.length > 4_000_000) return res.status(413).json({ error: "Frame too large" });
  try {
    const r = await runBallWorkflow({
      apiKey,
      workspace: process.env.ROBOFLOW_WORKSPACE || DEFAULT_WORKSPACE,
      workflowId: HOLE_FINDER_WORKFLOW,
      imageBase64: image.replace(/^data:image\/\w+;base64,/, ""),
      outputName: "holes",
    });
    res.status(200).json(r);
  } catch (e) {
    sendError(res, e);
  }
}
