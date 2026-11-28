import { test } from "node:test";
import assert from "node:assert/strict";
import { prizesFor, Round, scorePutt } from "../src/scoring.ts";
import { fitMatDecel } from "../src/friction.ts";
import { simulate, DEFAULT_SIM } from "../src/physics.ts";

const miss = (d: number) => ({ outcome: "missed" as const, finalDistance: d, minOddsAfterHalf: 0.5, stayedInRoute: false });
const make = (minOdds = 0.8, route = false) => ({ outcome: "holed" as const, finalDistance: 0, minOddsAfterHalf: minOdds, stayedInRoute: route });

test("miss points: 6 in away = 30, 12 in or more = 0", () => {
  assert.equal(scorePutt(miss(6), 0).total, 30);
  assert.equal(scorePutt(miss(12), 0).total, 0);
  assert.equal(scorePutt(miss(30), 0).total, 0);
});

test("holed, beat the caddie, stayed in route and streaks", () => {
  assert.equal(scorePutt(make(), 0).total, 100);
  assert.equal(scorePutt(make(0.1, true), 0).total, 135);
  const r = new Round();
  r.add(make());
  r.add(make());
  r.add(make());
  // 100 + 150 + 200
  assert.equal(r.total, 450);
  assert.ok(r.done);
});

test("staff void removes a putt and rescoring keeps the streak honest", () => {
  const r = new Round();
  r.add(make());
  r.add(miss(4));
  r.overrideLast("count_as_holed");
  assert.equal(r.total, 250);
  r.overrideLast("void");
  assert.equal(r.total, 100);
  assert.equal(r.done, false);
});

test("prize ladder", () => {
  assert.deepEqual(prizesFor(90, false).map((p) => p.id), ["ball"]);
  assert.deepEqual(prizesFor(160, true).map((p) => p.id), ["ball", "hat", "instant"]);
});

test("friction re-fit recovers the mat deceleration", () => {
  const rolls = [30, 40, 50, 60].map((v0) => {
    const r = simulate({ p: { x: 0, y: 0 }, v: { x: 0, y: -v0 } }, null, [], { ...DEFAULT_SIM, decel: 18.1 }, { sampleEvery: 1 });
    return r.path.map((p, i) => ({ t: i / 60, p }));
  });
  const fit = fitMatDecel(rolls)!;
  assert.equal(fit.used, 4);
  assert.ok(Math.abs(fit.decel - 18.1) < 0.5, `decel ${fit.decel}`);
});
