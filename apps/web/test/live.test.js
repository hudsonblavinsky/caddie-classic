import { test } from "node:test";
import assert from "node:assert/strict";
import { listJobs, subscribeResults, watchJob, normaliseJob } from "../api/_lib/cloudStream.js";
import { parseStreamResult } from "../lab/sources/live.js";

process.env.ROBOFLOW_API_KEY = "k";
process.env.ROBOFLOW_WORKSPACE = "ws";

const json = (status, body) => new Response(JSON.stringify(body), { status });

test("parses a Cloud Streaming result into detections and capture time", () => {
  const r = parseStreamResult({
    frameId: 12,
    timestamp: "2026-11-28T16:00:01.250000Z",
    latencyMs: 80,
    outputs: { ball: { image: { width: 1920, height: 1080 }, predictions: [{ x: 5, y: 6, width: 30, height: 30, confidence: 0.8, tracker_id: 2 }] }, annotated: { type: "image_ref" } },
  });
  assert.equal(r.dets.length, 1);
  assert.equal(r.imageWidth, 1920);
  assert.equal(r.t, Date.parse("2026-11-28T16:00:01.25Z") / 1000);
  assert.deepEqual(parseStreamResult({ outputs: { ball: [{ x: 1, y: 2 }] } }).dets[0].x, 1);
});

test("lists jobs from the documented path with the key as Bearer", async () => {
  let seen;
  const jobs = await listJobs(async (url, init) => {
    seen = { url, init };
    return json(200, { jobs: [{ jobId: "j1", status: "running", workflow: { url: "caddie-classic-putt-tracker" }, sourceName: "Phone" }] });
  });
  assert.match(seen.url, /^https:\/\/api\.roboflow\.com\/ws\/video-jobs\/v1\?api_key=k$/);
  assert.equal(seen.init.headers.Authorization, "Bearer k");
  assert.deepEqual(jobs[0], { id: "j1", status: "running", workflow: "caddie-classic-putt-tracker", source: "Phone", imageOutput: undefined, createdAt: undefined });
  assert.equal(normaliseJob({ id: "x" }).status, "unknown");
});

test("subscribe posts to results/subscribe", async () => {
  let url;
  const g = await subscribeResults("j 1", async (u) => {
    url = u;
    return json(200, { eventsUrl: "wss://x/events/ws?job=j", accessToken: "t" });
  });
  assert.match(url, /\/ws\/video-jobs\/v1\/j%201\/results\/subscribe/);
  assert.equal(g.accessToken, "t");
});

test("watch falls back through body shapes on 400", async () => {
  const bodies = [];
  const g = await watchJob("j", "annotated", async (_u, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length < 2 ? json(400, { message: "unknown field" }) : json(200, { whepUrl: "https://w/whep?x=1" });
  });
  assert.deepEqual(bodies, [{ imageOutput: "annotated" }, { output: "annotated" }]);
  assert.equal(g.whepUrl, "https://w/whep?x=1");
  await assert.rejects(watchJob("j", "a", async () => json(403, { message: "nope" })), /403/);
});

test("webcam results are delivered in capture order, skipping failures", async () => {
  globalThis.document ??= { createElement: () => ({ getContext: () => ({}) }) };
  const { OrderedDelivery } = await import("../lab/sources/webcam.js");
  const got = [];
  const d = new OrderedDelivery((v) => got.push(v));
  d.put(1, "b");
  d.put(2, null);
  assert.deepEqual(got, []);
  d.put(0, "a");
  d.put(3, "d");
  assert.deepEqual(got, ["a", "b", "d"]);
});
