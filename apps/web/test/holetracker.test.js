import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= { createElement: () => ({ getContext: () => ({}) }) };
const { matchTemplate, prepTemplate } = await import("../lab/ui/holetracker.js");

/** A textured floor with an "orange can" blob at (cx, cy). */
function scene(w, h, cx, cy, light = 1) {
  const img = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const floor = 60 + 20 * Math.sin(x * 0.37) * Math.cos(y * 0.23);
      const d = Math.hypot((x - cx) / 9, (y - cy) / 14);
      img[y * w + x] = light * (d < 1 ? 200 - 40 * d : floor);
    }
  return img;
}

function cut(img, w, x0, y0, tw, th) {
  const t = new Float32Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) t[y * tw + x] = img[(y0 + y) * w + x0 + x];
  return t;
}

test("finds the hole again after the camera pans, even with different lighting", () => {
  const w = 200;
  const h = 120;
  const tpl = prepTemplate(cut(scene(w, h, 60, 50), w, 40, 25, 40, 50));
  // Camera moved: the can is now 23 px right and 9 px down, and the room is 20% darker.
  const moved = scene(w, h, 83, 59, 0.8);
  const m = matchTemplate(moved, w, h, tpl, 40, 50, 40, 25, 30);
  assert.ok(m.score > 0.9, `score ${m.score}`);
  assert.deepEqual([m.x, m.y], [63, 34]);
});

test("a picture without the hole gives a low score", () => {
  const w = 200;
  const h = 120;
  const tpl = prepTemplate(cut(scene(w, h, 60, 50), w, 40, 25, 40, 50));
  const empty = scene(w, h, -100, -100);
  const m = matchTemplate(empty, w, h, tpl, 40, 50, 40, 25, 30);
  assert.ok(m.score < 0.55, `score ${m.score}`);
});
