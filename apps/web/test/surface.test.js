import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSurfaceMap, rollSamples, stimpFeet } from "../lab/game/surface.js";

/** Seeded noise so the tests are repeatable. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/**
 * A roll on a surface whose deceleration depends on position, sampled at `fps` with tracking noise.
 * decelAt(p) in in/s², side = constant sideways push (in/s²) along +y.
 */
function roll({ start = { x: -80, y: 0 }, v0 = 70, decelAt, side = 0, fps = 30, noise = 0.12, seed = 1 }) {
  const r = rng(seed);
  const dt = 1 / 240;
  let p = { ...start };
  let v = { x: v0, y: 0 };
  const path = [];
  let next = 0;
  for (let t = 0; t < 10; t += dt) {
    const sp = Math.hypot(v.x, v.y);
    if (sp < 0.5) break;
    if (t >= next - 1e-9) {
      path.push({ t, p: { x: p.x + noise * gauss(r), y: p.y + noise * gauss(r) } });
      next += 1 / fps;
    }
    const a = decelAt(p);
    v = { x: v.x - (a * v.x) / sp * dt, y: v.y - (a * v.y) / sp * dt + side * dt };
    p = { x: p.x + v.x * dt, y: p.y + v.y * dt };
  }
  return path;
}

test("stimp from deceleration", () => {
  assert.ok(Math.abs(stimpFeet(18.1) - 11.93) < 0.05);
});

test("recovers a uniform surface's deceleration", () => {
  const path = roll({ decelAt: () => 18.1 });
  const s = rollSamples(path, null);
  assert.ok(s.length > 20);
  const med = s.map((q) => q.decel).sort((a, b) => a - b)[Math.floor(s.length / 2)];
  assert.ok(Math.abs(med - 18.1) < 3, `median decel ${med}`);
});

test("maps a fast half and a slow half of the mat", () => {
  // Left of x=0 rolls fast (12 in/s²), right of it slow (30 in/s²). Several putts on a few lines.
  const decelAt = (p) => (p.x < 0 ? 12 : 30);
  const putts = [];
  for (let k = 0; k < 6; k++) putts.push({ outcome: "missed", path: roll({ decelAt, start: { x: -70, y: (k % 3) * 3 - 3 }, v0: 62 + k * 2, seed: k + 1 }) });
  const map = buildSurfaceMap(putts, null);
  assert.equal(map.putts, 6);
  const avg = (cells) => cells.reduce((a, c) => a + c.decel * c.weight, 0) / cells.reduce((a, c) => a + c.weight, 0);
  const left = avg(map.cells.filter((c) => c.x1 < -12));
  const right = avg(map.cells.filter((c) => c.x0 > 12));
  assert.ok(left < 18 && left > 7, `fast side ${left}`);
  assert.ok(right > 22 && right < 40, `slow side ${right}`);
});

test("sideways drift points the way the ball was pushed", () => {
  const putts = [1, 2, 3].map((seed) => ({ path: roll({ decelAt: () => 18, side: 6, seed }) }));
  const map = buildSurfaceMap(putts, null);
  const strong = map.cells.filter((c) => c.weight > 3);
  const dy = strong.reduce((a, c) => a + c.drift.y, 0) / strong.length;
  assert.ok(dy > 2, `drift y ${dy}`);
});

test("ignores points around the hole and lost balls", () => {
  const hole = { center: { x: 0, y: 0 }, radius: 2.1 };
  const path = roll({ decelAt: () => 18 });
  const s = rollSamples(path, hole);
  assert.ok(s.every((q) => Math.hypot(q.p.x, q.p.y) > hole.radius + 5));
  assert.equal(buildSurfaceMap([{ outcome: "lost", path }], hole).putts, 0);
});

test("10 fps webcam tracks still give a usable estimate", () => {
  const putts = [1, 2, 3, 4].map((seed) => ({ path: roll({ decelAt: () => 18.1, fps: 10, noise: 0.2, seed }) }));
  const map = buildSurfaceMap(putts, null);
  assert.ok(map.putts >= 3);
  assert.ok(Math.abs(map.medianDecel - 18.1) < 5, `median ${map.medianDecel}`);
});
