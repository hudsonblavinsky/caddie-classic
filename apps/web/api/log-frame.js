// POST /api/log-frame { image, reason, model, mode, puttId } → sends a frame the ball model struggled with
// to Roboflow Vision Events (through a Workflow with the Vision Events block), so it can be reviewed and
// added to the training data. Returns quickly; the Workflow sends the event.
import { DEFAULT_WORKSPACE, HARD_FRAME_WORKFLOW, runWorkflowRaw } from "./_lib/roboflow.js";
import { checkPasscode, sendError } from "./_lib/guard.js";

export const config = { maxDuration: 30 };
const REASONS = new Set(["ball_lost", "putt_lost", "low_confidence", "manual"]);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const apiKey = process.env.ROBOFLOW_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server is missing ROBOFLOW_API_KEY" });
  const { image, reason = "manual", model = "v3", mode = "webcam", puttId = "" } = req.body ?? {};
  if (typeof image !== "string" || image.length < 100 || image.length > 4_000_000) return res.status(400).json({ error: "Bad image" });
  try {
    await runWorkflowRaw({
      apiKey,
      workspace: process.env.ROBOFLOW_WORKSPACE || DEFAULT_WORKSPACE,
      workflowId: HARD_FRAME_WORKFLOW,
      imageBase64: image,
      parameters: {
        reason: REASONS.has(reason) ? reason : "manual",
        model: String(model).slice(0, 20),
        source: String(mode).slice(0, 20),
        putt_id: String(puttId).slice(0, 40),
      },
    });
    res.status(200).json({ ok: true });
  } catch (e) {
    sendError(res, e);
  }
}
