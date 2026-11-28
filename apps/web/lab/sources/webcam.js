// Webcam source: the browser's camera, with frames sent to the ball model as fast as the
// round trip allows (a few per second). Results are delivered in capture order so the game
// engine always sees time moving forward.
import { AuthError, detectFrame } from "../api.js";

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "videoinput").map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

/** Delivers out-of-order async results in sequence order; a failed slot is skipped. */
export class OrderedDelivery {
  constructor(deliver) {
    this.deliver = deliver;
    this.next = 0;
    this.pending = new Map();
  }
  put(seq, value) {
    this.pending.set(seq, value);
    while (this.pending.has(this.next)) {
      const v = this.pending.get(this.next);
      this.pending.delete(this.next);
      this.next++;
      if (v !== null) this.deliver(v);
    }
  }
}

export class WebcamSource {
  /**
   * @param {{video:HTMLVideoElement, model:string, passcode:string, maxInFlight?:number, maxFps?:number,
   *          onDetections:(r:{t:number, dets:any[]})=>void, onStatus:(s:string, level?:string)=>void,
   *          onStats?:(s:{fps:number, lagS:number})=>void}} o
   */
  constructor(o) {
    this.o = { maxInFlight: 3, maxFps: 10, ...o };
    this.stream = null;
    this.running = false;
    this.modelOn = true;
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.seq = 0;
    this.inFlight = 0;
    this.done = [];
    this.lags = [];
  }

  async start(deviceId) {
    this.stop();
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } };
    this.o.onStatus("Asking for camera permission…");
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    const v = this.o.video;
    v.removeAttribute("src");
    v.srcObject = this.stream;
    await v.play().catch(() => {});
    if (!v.videoWidth) await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
    this.delivery = new OrderedDelivery((r) => this.o.onDetections(r));
    this.seq = 0;
    this.running = true;
    this.o.onStatus("Live", "ok");
    this.pump();
    this.statsTimer = setInterval(() => this.reportStats(), 500);
  }

  stop() {
    this.running = false;
    clearInterval(this.statsTimer);
    clearTimeout(this.pumpTimer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.o.video.srcObject) this.o.video.srcObject = null;
  }

  setModel(model) {
    this.o.model = model;
  }

  setModelOn(on) {
    this.modelOn = on;
    if (on) this.pump();
  }

  /** Capture a frame whenever a request slot is free, up to maxFps. */
  pump() {
    clearTimeout(this.pumpTimer);
    if (!this.running || !this.modelOn) return;
    if (this.inFlight >= this.o.maxInFlight) return;
    const now = performance.now();
    const minGap = 1000 / this.o.maxFps;
    if (this.lastCapture && now - this.lastCapture < minGap) {
      this.pumpTimer = setTimeout(() => this.pump(), minGap - (now - this.lastCapture));
      return;
    }
    this.lastCapture = now;
    this.capture();
    this.pumpTimer = setTimeout(() => this.pump(), minGap);
  }

  capture() {
    const v = this.o.video;
    const w = v.videoWidth;
    const h = v.videoHeight;
    if (!w || !h) return;
    const scale = Math.min(1, 960 / w);
    this.canvas.width = Math.round(w * scale);
    this.canvas.height = Math.round(h * scale);
    this.ctx.drawImage(v, 0, 0, this.canvas.width, this.canvas.height);
    const dataUrl = this.canvas.toDataURL("image/jpeg", 0.8);
    const image = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const seq = this.seq++;
    const capturedAt = performance.now();
    const t = capturedAt / 1000;
    const inv = 1 / scale;
    this.inFlight++;
    detectFrame({ image, model: this.o.model, t, passcode: this.o.passcode })
      .then((r) => {
        const dets = r.predictions.map((p) => ({ x: p.x * inv, y: p.y * inv, width: p.width * inv, height: p.height * inv, confidence: p.confidence }));
        this.done.push(performance.now());
        this.lags.push((performance.now() - capturedAt) / 1000);
        if (this.lags.length > 20) this.lags.shift();
        this.delivery.put(seq, { t, dets });
      })
      .catch((e) => {
        this.delivery.put(seq, null);
        if (e instanceof AuthError) {
          this.running = false;
          this.o.onStatus("Wrong passcode. Check it (top right) and start the camera again.", "bad");
        } else this.o.onStatus(`Model: ${e.message}`, "warn");
      })
      .finally(() => {
        this.inFlight--;
        this.pump();
      });
  }

  reportStats() {
    const now = performance.now();
    this.done = this.done.filter((x) => now - x < 3000);
    const fps = this.done.length / 3;
    const lagS = this.lags.length ? this.lags.reduce((a, b) => a + b, 0) / this.lags.length : 0;
    this.o.onStats?.({ fps, lagS });
  }
}
