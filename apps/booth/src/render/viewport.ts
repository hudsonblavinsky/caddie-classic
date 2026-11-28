/** Letterboxed mapping from frame pixels to canvas pixels. */
export interface Viewport {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export function fitContain(frameW: number, frameH: number, canvasW: number, canvasH: number): Viewport {
  const scale = Math.min(canvasW / frameW, canvasH / frameH);
  return { scale, offsetX: (canvasW - frameW * scale) / 2, offsetY: (canvasH - frameH * scale) / 2 };
}

export const toCanvas = (vp: Viewport, x: number, y: number) => ({ x: vp.offsetX + x * vp.scale, y: vp.offsetY + y * vp.scale });

export const toFrame = (vp: Viewport, x: number, y: number) => ({ x: (x - vp.offsetX) / vp.scale, y: (y - vp.offsetY) / vp.scale });
