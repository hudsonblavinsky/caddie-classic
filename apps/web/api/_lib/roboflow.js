// Roboflow serverless Workflow client used by the API routes. Server-side only: holds the API key.

/** Models the lab can run. Keys are what the browser sends; values are saved Workflows. */
export const MODELS = {
  v2: {
    label: "v2 model (live in Putt Tracker)",
    workflowId: "caddie-classic-ball-detections-batch-1795650145719",
  },
  v3: {
    label: "v3 model (trained on straight putts too)",
    workflowId: "caddie-classic-ball-detections-v3-model",
  },
};

export const DEFAULT_WORKSPACE = "hudsons-workspace-7m230";

/** Logs a hard frame (with the ball model's boxes) to Vision Events for review and retraining. */
export const HARD_FRAME_WORKFLOW = "caddie-classic-hard-frame-to-vision-events";

/**
 * Pull ball predictions out of a Workflow response.
 * Shape: { outputs: [ { ball: { image: {width,height}, predictions: [...] } } ] }
 * Tolerates `ball` being the predictions array itself.
 */
export function parseWorkflowResponse(body, outputName = "ball") {
  const out = Array.isArray(body?.outputs) ? body.outputs[0] : null;
  const ball = out?.[outputName];
  const raw = Array.isArray(ball) ? ball : Array.isArray(ball?.predictions) ? ball.predictions : [];
  const image = (!Array.isArray(ball) && ball?.image) || null;
  const predictions = raw
    .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({
      x: p.x,
      y: p.y,
      width: p.width ?? 0,
      height: p.height ?? 0,
      confidence: p.confidence ?? 0,
      ...(p.class ? { class: p.class } : {}),
    }));
  return {
    predictions,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
  };
}

export async function runBallWorkflow({ apiKey, workspace, workflowId, imageBase64, outputName = "ball", fetchImpl = fetch }) {
  const url = `https://serverless.roboflow.com/${encodeURIComponent(workspace)}/workflows/${encodeURIComponent(workflowId)}`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, inputs: { image: { type: "base64", value: imageBase64 } } }),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message = body?.message || body?.error || text.slice(0, 300) || `HTTP ${res.status}`;
    const err = new Error(`Roboflow ${res.status}: ${message}`);
    err.status = res.status;
    throw err;
  }
  return parseWorkflowResponse(body, outputName);
}

/** Run any saved Workflow and return its first output object as-is. */
export async function runWorkflowRaw({ apiKey, workspace, workflowId, imageBase64, parameters = {}, fetchImpl = fetch }) {
  const url = `https://serverless.roboflow.com/${encodeURIComponent(workspace)}/workflows/${encodeURIComponent(workflowId)}`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, inputs: { image: { type: "base64", value: imageBase64 }, ...parameters } }),
  });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = new Error(`Roboflow ${res.status}: ${body?.message || body?.error || text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return Array.isArray(body?.outputs) ? body.outputs[0] ?? {} : {};
}


