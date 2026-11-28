// Feeds per-frame ball detections (pixels) into the core GameEngine (inches) and keeps
// what the UI needs: the latest snapshot and the finished putts. Works for both an
// uploaded video (replayed up to the playback time) and a live stream (pushed as it arrives).
import { GameEngine, pxToMat } from "../core/index.js";
import { groundPoint, touchedTarget } from "./setup.js";

/** Detections below this are ignored entirely; between this and minConfidence they can only keep a putt going. */
export const TRACK_FLOOR = 0.25;

/**
 * What counts as a putt: a ball that was resting inside the tee box rolls out of it, launches at
 * 18 in/s or more (a hand push is slower) and travels at least 6 in. Balls moved anywhere else
 * never count, and if the tee ball is still on its spot the "putt" was another ball (cancelled).
 */
export const PUTT_RULES = { minRestS: 0.3, minTravel: 6, minLaunchSpeed: 18 };

export class GameRunner {
  /** @param {{calibration:any, hole:any}} setup */
  constructor(setup, { minConfidence = 0.5 } = {}) {
    this.setup = setup;
    this.minConfidence = minConfidence;
    this.reset();
  }

  reset() {
    this.engine = new GameEngine(this.setup.hole, { rolls: 0, tuning: { ...PUTT_RULES, minConfidence: this.minConfidence } });
    this.lastT = -Infinity;
    this.snapshot = null;
    this.results = [];
    this.lastEvents = [];
  }

  setMinConfidence(c) {
    this.minConfidence = c;
    this.engine.session.tuning.minConfidence = c;
  }

  /**
   * @param {number} t seconds (video time or stream capture time)
   * @param {{x:number,y:number,width:number,height:number,confidence:number}[]} dets source-video pixels
   */
  push(t, dets) {
    if (!(t > this.lastT)) return [];
    this.lastT = t;
    const balls = dets
      .filter((d) => d.confidence >= Math.min(TRACK_FLOOR, this.minConfidence))
      .map((d) => ({ p: pxToMat(this.setup.calibration, groundPoint(d)), confidence: d.confidence }));
    const out = this.engine.update({ t, balls });
    this.snapshot = out.snapshot;
    if (out.finished) this.results.push({ ...out.finished, touched: touchedTarget(out.finished.path, this.setup.hole) });
    this.lastEvents = out.events;
    return out.events;
  }

  /**
   * Bring an uploaded video's game state to playback time t. Going backwards
   * replays from the start, so scrubbing always shows the right state.
   * @param {{t:number, dets: any[]|null}[]} samples sorted by t
   */
  replayTo(samples, t) {
    if (t < this.lastT) this.reset();
    const events = [];
    for (const s of samples) {
      if (s.t <= this.lastT) continue;
      if (s.t > t) break;
      if (!s.dets) continue;
      events.push(...this.push(s.t, s.dets));
    }
    return events;
  }
}
