import { DEFAULT_CAPTURE_SPEED, type HoleConfig } from "../src/course.ts";
import { DEFAULT_SIM, simulate } from "../src/physics.ts";
import { mulberry32, gaussian } from "../src/random.ts";
import type { FrameInput } from "../src/session.ts";
import type { Vec2 } from "../src/vec.ts";

/** Straight 77 in hole like Hudson's IMG_4449 setup: tee near the camera, cup far up the mat. */
export function straightHole(overrides: Partial<HoleConfig> = {}): HoleConfig {
  return {
    id: "h1",
    name: "Hole 1 Straight",
    center: { x: 24, y: 6 },
    radius: 2.125,
    type: "cup",
    captureSpeed: DEFAULT_CAPTURE_SPEED.cup,
    teeZone: { x0: 14, y0: 78, x1: 34, y1: 90 },
    bumpers: [],
    blockers: [],
    decel: 18.1,
    slope: { x: 0, y: 0 },
    par: 2,
    ...overrides,
  };
}

export const TEE: Vec2 = { x: 24, y: 83 };

export interface SyntheticPutt {
  frames: FrameInput[];
  holedInSim: boolean;
  rest: Vec2;
}

/**
 * Frames at `fps` for: a rest period at the tee, the roll, and a rest period after.
 * Extra balls are included in every frame. A holed ball disappears.
 */
export function synthPutt(opts: {
  hole: HoleConfig;
  start?: Vec2;
  v0: Vec2;
  fps?: number;
  t0?: number;
  preS?: number;
  postS?: number;
  jitter?: number;
  extraBalls?: Vec2[];
  seed?: number;
}): SyntheticPutt {
  const fps = opts.fps ?? 60;
  const start = opts.start ?? TEE;
  const t0 = opts.t0 ?? 10;
  const pre = opts.preS ?? 0.5;
  const post = opts.postS ?? 1;
  const rng = mulberry32(opts.seed ?? 7);
  const j = opts.jitter ?? 0.08;
  const noisy = (p: Vec2): Vec2 => ({ x: p.x + j * gaussian(rng), y: p.y + j * gaussian(rng) });
  const extras = opts.extraBalls ?? [];
  const hole = opts.hole;
  const sim = simulate(
    { p: start, v: opts.v0 },
    { center: hole.center, radius: hole.radius, captureSpeed: hole.captureSpeed },
    [],
    { ...DEFAULT_SIM, decel: hole.decel, dt: 1 / fps },
    { sampleEvery: 1 },
  );
  const frames: FrameInput[] = [];
  let t = t0;
  const push = (p: Vec2 | null) => {
    const balls = extras.map((e) => ({ p: noisy(e), confidence: 0.9 }));
    if (p) balls.push({ p: noisy(p), confidence: 0.9 });
    frames.push({ t, balls });
    t += 1 / fps;
  };
  for (let i = 0; i < pre * fps; i++) push(start);
  for (const p of sim.path.slice(1)) push(p);
  const restP = sim.holed ? null : sim.rest;
  for (let i = 0; i < post * fps; i++) push(restP);
  return { frames, holedInSim: sim.holed, rest: sim.rest };
}

/** Speed (in/s) that a flat straight putt needs to stop `d` inches away. */
export const speedForDistance = (d: number, decel = 18.1) => Math.sqrt(2 * decel * d);
