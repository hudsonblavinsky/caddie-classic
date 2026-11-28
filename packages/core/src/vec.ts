/** 2D vector helpers. All game geometry is in inches on the mat plane. */
export interface Vec2 {
  x: number;
  y: number;
}

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export function norm(a: Vec2): Vec2 {
  const l = len(a);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

export function rotate(a: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}

export const fromAngle = (rad: number, mag = 1): Vec2 => ({
  x: Math.cos(rad) * mag,
  y: Math.sin(rad) * mag,
});

export const angleOf = (a: Vec2): number => Math.atan2(a.y, a.x);

/** Closest point on segment ab to p, and its parameter t in [0, 1]. */
export function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return { point: add(a, scale(ab, t)), t };
}

/** Distance from p to a polyline, plus the index of the nearest segment. */
export function distToPolyline(p: Vec2, line: readonly Vec2[]): { d: number; seg: number } {
  if (line.length === 0) return { d: Infinity, seg: -1 };
  if (line.length === 1) return { d: dist(p, line[0]!), seg: 0 };
  let best = Infinity;
  let seg = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const { point } = closestOnSegment(p, line[i]!, line[i + 1]!);
    const d = dist(p, point);
    if (d < best) {
      best = d;
      seg = i;
    }
  }
  return { d: best, seg };
}

/** Signed side of p relative to the directed line a→b: >0 left, <0 right (y-up convention). */
export const sideOf = (p: Vec2, a: Vec2, b: Vec2): number => cross(sub(b, a), sub(p, a));
