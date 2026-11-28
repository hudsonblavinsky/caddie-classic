// POST /api/gesture { image } → hand gestures (thumbs up / down) from a public Universe model.
import { GESTURE_MODEL, runModel } from "./_lib/roboflow.js";
import { checkPasscode, sendError } from "./_lib/guard.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!checkPasscode(req, res)) return;
  const apiKey = process.env.ROBOFLOW_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Server is missing ROBOFLOW_API_KEY" });
  const image = req.body?.image;
  if (typeof image !== "string" || image.length < 100 || image.length > 4_000_000) return res.status(400).json({ error: "Bad image" });
  try {
    res.status(200).json({ predictions: await runModel({ apiKey, modelId: GESTURE_MODEL, imageBase64: image, confidence: 40 }) });
  } catch (e) {
    sendError(res, e);
  }
}
