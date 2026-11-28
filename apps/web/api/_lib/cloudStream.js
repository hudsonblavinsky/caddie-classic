// Roboflow Cloud Streaming HTTP API (server-side; uses the workspace API key).
// Docs: docs.roboflow.com → Cloud Streaming (run a workflow, live results, consume results).
const API = "https://api.roboflow.com";

function ws() {
  return encodeURIComponent(process.env.ROBOFLOW_WORKSPACE || "hudsons-workspace-7m230");
}

async function call(method, path, body, fetchImpl = fetch) {
  const key = process.env.ROBOFLOW_API_KEY;
  if (!key) throw Object.assign(new Error("Server is missing ROBOFLOW_API_KEY"), { status: 500 });
  const url = `${API}${path}${path.includes("?") ? "&" : "?"}api_key=${encodeURIComponent(key)}`;
  const res = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = data?.message || data?.error?.message || data?.error || text.slice(0, 300) || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Roboflow ${res.status}: ${typeof msg === "string" ? msg : JSON.stringify(msg)}`), { status: res.status });
  }
  return data ?? {};
}

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

/** Normalise a job record whatever its exact field names are. */
export function normaliseJob(j) {
  const workflow = pick(j, "workflow", "workflowId", "workflowUrl", "workflow_url");
  const source = pick(j, "source", "sourceName", "sourceId", "source_id");
  return {
    id: pick(j, "id", "jobId", "job_id"),
    status: pick(j, "status", "state") ?? "unknown",
    workflow: typeof workflow === "object" ? pick(workflow, "url", "name", "id") : workflow,
    source: typeof source === "object" ? pick(source, "name", "id") : source,
    imageOutput: pick(j, "imageOutput", "image_output"),
    createdAt: pick(j, "createdAt", "created_at", "startedAt"),
  };
}

export async function listJobs(fetchImpl) {
  const data = await call("GET", `/${ws()}/video-jobs/v1`, null, fetchImpl);
  const arr = Array.isArray(data) ? data : pick(data, "jobs", "items", "data", "results") ?? [];
  return arr.map(normaliseJob).filter((j) => j.id);
}

export async function subscribeResults(jobId, fetchImpl) {
  return call("POST", `/${ws()}/video-jobs/v1/${encodeURIComponent(jobId)}/results/subscribe`, {}, fetchImpl);
}

/**
 * Watch grant for annotated video (WHEP). The output-selection field name isn't in the public
 * docs, so try the documented `imageOutput` first, then `output`, then let the job's default apply.
 */
export async function watchJob(jobId, output, fetchImpl) {
  const path = `/${ws()}/video-jobs/v1/${encodeURIComponent(jobId)}/watch`;
  const bodies = output ? [{ imageOutput: output }, { output }, {}] : [{}];
  let lastErr;
  for (const body of bodies) {
    try {
      return await call("POST", path, body, fetchImpl);
    } catch (e) {
      lastErr = e;
      if (![400, 422].includes(e.status)) throw e;
    }
  }
  throw lastErr;
}
