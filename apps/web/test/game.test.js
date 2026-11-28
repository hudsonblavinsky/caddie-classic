import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGameSetup, groundPoint } from "../lab/game/setup.js";
import { GameRunner } from "../lab/game/runner.js";
import { computeRound } from "../lab/game/round.js";
import { feetInches, feetPerSecond } from "../lab/game/units.js";
import { DEFAULT_SIM, matToPx, simulate } from "../lab/core/index.js";

// A low side-on camera: the mat (4 ft × 8 ft) appears as a trapezoid.
const clicks = {
  frameWidth: 1920,
  frameHeight: 1080,
  corners: [
    { x: 700, y: 560 },
    { x: 1220, y: 560 },
    { x: 1700, y: 1000 },
    { x: 220, y: 1000 },
  ],
  widthFt: 4,
  lengthFt: 8,
  holeType: "cup",
};

function withClicks(cal) {
  // Place hole 10 in from the far edge, tee 10 in from the near edge, both centred.
  const holeIn = { x: 24, y: 10 };
  const teeIn = { x: 24, y: 86 };
  return {
    ...clicks,
    holeCenter: matToPx(cal, holeIn),
    holeEdge: matToPx(cal, { x: 24 + 2.125, y: 10 }),
    tee: matToPx(cal, teeIn),
  };
}

function setup() {
  const pre = buildGameSetup({ ...clicks, holeCenter: { x: 960, y: 600 }, holeEdge: { x: 970, y: 600 }, tee: { x: 960, y: 950 } });
  return buildGameSetup(withClicks(pre.calibration));
}

/** Detections (pixels) for a putt simulated on the floor, sampled at `fps`. */
function putt(s, v0, t0, fps = 10) {
  const hole = s.hole;
  const start = { x: 24, y: 86 };
  const sim = simulate(
    { p: start, v: { x: 0, y: -v0 } },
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
    const h = 30;
    return { x: g.x, y: g.y - 0.4 * h, width: h, height: h, confidence: 0.9 };
  };
  for (let i = 0; i < 6; i++) frames.push({ t: (t += 1 / fps), dets: [det(start)] });
  for (let i = step; i < sim.path.length; i += step) frames.push({ t: (t += 1 / fps), dets: [det(sim.path[i])] });
  const rest = sim.holed ? null : sim.rest;
  for (let i = 0; i < 25; i++) frames.push({ t: (t += 1 / fps), dets: rest ? [det(rest)] : [] });
  return { frames, holed: sim.holed, rest: sim.rest, end: t };
}

test("setup measures the hole radius and tee distance through perspective", () => {
  const s = setup();
  assert.ok(Math.abs(s.hole.radius - 2.125) < 0.05, `radius ${s.hole.radius}`);
  assert.ok(Math.abs(s.distanceIn - 76) < 0.5, `distance ${s.distanceIn}`);
  const g = groundPoint({ x: 10, y: 100, width: 20, height: 20 });
  assert.deepEqual(g, { x: 10, y: 108 });
});

test("runner scores a short putt in feet and a made putt as holed, at 10 fps", () => {
  const s = setup();
  const runner = new GameRunner(s);
  const miss = putt(s, Math.sqrt(2 * 18.1 * (76 - 24)), 1);
  for (const f of miss.frames) runner.push(f.t, f.dets);
  assert.equal(runner.results.length, 1);
  const r = runner.results[0];
  assert.equal(r.outcome, "missed");
  // Rest ~24 in short of the centre → ~22 in from the edge.
  assert.ok(Math.abs(r.finalDistance - (24 - 2.125)) < 3, `distance ${r.finalDistance}`);
  assert.ok(r.startSpeed > 30 && r.startSpeed < 55, `speed ${r.startSpeed} in/s`);

  const make = putt(s, Math.sqrt(2 * 18.1 * (76 + 10)), miss.end + 1);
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
