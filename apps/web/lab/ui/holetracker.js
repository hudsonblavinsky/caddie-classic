// Keeps the hole outline on the hole when the camera moves. When the hole box is drawn we keep a
// small grey picture of that spot (plus a margin, so the can and its surroundings are distinctive),
// then a few times a second look for it again near where it was last seen, using normalised
// cross-correlation (robust to lighting changes). Runs in the browser; no model calls.

const TEMPLATE_W = 56; // template width in pixels after downscaling
const PAD = 0.35; // margin around the hole box, as a fraction of its size
const MIN_SCORE = 0.55; // below this the match is too unsure to move the outline

/** RGBA → grey Float32Array. */
export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  return g;
}

/** Zero-mean, unit-norm copy of a template, for fast correlation. */
export function prepTemplate(gray) {
  let mean = 0;
  for (const v of gray) mean += v;
  mean /= gray.length;
  const t = new Float32Array(gray.length);
  let ss = 0;
  for (let i = 0; i < gray.length; i++) {
    t[i] = gray[i] - mean;
    ss += t[i] * t[i];
  }
  return { t, norm: Math.sqrt(ss) || 1 };
}

/**
 * Best match of a prepared template in a grey image, searching top-left positions within `radius`
 * of (x0, y0). Coarse pass (step 2) then a fine pass around the best. Returns top-left and score (-1..1).
 */
export function matchTemplate(img, iw, ih, tpl, tw, th, x0, y0, radius) {
  const n = tw * th;
  const score = (x, y) => {
    if (x < 0 || y < 0 || x + tw > iw || y + th > ih) return -2;
    let sum = 0;
    let sumSq = 0;
    let dotp = 0;
    for (let ty = 0; ty < th; ty++) {
      const row = (y + ty) * iw + x;
      const trow = ty * tw;
      for (let tx = 0; tx < tw; tx++) {
        const v = img[row + tx];
        sum += v;
        sumSq += v * v;
        dotp += v * tpl.t[trow + tx];
      }
    }
    const varI = sumSq - (sum * sum) / n;
    if (varI <= 1e-6) return -1;
    return dotp / (Math.sqrt(varI) * tpl.norm);
  };
  let best = { x: x0, y: y0, score: -2 };
  for (let y = Math.round(y0 - radius); y <= y0 + radius; y += 2) {
    for (let x = Math.round(x0 - radius); x <= x0 + radius; x += 2) {
      const s = score(x, y);
      if (s > best.score) best = { x, y, score: s };
    }
  }
  const c = best;
  for (let y = c.y - 2; y <= c.y + 2; y++) {
    for (let x = c.x - 2; x <= c.x + 2; x++) {
      const s = score(x, y);
      if (s > best.score) best = { x, y, score: s };
    }
  }
  return best;
}

export class HoleTracker {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    this.tpl = null;
    this.status = "off"; // "off" | "locked" | "lost"
  }

  /** Grab the template around the hole box (source-video pixels). */
  capture(video, holeBox) {
    const bw = holeBox.x1 - holeBox.x0;
    const bh = holeBox.y1 - holeBox.y0;
    const px = bw * PAD;
    const py = bh * PAD;
    const region = { x: holeBox.x0 - px, y: holeBox.y0 - py, w: bw + 2 * px, h: bh + 2 * py };
    this.scale = Math.min(1, TEMPLATE_W / region.w);
    this.tw = Math.max(8, Math.round(region.w * this.scale));
    this.th = Math.max(8, Math.round(region.h * this.scale));
    const gray = this.grabGray(video);
    if (!gray) return false;
    const tx = Math.round(region.x * this.scale);
    const ty = Math.round(region.y * this.scale);
    const t = new Float32Array(this.tw * this.th);
    for (let y = 0; y < this.th; y++) {
      for (let x = 0; x < this.tw; x++) {
        const sx = Math.min(gray.w - 1, Math.max(0, tx + x));
        const sy = Math.min(gray.h - 1, Math.max(0, ty + y));
        t[y * this.tw + x] = gray.g[sy * gray.w + sx];
      }
    }
    this.tpl = prepTemplate(t);
    // Offset from the template's top-left to the hole box's top-left, in source pixels.
    this.boxOffset = { x: holeBox.x0 - region.x, y: holeBox.y0 - region.y };
    this.last = { x: tx, y: ty };
    this.status = "locked";
    return true;
  }

  grabGray(video) {
    if (!video.videoWidth) return null;
    const w = Math.max(1, Math.round(video.videoWidth * this.scale));
    const h = Math.max(1, Math.round(video.videoHeight * this.scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.drawImage(video, 0, 0, w, h);
    return { g: toGray(this.ctx.getImageData(0, 0, w, h).data, w, h), w, h };
  }

  /**
   * Look for the hole again. Returns the hole box's new top-left in source pixels, or null if it
   * couldn't be found confidently (the outline then stays put).
   */
  track(video) {
    if (!this.tpl) return null;
    const gray = this.grabGray(video);
    if (!gray) return null;
    const near = Math.max(12, Math.round(Math.max(this.tw, this.th) * 0.8));
    let m = matchTemplate(gray.g, gray.w, gray.h, this.tpl, this.tw, this.th, this.last.x, this.last.y, near);
    if (m.score < MIN_SCORE) {
      // Camera moved a lot: search the whole picture (coarse) before giving up.
      const wide = Math.max(gray.w, gray.h);
      m = matchTemplate(gray.g, gray.w, gray.h, this.tpl, this.tw, this.th, Math.round(gray.w / 2 - this.tw / 2), Math.round(gray.h / 2 - this.th / 2), wide / 2);
    }
    if (m.score < MIN_SCORE) {
      this.status = "lost";
      return null;
    }
    this.status = "locked";
    this.last = { x: m.x, y: m.y };
    return { x: m.x / this.scale + this.boxOffset.x, y: m.y / this.scale + this.boxOffset.y, score: m.score };
  }
}
