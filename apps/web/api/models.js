// GET /api/models → which models the lab offers and whether a passcode is required.
import { MODELS } from "./_lib/roboflow.js";

export default function handler(_req, res) {
  res.status(200).json({
    models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label })),
    passcodeRequired: Boolean(process.env.LAB_PASSCODE),
    configured: Boolean(process.env.ROBOFLOW_API_KEY),
  });
}
