// POST /api/detect  { image: <base64 JPEG>, model: "v2" | "v3" }
// → { predictions: [{x, y, width, height, confidence}], imageWidth, imageHeight, ms }
// Runs one frame through the ball-detection Workflow. The Roboflow key never leaves the server.
import { DEFAULT_WORKSPACE, MODELS, runBallWorkflow } from "./_lib/roboflow.js";

export const config = { maxDuration: 30 };

const MAX_BASE64_CHARS = 4_000_000; // stays under Vercel's 4.5 MB request limit

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "POST only" });
  }

  const passcode = process.env.LAB_PASSCODE;
  if (passcode && req.headers["x-lab-passcode"] !== passcode) {
    return res.status(401).json({ error: "Wrong or missing passcode" });
  }

  const apiKey = process.env.ROBOFLOW_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server is missing ROBOFLOW_API_KEY" });

  const { image, model = "v2" } = req.body ?? {};
  const choice = MODELS[model];
  if (!choice) return res.status(400).json({ error: `Unknown model "${model}"` });
  if (typeof image !== "string" || image.length < 100) return res.status(400).json({ error: "Missing image" });
  if (image.length > MAX_BASE64_CHARS) return res.status(413).json({ error: "Frame too large" });

  const started = Date.now();
  try {
    const result = await runBallWorkflow({
      apiKey,
      workspace: process.env.ROBOFLOW_WORKSPACE || DEFAULT_WORKSPACE,
      workflowId: choice.workflowId,
      imageBase64: image.replace(/^data:image\/\w+;base64,/, ""),
    });
    return res.status(200).json({ ...result, ms: Date.now() - started });
  } catch (err) {
    const status = err.status === 429 ? 429 : 502;
    return res.status(status).json({ error: err.message });
  }
}
