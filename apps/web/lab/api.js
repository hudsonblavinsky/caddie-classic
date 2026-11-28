// Browser client for the lab's API routes, with retries on rate limits / transient errors.

export async function fetchModels() {
  const res = await fetch("/api/models");
  if (!res.ok) throw new Error(`Couldn't load models (HTTP ${res.status})`);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{image:string, model:string, t:number, signal?:AbortSignal}} req
 */
export async function detectFrame({ image, model, t, signal }) {
  let delay = 400;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch("/api/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

