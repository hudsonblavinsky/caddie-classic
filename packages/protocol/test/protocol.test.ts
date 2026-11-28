import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFrame, encodeFrame, PROTOCOL_VERSION, type FrameHeader } from "../src/index.ts";

const header: FrameHeader = {
  v: PROTOCOL_VERSION,
  type: "frame",
  seq: 42,
  t: 12.5,
  sentAtMs: 1_700_000_000_000,
  inferMs: 4.5,
  width: 1920,
  height: 1080,
  detections: [{ x: 10, y: 20, width: 40, height: 40, confidence: 0.94, trackerId: 3, className: "ball", speedMps: 1.2 }],
};

test("frame round-trips through the binary format", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const out = decodeFrame(encodeFrame(header, jpeg));
  assert.deepEqual(out.header, header);
  assert.deepEqual(new Uint8Array(await out.jpeg.arrayBuffer()), jpeg);
});

test("version mismatch is rejected", () => {
  const buf = encodeFrame({ ...header, v: 99 }, new Uint8Array([1]));
  assert.throws(() => decodeFrame(buf), /Protocol mismatch/);
});
