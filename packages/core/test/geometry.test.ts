import { test } from "node:test";
import assert from "node:assert/strict";
import { calibrateFromCorners, calibrateFromTeeHole, matToPx, pxPerInchAt, pxToMat } from "../src/geometry.ts";

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("corner homography maps corners exactly and round-trips", () => {
  // A trapezoid as seen by a slightly tilted camera.
  const corners = [
    { x: 400, y: 100 },
    { x: 1500, y: 120 },
    { x: 1700, y: 1000 },
    { x: 250, y: 980 },
  ];
  const cal = calibrateFromCorners(corners, 48, 96, 1920, 1080);
  const m = pxToMat(cal, corners[2]!);
  close(m.x, 48);
  close(m.y, 96);
  const mid = { x: 24, y: 48 };
  const back = pxToMat(cal, matToPx(cal, mid));
  close(back.x, 24);
  close(back.y, 48);
});

test("tee + hole similarity uses the measured distance", () => {
  // 77 in at ~7.67 px/in, as in the IMG_4449 1080p export.
  const tee = { x: 960, y: 1000 };
  const hole = { x: 960, y: 1000 - 77 * 7.67 };
  const cal = calibrateFromTeeHole(tee, hole, 77, 1080, 1920);
  const h = pxToMat(cal, hole);
  close(Math.hypot(h.x, h.y), 77, 1e-9);
  close(pxPerInchAt(cal, { x: 0, y: -30 }), 7.67, 1e-9);
});
