/** Hole / course configuration. Everything is stored in mat inches so it survives camera moves. */
import type { Calibration, Rect } from "./geometry.ts";
import type { Vec2 } from "./vec.ts";

export type HoleType = "cup" | "ramp";

/** Default capture speeds (in/s) by hole type. Cup: fast balls lip out. Ramp: catches fast balls. */
export const DEFAULT_CAPTURE_SPEED: Record<HoleType, number> = { cup: 52, ramp: 200 };

export interface Segment {
  a: Vec2;
  b: Vec2;
}

export interface HoleConfig {
  id: string;
  name: string;
  /** Centre of the target, mat inches. */
  center: Vec2;
  /** Target radius, inches (from staff's centre + edge clicks). */
  radius: number;
  type: HoleType;
  captureSpeed: number;
  /** Box players putt from. */
  teeZone: Rect;
  /** Rails / bumpers the ball bounces off. */
  bumpers: Segment[];
  /** Solid blockers (treated as 4 bumper segments each). */
  blockers: Rect[];
  /** Rolling deceleration, in/s². Measured on Hudson's mat: 18.1. */
  decel: number;
  /** Constant slope acceleration (in/s²), for break holes. */
  slope: Vec2;
  par: number;
}

export interface MatConfig {
  /** Mat size in inches, if calibrated from corners. */
  widthIn?: number;
  lengthIn?: number;
  calibration: Calibration;
}

export const DEFAULT_DECEL = 18.1;

/** All rail segments for a hole: bumpers plus blocker edges. */
export function railsOf(hole: Pick<HoleConfig, "bumpers" | "blockers">): Segment[] {
  const rails = [...hole.bumpers];
  for (const r of hole.blockers) {
    const p = [
      { x: r.x0, y: r.y0 },
      { x: r.x1, y: r.y0 },
      { x: r.x1, y: r.y1 },
      { x: r.x0, y: r.y1 },
    ];
    for (let i = 0; i < 4; i++) rails.push({ a: p[i]!, b: p[(i + 1) % 4]! });
  }
  return rails;
}

/** Tee position used for route planning: centre of the tee zone. */
export function teeOf(hole: Pick<HoleConfig, "teeZone">): Vec2 {
  const t = hole.teeZone;
  return { x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 };
}
