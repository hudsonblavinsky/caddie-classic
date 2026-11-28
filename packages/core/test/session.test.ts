import { test } from "node:test";
import assert from "node:assert/strict";
import { PuttSession, type PuttResult, type SessionEvent } from "../src/session.ts";
import { speedForDistance, straightHole, synthPutt, TEE } from "./helpers.ts";
import type { FrameInput } from "../src/session.ts";

function run(session: PuttSession, frames: FrameInput[]) {
  const events: SessionEvent[] = [];
  let last;
  for (const f of frames) {
    const out = session.update(f);
    events.push(...out.events);
    last = out.snapshot;
  }
  const results = events.filter((e) => e.type === "putt_finished").map((e) => (e as { result: PuttResult }).result);
  return { events, results, last: last! };
}

const hole = straightHole();
const D = 77; // tee centre to hole centre

test("a well-paced putt is holed", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D + 14) } });
  assert.equal(p.holedInSim, true);
  const { results } = run(new PuttSession(hole), p.frames);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "holed");
  assert.equal(results[0]!.finalDistance, 0);
});

test("a short putt is missed with the right distance and depth", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 12) } });
  const { results } = run(new PuttSession(hole), p.frames);
  assert.equal(results.length, 1);
  const r = results[0]!;
  assert.equal(r.outcome, "missed");
  assert.equal(r.depth, "short");
  // Rest ~12 in short of centre → ~9.9 in from the edge.
  assert.ok(Math.abs(r.finalDistance - (12 - hole.radius)) < 1.5, `distance ${r.finalDistance}`);
});

test("a pulled putt reports the side", () => {
  // Heading slightly toward +x: player at the tee faces -y, so +x is their right.
  const s = speedForDistance(D);
  const p = synthPutt({ hole, v0: { x: s * 0.12, y: -s } });
  const { results } = run(new PuttSession(hole), p.frames);
  assert.equal(results[0]!.side, "right");
});

test("a spare ball in the tee zone stays ready and never becomes the active ball", () => {
  const spare = { x: 16, y: 86 };
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, extraBalls: [spare] });
  const s = new PuttSession(hole);
  const { results, last } = run(s, p.frames);
  assert.equal(results.length, 1);
  assert.ok(Math.abs(results[0]!.start.x - TEE.x) < 1);
  const ready = last.balls.filter((b) => b.role === "ready");
  assert.equal(ready.length, 1);
  assert.ok(Math.abs(ready[0]!.p.x - spare.x) < 1);
});

test("the retired ball fades and is ignored afterwards", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, postS: 3 });
  const s = new PuttSession(hole);
  const { results, last } = run(s, p.frames);
  assert.equal(results.length, 1);
  assert.equal(s.snapshot(last.t).phase, "waiting");
  // After the 2 s fade there are no visible balls at the resting spot.
  assert.equal(last.balls.length, 0);
});

test("putter head waggle (back and forth) is not a putt", () => {
  const frames: FrameInput[] = [];
  let t = 1;
  for (let i = 0; i < 30; i++) frames.push({ t: (t += 1 / 60), balls: [{ p: TEE, confidence: 0.9 }] });
  // Quick move forward then straight back.
  for (let i = 0; i < 6; i++) frames.push({ t: (t += 1 / 60), balls: [{ p: { x: TEE.x, y: TEE.y - i * 0.6 }, confidence: 0.9 }] });
  for (let i = 6; i >= 0; i--) frames.push({ t: (t += 1 / 60), balls: [{ p: { x: TEE.x, y: TEE.y - i * 0.6 }, confidence: 0.9 }] });
  for (let i = 0; i < 30; i++) frames.push({ t: (t += 1 / 60), balls: [{ p: TEE, confidence: 0.9 }] });
  const s = new PuttSession(hole);
  const { events } = run(s, frames);
  assert.ok(events.some((e) => e.type === "putt_cancelled"));
  assert.ok(!events.some((e) => e.type === "putt_finished"));
  assert.equal(s.snapshot(t).strokes, 0);
});

test("ball vanishing at a ramp while heading in counts as holed", () => {
  const ramp = straightHole({ type: "ramp", captureSpeed: 200, radius: 3 });
  // Hard putt: the ramp catches it; synth with huge capture makes it disappear on arrival.
  const p = synthPutt({ hole: ramp, v0: { x: 0, y: -speedForDistance(D + 60) } });
  assert.equal(p.holedInSim, true);
  const { results } = run(new PuttSession(ramp), p.frames);
  assert.equal(results[0]!.outcome, "holed");
});

test("two putts in a row from fresh tee balls are both scored", () => {
  const a = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, postS: 2.5, t0: 10 });
  const lastT = a.frames[a.frames.length - 1]!.t;
  const b = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 10) }, t0: lastT + 0.02, extraBalls: [a.rest] });
  const s = new PuttSession(hole);
  const { results, last } = run(s, [...a.frames, ...b.frames]);
  assert.equal(results.length, 2);
  assert.equal(last.strokes, 2);
});

test("a firm putt at a low frame rate (10 fps) is still picked up and holed", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D + 14) }, fps: 10, jitter: 0.05 });
  const { results } = run(new PuttSession(hole), p.frames);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "holed");
});

test("after a pause, a new ball elsewhere is not mistaken for the retired one moving", () => {
  const a = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, postS: 2.5, t0: 1 });
  const lastT = a.frames[a.frames.length - 1]!.t;
  // 1 s with nothing in view, then a fresh ball at the tee (the old one was picked up).
  const b = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D + 14) }, fps: 10, t0: lastT + 1 });
  const { results } = run(new PuttSession(hole), [...a.frames, ...b.frames]);
  assert.equal(results.length, 2);
  assert.equal(results[1]!.outcome, "holed");
});
