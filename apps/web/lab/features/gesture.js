// Watches for a thumbs-up while waiting for the next player, using a public Roboflow Universe
// gesture model. Two sightings within a couple of seconds start the turn (one could be a fluke).
import { grabVideo, postJson } from "./post.js";

export const THUMBS_UP = /thumbs?[\s_-]?up/i;

export class GestureWatcher {
  /** @param {{video:HTMLVideoElement, passcode:()=>string, onThumbsUp:()=>void, onStatus?:(s:string)=>void}} o */
  constructor(o) {
    this.o = o;
    this.active = false;
    this.busy = false;
    this.hits = [];
  }

  setActive(on) {
    if (on === this.active) return;
    this.active = on;
    this.hits = [];
    clearTimeout(this.timer);
    if (on) this.tick();
  }

  async tick() {
    if (!this.active) return;
    if (!this.busy && this.o.video.videoWidth) {
      this.busy = true;
      try {
        const { image } = grabVideo(this.o.video, 640, 0.75);
        const { predictions } = await postJson("/api/gesture", { image }, this.o.passcode());
        const up = predictions.some((p) => THUMBS_UP.test(p.class ?? "") && p.confidence >= 0.55);
        const now = performance.now();
        if (up) this.hits.push(now);
        this.hits = this.hits.filter((h) => now - h < 2500);
        if (this.hits.length >= 2 && this.active) {
          this.hits = [];
          this.o.onThumbsUp();
        }
      } catch (e) {
        this.o.onStatus?.(`Thumbs-up check: ${e.message}`);
      } finally {
        this.busy = false;
      }
    }
    this.timer = setTimeout(() => this.tick(), 600);
  }
}
