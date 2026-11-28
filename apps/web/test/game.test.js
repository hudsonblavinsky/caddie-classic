import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGameSetup, groundPoint, medianBallWidth, pickHole } from "../lab/game/setup.js";
import { GameRunner } from "../lab/game/runner.js";
import { computeRound } from "../lab/game/round.js";
import { feetInches, feetPerSecond } from "../lab/game/units.js";
import { DEFAULT_SIM, matToPx, simulate } from "../lab/core/index.js";

// Low side-on camera: a 4.25 in cup appears 85 px wide and 30 px tall; balls are ~34 px wide.
function setup(ballWidthPx = 34) {
  return buildGameSetup({
    frameWidth: 1920,
    frameHeight: 1080,
    holeBox: { x0: 1400, y0: 585, x1: 1485, y1: 615 },
    ballWidthPx,
    holeType: "cup",
  });
}

/** Detections (pixels) for a putt simulated on the floor plane, toward the hole, sampled at `fps`. */
function putt(s, v0, t0, fps = 10, start = { x: -76, y: 0 }) {
  const hole = s.hole;
  const sim = simulate(
    { p: start, v: { x: v0, y: 0 } },
    { center: hole.center, radius: hole.radius, captureSpeed: hole.captureSpeed },
    [],
    { ...DEFAULT_SIM, dt: 1 / 60 },
    { sampleEvery: 1 },
  );
  const step = Math.round(60 / fps);
  const frames = [];
  let t = t0;
  const det = (pIn) => {
    const g = matToPx(s.calibration, pIn);
    const h = 34;
    return { x: g.x, y: g.y - 0.4 * h, width: h, height: h, confidence: 0.9 };
  };
  for (let i = 0; i < 12; i++) frames.push({ t: (t += 1 / fps), dets: [det(start)] });
  for (let i = step; i < sim.path.length; i += step) frames.push({ t: (t += 1 / fps), dets: [det(sim.path[i])] });
  const rest = sim.holed ? null : sim.rest;
  for (let i = 0; i < 25; i++) frames.push({ t: (t += 1 / fps), dets: rest ? [det(rest)] : [] });
  return { frames, holed: sim.holed, rest: sim.rest, end: t };
}

test("setup uses the ball as the ruler and the hole outline for perspective", () => {
  const s = setup();
  assert.equal(s.scaleFrom, "ball");
  // 85 px hole / 34 px ball × 1.68 in ≈ 4.2 in wide
  assert.ok(Math.abs(s.hole.radius * 2 - (85 / 34) * 1.68) < 1e-9, `hole ${s.hole.radius * 2}`);
  const noBall = buildGameSetup({ frameWidth: 1920, frameHeight: 1080, holeBox: { x0: 0, y0: 0, x1: 85, y1: 30 }, ballWidthPx: null });
  assert.equal(noBall.scaleFrom, "hole");
  assert.ok(Math.abs(noBall.hole.radius * 2 - 4.25) < 1e-9);
  assert.throws(() => buildGameSetup({ frameWidth: 10, frameHeight: 10, holeBox: { x0: 0, y0: 0, x1: 1, y1: 1 } }), /too small/);
  assert.deepEqual(groundPoint({ x: 10, y: 100, width: 20, height: 20 }), { x: 10, y: 108 });
});

test("pickHole takes the detection under the click and ignores giant regions", () => {
  const preds = [
    { x: 960, y: 700, width: 1800, height: 700, confidence: 0.9 }, // the mat
    { x: 1442, y: 600, width: 85, height: 30, confidence: 0.6 },
    { x: 300, y: 600, width: 60, height: 25, confidence: 0.8 },
  ];
  assert.deepEqual(pickHole(preds, { x: 1440, y: 598 }, 1920, 1080), { x0: 1399.5, y0: 585, x1: 1484.5, y1: 615 });
  assert.equal(pickHole(preds, { x: 960, y: 100 }, 1920, 1080), null);
  assert.equal(medianBallWidth([{ width: 30, confidence: 0.9 }, { width: 34, confidence: 0.9 }, { width: 90, confidence: 0.2 }]), 34);
});

test("runner scores a short putt in feet and a made putt as holed, at 10 fps", () => {
  const s = setup();
  const runner = new GameRunner(s);
  const miss = putt(s, Math.sqrt(2 * 18.1 * (76 - 24)), 1);
  for (const f of miss.frames) runner.push(f.t, f.dets);
  assert.equal(runner.results.length, 1);
  const r = runner.results[0];
  assert.equal(r.outcome, "missed");
  const edge = 24 - s.hole.radius;
  assert.ok(Math.abs(r.finalDistance - edge) < 3, `distance ${r.finalDistance} vs ${edge}`);
  assert.ok(r.startSpeed > 30 && r.startSpeed < 55, `speed ${r.startSpeed} in/s`);

  const make = putt(s, Math.sqrt(2 * 18.1 * (76 + 10)), miss.end + 1, 10, { x: -76, y: 0.5 });
  for (const f of make.frames) runner.push(f.t, f.dets);
  assert.equal(runner.results.length, 2);
  assert.equal(runner.results[1].outcome, "holed");
});

test("replayTo rewinds and reproduces the same putts", () => {
  const s = setup();
  const p = putt(s, Math.sqrt(2 * 18.1 * 40), 1);
  const runner = new GameRunner(s);
  runner.replayTo(p.frames, 100);
  assert.equal(runner.results.length, 1);
  runner.replayTo(p.frames, 1.2);
  assert.equal(runner.results.length, 0);
  runner.replayTo(p.frames, 100);
  assert.equal(runner.results.length, 1);
});

const R = (id, d, outcome = "missed") => ({ id, outcome, finalDistance: d, startSpeed: 50, maxSpeed: 50, closestApproach: d, endT: id });

test("round alternates players, totals distance and picks the lowest", () => {
  const results = [R(1, 10), R(2, 5), R(3, 0, "holed"), R(4, 12), R(5, 30), R(6, 2)];
  const round = computeRound(results);
  assert.equal(round.done, true);
  assert.deepEqual(round.cards.map((c) => c.total), [40, 19]);
  assert.deepEqual(round.winner, { kind: "win", playerIdx: 1 });
  assert.equal(round.cards[0].putts[1].holed, true);
});

test("lost putts don't use a turn; staff can void or count as holed", () => {
  const results = [R(1, 10), R(2, 0, "lost"), R(3, 8)];
  let round = computeRound(results);
  assert.equal(round.turn, 2);
  assert.deepEqual(round.next, { playerIdx: 0, puttNo: 2 });
  round = computeRound(results, { 3: "void" });
  assert.equal(round.turn, 1);
  assert.deepEqual(round.next, { playerIdx: 1, puttNo: 1 });
  round = computeRound(results, { 1: "holed" });
  assert.equal(round.cards[0].total, 0);
  assert.equal(round.lastCountedId, 3);
});

test("formats feet and speed", () => {
  assert.equal(feetInches(27.4), "2 ft 3 in");
  assert.equal(feetInches(7), "7 in");
  assert.equal(feetInches(24), "2 ft");
  assert.equal(feetPerSecond(60), "5.0 ft/s");
});

test("in hit-the-target mode, touching the target counts as made even if it bounces away", () => {
  const bounced = { id: 1, outcome: "missed", finalDistance: 30, startSpeed: 50, maxSpeed: 50, closestApproach: 0.4, endT: 1 };
  const near = { id: 2, outcome: "missed", finalDistance: 3, startSpeed: 50, maxSpeed: 50, closestApproach: 2.5, endT: 2 };
  const off = computeRound([bounced, near]);
  assert.equal(off.cards[0].putts[0].holed, false);
  const on = computeRound([bounced, near], {}, { touchCounts: true });
  assert.equal(on.cards[0].putts[0].holed, true);
  assert.equal(on.cards[0].total, 0);
  assert.equal(on.cards[1].putts[0].holed, false);
  assert.equal(on.cards[1].total, 3);
});

test("an upright can becomes a footprint at its base", async () => {
  const { footprintOf } = await import("../lab/game/setup.js");
  const fp = footprintOf({ x0: 100, y0: 100, x1: 160, y1: 220 });
  assert.equal(fp.y1 > 219 && fp.y1 < 224, true);
  assert.equal(fp.y0, 220 - 18);
  const flat = { x0: 0, y0: 0, x1: 100, y1: 30 };
  assert.deepEqual(footprintOf(flat), flat);
});

test("stroke analysis: 2:1 tempo from the hands", async () => {
  const { analyzeStroke } = await import("../lab/game/stroke.js");
  const kp = (t, headX, wristX) => ({
    t,
    keypoints: [
      { name: "nose", x: headX, y: 100, confidence: 0.9 },
      { name: "left_shoulder", x: 300, y: 200, confidence: 0.9 },
      { name: "left_hip", x: 300, y: 400, confidence: 0.9 }, // torso 200 px = 20 in → 0.1 in/px
      { name: "left_wrist", x: wristX, y: 450, confidence: 0.9 },
      { name: "right_wrist", x: wristX, y: 450, confidence: 0.9 },
    ],
  });
  // Address until 0.4 s, back to the top at 1.0 s (0.6 s), through to impact at 1.3 s (0.3 s) → 2:1
  const wrist = (t) => (t <= 0.4 ? 500 : t <= 1.0 ? 500 - ((t - 0.4) / 0.6) * 80 : 420 + ((t - 1.0) / 0.3) * 80);
  const still = [];
  for (let t = 0; t <= 1.3001; t += 0.1) still.push(kp(t, 200, wrist(t)));
  const a = analyzeStroke(still, 1.3);
  assert.ok(Math.abs(a.tempo - 2) < 0.6, `tempo ${a.tempo}`);
  assert.ok(a.tips.some((t) => t.includes("tempo")));
  assert.ok(analyzeStroke([], 1).tips[0].includes("not in view"));
});

test("hand crops are centred on visible wrists and sized from the torso", async () => {
  globalThis.document ??= { createElement: () => ({ getContext: () => ({}) }) };
  const { handBoxes } = await import("../lab/features/gesture.js");
  const kps = [
    { name: "left_shoulder", x: 400, y: 200, confidence: 0.9 },
    { name: "left_hip", x: 400, y: 400, confidence: 0.9 },
    { name: "right_wrist", x: 600, y: 300, confidence: 0.8 },
    { name: "left_wrist", x: 10, y: 10, confidence: 0.1 },
  ];
  const boxes = handBoxes(kps, 1280, 720);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].size, 180);
  assert.equal(boxes[0].x, 510);
});

test("touchedTarget catches a hit between frames and a bounce-back", async () => {
  const { touchedTarget } = await import("../lab/game/setup.js");
  const hole = { center: { x: 0, y: 0 }, radius: 1.5 };
  // Frames 6 in apart straddle the target: neither frame is close, the segment passes through it.
  const through = [{ t: 0, p: { x: -9, y: 0.5 } }, { t: 0.1, p: { x: -3, y: 0.5 } }, { t: 0.2, p: { x: 3, y: 0.5 } }];
  assert.equal(touchedTarget(through, hole), true);
  // Bounce: comes in to 4.5 in, then heads back out.
  const bounce = [{ t: 0, p: { x: -20, y: 0 } }, { t: 0.1, p: { x: -12, y: 0 } }, { t: 0.2, p: { x: -5, y: 0 } }, { t: 0.3, p: { x: -9, y: 0 } }];
  assert.equal(touchedTarget(bounce, hole), true);
  // Clean miss well wide.
  const miss = [{ t: 0, p: { x: -20, y: 10 } }, { t: 0.1, p: { x: -5, y: 10 } }, { t: 0.2, p: { x: 5, y: 10 } }];
  assert.equal(touchedTarget(miss, hole), false);
});

test("tee box maps into the flat plane", () => {
  const s = buildGameSetup({ frameWidth: 1920, frameHeight: 1080, holeBox: { x0: 1400, y0: 585, x1: 1485, y1: 615 }, teeBox: { x0: 200, y0: 700, x1: 400, y1: 800 }, ballWidthPx: 34 });
  assert.ok(s.hole.teeZone.x1 < 0 && s.hole.teeZone.y0 > 0, JSON.stringify(s.hole.teeZone));
});
