// Browser client for the lab's API routes, with retries on rate limits / transient errors.

const PASS_KEY = "caddie-lab-passcode";

export function getPasscode() {
  try {
    return localStorage.getItem(PASS_KEY) || "";
  } catch {
    return "";
  }
}

export function setPasscode(v) {
  try {
    localStorage.setItem(PASS_KEY, v);
  } catch {
    /* storage unavailable: keep it for this page only */
  }
}

export class AuthError extends Error {
  name = "AuthError";
}

export async function fetchModels() {
  const res = await fetch("/api/models");
  if (!res.ok) throw new Error(`Couldn't load models (HTTP ${res.status})`);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{image:string, model:string, t:number, passcode:string, signal?:AbortSignal}} req
 */
export async function detectFrame({ image, model, t, passcode, signal }) {
  let delay = 400;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch("/api/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-lab-passcode": passcode },
        body: JSON.stringify({ image, model, t }),
        signal,
      });
    } catch (e) {
      // "Failed to fetch": a dropped connection. Retry quietly a couple of times.
      if (e.name === "AbortError" || attempt >= 2) throw e;
      await sleep(delay);
      delay *= 2;
      continue;
    }
    if (res.status === 401) throw new AuthError("Wrong passcode");
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 3) {
      let msg = `HTTP ${res.status}`;
      try {
        msg = (await res.json()).error || msg;
      } catch {
        /* keep status text */
      }
      throw new Error(msg);
    }
    await sleep(delay);
    delay *= 2;
  }
}

/** Ask the server's SAM 3 Workflow for holes/cups in one frame. */
export async function findHoles({ image, passcode }) {
  const res = await fetch("/api/find-hole", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-lab-passcode": passcode },
    body: JSON.stringify({ image }),
  });
  if (res.status === 401) throw new AuthError("Wrong passcode");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data.predictions;
}
