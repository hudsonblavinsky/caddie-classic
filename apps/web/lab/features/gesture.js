// Watches for a thumbs-up between rounds. The Universe gesture model was trained on close-up hands,
// so a hand across the room is too small for it. Instead: find the player's wrists with the pose
// model, cut a zoomed-in square around each hand, and run the gesture model on those (plus the
// whole frame, for when someone holds a thumb right up to the camera).
import { postJson } from "./post.js";

export const THUMBS_UP = /thumbs?[\s_-]?up/i;
const CROP_PX = 320;

function toBase64(canvas, quality = 0.85) {
  const url = canvas.toDataURL("image/jpeg", quality);
  return url.slice(url.indexOf(",") + 1);
}

/** Square crops (as base64) centred on each visible wrist. Pure geometry helper, exported for tests. */
export function handBoxes(keypoints, frameW, frameH) {
  const kp = (n) => keypoints.find((k) => k.name === n && k.confidence >= 0.3);
  const sh = [kp("left_shoulder"), kp("right_shoulder")].filter(Boolean);
  const hip = [kp("left_hip"), kp("right_hip")].filter(Boolean);
  let side = Math.min(frameW, frameH) * 0.3;
  if (sh.length && hip.length) {
    const torso = Math.hypot(sh[0].x - hip[0].x, sh[0].y - hip[0].y);
    if (torso > 20) side = torso * 0.9;
  }
  return ["left_wrist", "right_wrist"]
    .map(kp)
    .filter(Boolean)
    .map((w) => ({ x: Math.max(0, w.x - side / 2), y: Math.max(0, w.y - side * 0.6), size: side }));
}

export class GestureWatcher {
  /** @param {{video:HTMLVideoElement, passcode:()=>string, onThumbsUp:()=>void, onStatus?:(s:string)=>void}} o */
  constructor(o) {
    this.o = o;
    this.active = false;
    this.busy = false;
    this.hits = [];
    this.frame = document.createElement("canvas");
    this.crop = document.createElement("canvas");
    this.crop.width = this.crop.height = CROP_PX;
    this.small = document.createElement("canvas");
  }

  setActive(on) {
    if (on === this.active) return;
    this.active = on;
    this.hits = [];
    clearTimeout(this.timer);
    if (on) this.tick();
  }

  async check() {
    const v = this.o.video;
    const scale = Math.min(1, 1280 / v.videoWidth);
    this.frame.width = Math.round(v.videoWidth * scale);
    this.frame.height = Math.round(v.videoHeight * scale);
    this.frame.getContext("2d").drawImage(v, 0, 0, this.frame.width, this.frame.height);
    const pass = this.o.passcode();

    // Whole frame (small), and the pose for hand crops, in parallel.
    const s2 = Math.min(1, 640 / this.frame.width);
    this.small.width = Math.round(this.frame.width * s2);
    this.small.height = Math.round(this.frame.height * s2);
    this.small.getContext("2d").drawImage(this.frame, 0, 0, this.small.width, this.small.height);
    const [whole, pose] = await Promise.all([
      postJson("/api/gesture", { image: toBase64(this.small) }, pass).catch(() => ({ predictions: [] })),
      postJson("/api/pose", { image: toBase64(this.frame) }, pass).catch(() => ({ person: null })),
    ]);
    const found = (preds) => preds.some((p) => THUMBS_UP.test(p.class ?? "") && p.confidence >= 0.5);
    if (found(whole.predictions)) return true;
    const boxes = pose.person ? handBoxes(pose.person.keypoints, this.frame.width, this.frame.height) : [];
    const ctx = this.crop.getContext("2d");
    const results = await Promise.all(
      boxes.map((b) => {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, CROP_PX, CROP_PX);
        ctx.drawImage(this.frame, b.x, b.y, b.size, b.size, 0, 0, CROP_PX, CROP_PX);
        return postJson("/api/gesture", { image: toBase64(this.crop) }, pass).catch(() => ({ predictions: [] }));
      }),
    );
    return results.some((r) => found(r.predictions));
  }

  async tick() {
    if (!this.active) return;
    if (!this.busy && this.o.video.videoWidth) {
      this.busy = true;
      try {
        const up = await this.check();
        const now = performance.now();
        if (up) this.hits.push(now);
        this.hits = this.hits.filter((h) => now - h < 3000);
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
    this.timer = setTimeout(() => this.tick(), 700);
  }
}
