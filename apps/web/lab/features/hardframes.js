// Sends frames the ball model struggled with to Roboflow Vision Events (via the hard-frame Workflow),
// so they can be reviewed and added to the training set. Rate-limited so a bad minute can't flood it.
import { postJson } from "./post.js";

export class HardFrameLogger {
  /** @param {{passcode:()=>string, onSent?:(n:number)=>void, onError?:(m:string)=>void, minGapMs?:number, maxPerSession?:number}} o */
  constructor(o) {
    this.o = { minGapMs: 5000, maxPerSession: 60, ...o };
    this.enabled = true;
    this.sent = 0;
    this.lastAt = 0;
    this.loggedKeys = new Set();
  }

  /**
   * @param {string} key de-duplication key (e.g. `ball_lost:putt-12`)
   * @param {{image:string, reason:string, model:string, mode:string, puttId?:string|number}} payload
   */
  async log(key, payload) {
    const now = performance.now();
    if (!this.enabled || this.loggedKeys.has(key) || this.sent >= this.o.maxPerSession || now - this.lastAt < this.o.minGapMs) return false;
    this.loggedKeys.add(key);
    this.lastAt = now;
    try {
      await postJson("/api/log-frame", { ...payload, puttId: String(payload.puttId ?? "") }, this.o.passcode());
      this.sent++;
      this.o.onSent?.(this.sent);
      return true;
    } catch (e) {
      this.o.onError?.(e.message);
      return false;
    }
  }
}
