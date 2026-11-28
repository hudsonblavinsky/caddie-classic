import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGameSetup, groundPoint, medianBallWidth } from "../lab/game/setup.js";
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




test("tee box maps into the flat plane", () => {
  const s = buildGameSetup({ frameWidth: 1920, frameHeight: 1080, holeBox: { x0: 1400, y0: 585, x1: 1485, y1: 615 }, teeBox: { x0: 200, y0: 700, x1: 400, y1: 800 }, ballWidthPx: 34 });
  assert.ok(s.hole.teeZone.x1 < 0 && s.hole.teeZone.y0 > 0, JSON.stringify(s.hole.teeZone));
});

test("a sharp turn near the target counts as a bounce off it; a gentle curve doesn't", async () => {
  const { touchedTarget } = await import("../lab/game/setup.js");
  const hole = { center: { x: 0, y: 0 }, radius: 2 };
  // Comes in along x, deflects sideways (~90°) 7 in from the centre: a glancing hit seen late.
  const glance = [{ t: 0, p: { x: -30, y: 0 } }, { t: 0.1, p: { x: -20, y: 0 } }, { t: 0.2, p: { x: -8, y: 0 } }, { t: 0.3, p: { x: -8, y: 6 } }, { t: 0.4, p: { x: -8, y: 9 } }];
  assert.equal(touchedTarget(glance, hole), true);
  // Gentle break far from the target.
  const curve = [{ t: 0, p: { x: -40, y: 20 } }, { t: 0.1, p: { x: -30, y: 21 } }, { t: 0.2, p: { x: -20, y: 23 } }, { t: 0.3, p: { x: -12, y: 26 } }];
  assert.equal(touchedTarget(curve, hole), false);
  // Jitter while resting near (but not at) the target is not a bounce.
  const rest = [{ t: 0, p: { x: -14, y: 0 } }, { t: 0.1, p: { x: -14.2, y: 0.2 } }, { t: 0.2, p: { x: -13.9, y: -0.1 } }, { t: 0.3, p: { x: -14.1, y: 0.1 } }];
  assert.equal(touchedTarget(rest, hole), false);
});

test("ball ruler uses confident detections only", () => {
  assert.equal(medianBallWidth([{ width: 30, confidence: 0.9 }, { width: 34, confidence: 0.9 }, { width: 90, confidence: 0.2 }]), 34);
});
