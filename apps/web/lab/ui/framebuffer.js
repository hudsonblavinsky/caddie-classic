// Keeps the last few seconds of camera frames as small JPEGs, stamped with source time.
// Used for on-demand instant replay, stroke analysis and logging hard frames.

export class FrameBuffer {
  constructor({ seconds = 12, fps = 8, width = 640 } = {}) {
    this.seconds = seconds;
    this.minGapMs = 1000 / fps;
    this.width = width;
    this.frames = []; // { t, blob, w, h }
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.lastAt = 0;
    this.busy = false;
  }

  clear() {
    this.frames = [];
  }

  /** Call often (e.g. every animation frame); grabs a frame at most `fps` times a second. */
  maybeCapture(video, t) {
    const now = performance.now();
    if (this.busy || now - this.lastAt < this.minGapMs || !video.videoWidth || !Number.isFinite(t)) return;
    this.lastAt = now;
    const scale = Math.min(1, this.width / video.videoWidth);
    this.canvas.width = Math.round(video.videoWidth * scale);
    this.canvas.height = Math.round(video.videoHeight * scale);
    this.ctx.drawImage(video, 0, 0, this.canvas.width, this.canvas.height);
    this.busy = true;
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.canvas.toBlob(
      (blob) => {
        this.busy = false;
        if (!blob) return;
        this.frames.push({ t, blob, w, h, scale });
        const cutoff = t - this.seconds;
        while (this.frames.length && this.frames[0].t < cutoff) this.frames.shift();
      },
      "image/jpeg",
      0.75,
    );
  }

  between(t0, t1) {
    return this.frames.filter((f) => f.t >= t0 && f.t <= t1);
  }

  latest() {
    return this.frames[this.frames.length - 1] ?? null;
  }
}

/** Blob → base64 (no data: prefix). */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
