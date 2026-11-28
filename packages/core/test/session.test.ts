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

function dropFrames(frames: FrameInput[], from: number, to: number): FrameInput[] {
  return frames.map((f) => (f.t >= from && f.t < to ? { t: f.t, balls: [] } : f));
}

test("ball unseen for half a second mid-roll is picked up again and scored", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, jitter: 0.03 });
  const startT = p.frames.find((f) => f.balls[0] && f.balls[0].p.y < TEE.y - 3)!.t;
  const { results } = run(new PuttSession(hole), dropFrames(p.frames, startT + 0.6, startT + 1.1));
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "missed");
  assert.ok(Math.abs(results[0]!.finalDistance - (20 - hole.radius)) < 2.5, `distance ${results[0]!.finalDistance}`);
});

test("ball that stops near the target and then disappears is scored where it stopped, not 'lost'", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 8) }, fps: 10, jitter: 0.03, postS: 2 });
  // The detector loses it as it comes to rest beside the target.
  const restAt = p.frames.findIndex((f, i) => i > 10 && f.balls[0] && Math.abs(f.balls[0].p.y - p.rest.y) < 0.5);
  const cut = p.frames[restAt - 2]!.t;
  const frames = p.frames.map((f) => (f.t >= cut ? { t: f.t, balls: [] } : f));
  const { results } = run(new PuttSession(hole), frames);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "missed");
  assert.ok(Math.abs(results[0]!.finalDistance - (8 - hole.radius)) < 2.5, `distance ${results[0]!.finalDistance}`);
});

test("low-confidence detections can't start a putt but keep one going", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, jitter: 0.03 });
  const lowAll = p.frames.map((f) => ({ t: f.t, balls: f.balls.map((b) => ({ ...b, confidence: 0.3 })) }));
  assert.equal(run(new PuttSession(hole, { minConfidence: 0.5 }), lowAll).results.length, 0);
  // Confident while at rest and starting; then confidence dips while rolling.
  const startT = p.frames.find((f) => f.balls[0] && f.balls[0].p.y < TEE.y - 3)!.t;
  const dip = p.frames.map((f) => (f.t > startT + 0.5 ? { t: f.t, balls: f.balls.map((b) => ({ ...b, confidence: 0.3 })) } : f));
  const { results } = run(new PuttSession(hole, { minConfidence: 0.5 }), dip);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "missed");
});

const strict = { requireTowardHole: true, minRestS: 0.4, minTravel: 6 };

test("dragging a ball back toward the putting spot is not a putt", () => {
  // Ball sits near the hole, then is dragged back (away from the hole) to the tee.
  const frames: FrameInput[] = [];
  let t = 1;
  const from = { x: 24, y: 20 };
  for (let i = 0; i < 20; i++) frames.push({ t: (t += 0.1), balls: [{ p: from, confidence: 0.9 }] });
  for (let i = 1; i <= 15; i++) frames.push({ t: (t += 0.1), balls: [{ p: { x: 24, y: 20 + (TEE.y - 20) * (i / 15) }, confidence: 0.9 }] });
  for (let i = 0; i < 20; i++) frames.push({ t: (t += 0.1), balls: [{ p: TEE, confidence: 0.9 }] });
  const { events } = run(new PuttSession(hole, strict), frames);
  assert.ok(!events.some((e) => e.type === "putt_started"));
});

test("a ball that is set down and putted right away needs to settle first; then it counts", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, jitter: 0.03, preS: 1 });
  const { results } = run(new PuttSession(hole, strict), p.frames);
  assert.equal(results.length, 1);
  const tooSoon = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, jitter: 0.03, preS: 0.2 });
  assert.equal(run(new PuttSession(hole, strict), tooSoon.frames).results.length, 0);
});

test("a small nudge toward the hole is not a putt", () => {
  for (const inches of [3, 5]) {
    const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(inches) }, fps: 30, jitter: 0.02, preS: 1 });
    assert.equal(run(new PuttSession(hole, strict), p.frames).results.length, 0, `${inches} in nudge`);
  }
});

test("moving another ball nearby while the tee ball blinks out is not a putt", () => {
  const teeHole = straightHole();
  const frames: FrameInput[] = [];
  let t = 1;
  const teeBall = { x: 24, y: 84 };
  // Ball B sits just outside the tee zone (x0..x1 = 14..34), 12 in from the tee ball, and is slid toward the hole by hand.
  const b0 = { x: 36, y: 84 };
  for (let i = 0; i < 15; i++) frames.push({ t: (t += 0.1), balls: [{ p: teeBall, confidence: 0.9 }, { p: b0, confidence: 0.9 }] });
  for (let i = 1; i <= 12; i++) {
    const b = { x: 36 + i * 1.5, y: 84 - i * 2.5 };
    // The tee ball's detection drops out for two frames (hand in the way).
    const balls = i === 2 || i === 3 ? [{ p: b, confidence: 0.9 }] : [{ p: teeBall, confidence: 0.9 }, { p: b, confidence: 0.9 }];
    frames.push({ t: (t += 0.1), balls });
  }
  for (let i = 0; i < 15; i++) frames.push({ t: (t += 0.1), balls: [{ p: teeBall, confidence: 0.9 }, { p: { x: 76, y: 44 }, confidence: 0.9 }] });
  const { results } = run(new PuttSession(teeHole, { minRestS: 0.3, minTravel: 6 }), frames);
  assert.equal(results.length, 0);
});

test("the real putt still counts right after another ball was moved", () => {
  const p = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 20) }, fps: 10, jitter: 0.02, preS: 1, extraBalls: [{ x: 45, y: 70 }] });
  const { results } = run(new PuttSession(hole, { minRestS: 0.3, minTravel: 6 }), p.frames);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, "missed");
});

test("a ball pushed slowly out of the tee by hand is not a putt; a real putt is", () => {
  const rules = { minRestS: 0.3, minTravel: 6, minLaunchSpeed: 18 };
  const frames: FrameInput[] = [];
  let t = 1;
  for (let i = 0; i < 12; i++) frames.push({ t: (t += 0.1), balls: [{ p: TEE, confidence: 0.9 }] });
  // Pushed at a steady 10 in/s for 2 s toward the hole.
  for (let i = 1; i <= 20; i++) frames.push({ t: (t += 0.1), balls: [{ p: { x: TEE.x, y: TEE.y - i }, confidence: 0.9 }] });
  for (let i = 0; i < 12; i++) frames.push({ t: (t += 0.1), balls: [{ p: { x: TEE.x, y: TEE.y - 20 }, confidence: 0.9 }] });
  assert.equal(run(new PuttSession(hole, rules), frames).results.length, 0);
  const real = synthPutt({ hole, v0: { x: 0, y: -speedForDistance(D - 30) }, fps: 10, jitter: 0.02, preS: 1 });
  assert.equal(run(new PuttSession(hole, rules), real.frames).results.length, 1);
});
