import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWorkflowResponse, runBallWorkflow, MODELS } from "../api/_lib/roboflow.js";
import handler from "../api/detect.js";
import { buildTracks, nearestSampleIndex, summarize } from "../lab/tracker.js";

test("parses the Workflow response shape", () => {
  const out = parseWorkflowResponse({
    outputs: [{ ball: { image: { width: 1280, height: 720 }, predictions: [{ x: 10, y: 20, width: 30, height: 30, confidence: 0.9, class: "ball" }] } }],
  });
  assert.equal(out.imageWidth, 1280);
  assert.deepEqual(out.predictions, [{ x: 10, y: 20, width: 30, height: 30, confidence: 0.9, class: "ball" }]);
  assert.deepEqual(parseWorkflowResponse({}).predictions, []);
});

test("calls the right serverless URL with the key in the body", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ outputs: [{ ball: { predictions: [] } }] }), { status: 200 });
  };
  await runBallWorkflow({ apiKey: "k", workspace: "ws", workflowId: MODELS.v3.workflowId, imageBase64: "abc", fetchImpl });
  assert.equal(seen.url, "https://serverless.roboflow.com/ws/workflows/caddie-classic-ball-detections-v3-model");
  assert.equal(seen.body.api_key, "k");
  assert.equal(seen.body.inputs.image.type, "base64");
});

function mockRes() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

test("detect route enforces passcode, model and image", async () => {
  process.env.ROBOFLOW_API_KEY = "k";
  process.env.LAB_PASSCODE = "putt";
  let res = mockRes();
  await handler({ method: "POST", headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 401);
  res = mockRes();
  await handler({ method: "POST", headers: { "x-lab-passcode": "putt" }, body: { image: "x".repeat(200), model: "nope" } }, res);
  assert.equal(res.statusCode, 400);
  res = mockRes();
  await handler({ method: "GET", headers: {}, body: {} }, res);
  assert.equal(res.statusCode, 405);
  delete process.env.LAB_PASSCODE;
});

test("tracker links a moving ball and ignores a far-away second ball", () => {
  const samples = [];
  for (let i = 0; i < 10; i++) {
    samples.push({
      t: i * 0.1,
      dets: [
        { x: 100 + i * 50, y: 500, width: 40, height: 40, confidence: 0.9 },
        { x: 1500, y: 200, width: 40, height: 40, confidence: 0.8 },
      ],
    });
  }
  const tracks = buildTracks(samples, { gatePx: 150, maxGapS: 0.35 });
  assert.equal(tracks.length, 2);
  assert.ok(tracks.every((t) => t.points.length === 10));
  assert.equal(nearestSampleIndex(samples, 0.44), 4);
  const s = summarize(samples, 0.85);
  assert.equal(s.framesWithBall, 10);
  assert.equal(s.maxBalls, 1);
});
