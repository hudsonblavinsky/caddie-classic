// Pulls still frames out of a local video file at a fixed rate, entirely in the browser.

/** Wait for an element event once. */
function once(el, event) {
  return new Promise((resolve, reject) => {
    const ok = () => {
      cleanup();
      resolve();
    };
    const bad = () => {
      cleanup();
      reject(new Error("The browser can't decode this video. Try exporting it as H.264 MP4."));
    };
    const cleanup = () => {
      el.removeEventListener(event, ok);
      el.removeEventListener("error", bad);
    };
    el.addEventListener(event, ok);
    el.addEventListener("error", bad);
  });
}

export class FrameSampler {
  /**
   * @param {string} url object URL of the video
   * @param {{maxWidth:number, quality:number}} opts
   */
  constructor(url, { maxWidth = 1280, quality = 0.85 } = {}) {
    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = "auto";
    this.video.src = url;
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.maxWidth = maxWidth;
    this.quality = quality;
  }

  async open() {
    if (this.video.readyState < 1) await once(this.video, "loadedmetadata");
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    if (!w || !h) throw new Error("Couldn't read the video size.");
    this.scale = Math.min(1, this.maxWidth / w);
    this.canvas.width = Math.round(w * this.scale);
    this.canvas.height = Math.round(h * this.scale);
    return { width: w, height: h, duration: this.video.duration };
  }

  /**
   * Seek to t and return the frame as base64 JPEG (no data: prefix).
   * Detections come back in sent-frame pixels; divide by `scale` to get source pixels.
   */
  async frameAt(t) {
    if (Math.abs(this.video.currentTime - t) > 1e-3) {
      const seeked = once(this.video, "seeked");
      this.video.currentTime = t;
      await seeked;
    }
    this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    const dataUrl = this.canvas.toDataURL("image/jpeg", this.quality);
    return dataUrl.slice(dataUrl.indexOf(",") + 1);
  }

  close() {
    this.video.removeAttribute("src");
    this.video.load();
  }
}
