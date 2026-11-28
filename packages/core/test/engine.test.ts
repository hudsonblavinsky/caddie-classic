import { test } from "node:test";
import assert from "node:assert/strict";
import { GameEngine, type EnrichedResult } from "../src/engine.ts";
import { planRoute } from "../src/route.ts";
import { DEFAULT_SIM } from "../src/physics.ts";
import { speedForDistance, straightHole, synthPutt } from "./helpers.ts";

const hole = straightHole();

function play(engine: GameEngine, frames: ReturnType<typeof synthPutt>["frames"]) {
  let finished: EnrichedResult | null = null;
  const odds: number[] = [];
  for (const f of frames) {
    const out = engine.update(f);
    if (out.live.odds !== null) odds.push(out.live.odds);
    if (out.finished) finished = out.finished;
  }
  return { finished: finished!, odds };
}

test("straight route aims at the hole and drops", () => {
  const r = planRoute({ x: 24, y: 84 }, { center: hole.center, radius: hole.radius, captureSpeed: 52 }, [], DEFAULT_SIM);
  assert.equal(r.holed, true);
  assert.ok(Math.abs(r.aimRad - -Math.PI / 2) < 0.02);
});

test("bank route off a rail finds a holed putt around a blocker", () => {
  const bank = straightHole({
    center: { x: 10, y: 6 },
    teeZone: { x0: 30, y0: 78, x1: 42, y1: 90 },
    bumpers: [{ a: { x: 46, y: 0 }, b: { x: 46, y: 96 } }],
    blockers: [{ x0: 2, y0: 36, x1: 23, y1: 42 }],
  });
  const engine = new GameEngine(bank, { rolls: 50 });
  assert.equal(engine.route.holed, true);
  assert.ok(engine.route.path.some((p) => p.x > 40), "route uses the rail");
});

test("odds climb on a good putt and collapse on a weak one", () => {
  const good = play(new GameEngine(hole, { rolls: 120 }), synthPutt({ hole, v0: { x: 0, y: -speedForDistance(77 + 14) } }).frames);
  assert.equal(good.finished.outcome, "holed");
  assert.ok(good.odds[good.odds.length - 1]! > 0.6, `final odds ${good.odds.at(-1)}`);
  assert.ok(good.finished.stayedInRoute);

  const weak = play(new GameEngine(hole, { rolls: 120 }), synthPutt({ hole, v0: { x: 0, y: -speedForDistance(77 - 25) } }).frames);
  assert.equal(weak.finished.outcome, "missed");
  assert.ok(weak.odds[weak.odds.length - 1]! < 0.1);
  assert.ok((weak.finished.calledEarlyS ?? 0) > 0.5, "caddie called the miss early");
});

test("cheap mode (rolls: 0) still scores putts without odds", () => {
  const engine = new GameEngine(hole, { rolls: 0 });
  const { finished, odds } = play(engine, synthPutt({ hole, v0: { x: 0, y: -speedForDistance(77 - 25) } }).frames);
  assert.equal(finished.outcome, "missed");
  assert.equal(odds.length, 0);
  assert.equal(finished.stayedInRoute, true);
});
