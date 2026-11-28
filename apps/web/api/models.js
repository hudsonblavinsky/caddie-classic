// GET /api/models → which ball models the app offers, and whether the server is connected to Roboflow.
import { MODELS } from "./_lib/roboflow.js";

export default function handler(_req, res) {
  res.status(200).json({
    models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label })),
    configured: Boolean(process.env.ROBOFLOW_API_KEY),
  });
}
