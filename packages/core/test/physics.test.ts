import { test } from "node:test";
import assert from "node:assert/strict";
import { captureOk, DEFAULT_SIM, simulate } from "../src/physics.ts";
import { fitVelocity } from "../src/kinematics.ts";

const hole = { center: { x: 0, y: -77 }, radius: 2.125, captureSpeed: 52 };

test("flat roll stops at v²/2a", () => {
  const v0 = 40;
  const r = simulate({ p: { x: 0, y: 0 }, v: { x: 0, y: -v0 } }, null, [], DEFAULT_SIM);
  const expected = (v0 * v0) / (2 * DEFAULT_SIM.decel);
  assert.ok(Math.abs(-r.rest.y - expected) < 1, `rest ${-r.rest.y} vs ${expected}`);
});

test("capture rule: slow and central drops, fast or glancing lips out", () => {
  assert.equal(captureOk(30, 0, hole), true);
  assert.equal(captureOk(60, 0, hole), false);
  assert.equal(captureOk(30, 2.0, hole), false);
  assert.equal(captureOk(10, 2.0, hole), true);
});

test("perfect-pace straight putt is holed, a firm one rolls by", () => {
  const good = Math.sqrt(2 * 18.1 * (77 + 14));
  assert.equal(simulate({ p: { x: 0, y: 0 }, v: { x: 0, y: -good } }, hole, []).holed, true);
  const firm = Math.sqrt(2 * 18.1 * (77 + 120));
  assert.equal(simulate({ p: { x: 0, y: 0 }, v: { x: 0, y: -firm } }, hole, []).holed, false);
});

test("rail bounce reflects the normal component with restitution", () => {
  const rail = { a: { x: 10, y: -100 }, b: { x: 10, y: 100 } };
  const r = simulate({ p: { x: 0, y: 0 }, v: { x: 60, y: -10 } }, null, [rail], DEFAULT_SIM, { sampleEvery: 1 });
  assert.equal(r.bounces, 1);
  assert.ok(r.rest.x < 10, "ball came back off the rail");
});

test("velocity fit recovers a constant velocity", () => {
  const samples = Array.from({ length: 10 }, (_, i) => ({ t: i / 60, p: { x: 3 + 30 * (i / 60), y: -48 * (i / 60) } }));
  const k = fitVelocity(samples)!;
  assert.ok(Math.abs(k.v.x - 30) < 1e-6);
  assert.ok(Math.abs(k.v.y + 48) < 1e-6);
});
