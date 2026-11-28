/** Speed and heading from recent positions via least-squares line fits of x(t) and y(t). */
import type { Vec2 } from "./vec.ts";

export interface Sample {
  t: number;
  p: Vec2;
}

export interface Kinematics {
  /** Fitted position at the newest sample time. */
  p: Vec2;
  /** Velocity, inches/second. */
  v: Vec2;
  speed: number;
}

export function fitVelocity(samples: readonly Sample[], windowS = 0.12): Kinematics | null {
  if (samples.length === 0) return null;
  const tEnd = samples[samples.length - 1]!.t;
  const win = samples.filter((s) => s.t >= tEnd - windowS);
  const use = win.length >= 3 ? win : samples.slice(-3);
  if (use.length < 2) {
    const only = use[0]!;
    return { p: only.p, v: { x: 0, y: 0 }, speed: 0 };
  }
  const n = use.length;
  let st = 0;
  let sx = 0;
  let sy = 0;
  for (const s of use) {
    st += s.t - tEnd;
    sx += s.p.x;
    sy += s.p.y;
  }
  const mt = st / n;
  const mx = sx / n;
  const my = sy / n;
  let stt = 0;
  let stx = 0;
  let sty = 0;
  for (const s of use) {
    const dt = s.t - tEnd - mt;
    stt += dt * dt;
    stx += dt * (s.p.x - mx);
    sty += dt * (s.p.y - my);
  }
  if (stt === 0) return { p: use[n - 1]!.p, v: { x: 0, y: 0 }, speed: 0 };
  const vx = stx / stt;
  const vy = sty / stt;
  // Position at tEnd (relative time 0): mean + slope·(0 − mt)
  const p = { x: mx - vx * mt, y: my - vy * mt };
  return { p, v: { x: vx, y: vy }, speed: Math.hypot(vx, vy) };
}
