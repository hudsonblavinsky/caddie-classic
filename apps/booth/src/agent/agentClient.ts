/**
 * Connection to the local booth agent. Owns reconnects, frame decoding and
 * health stats. Frames are delivered to a single sink (the canvas) outside
 * React state, so 60 fps video never triggers React re-renders.
 */
import { decodeFrame, isAgentMessage, type AgentHello, type AgentStatus, type FrameHeader } from "@caddie/protocol";

export interface LiveFrame {
  header: FrameHeader;
  bitmap: ImageBitmap;
  /** performance.now() when the bitmap became available. */
  receivedAt: number;
}

export type ConnectionState = "connecting" | "open" | "closed" | "error";

export interface AgentHealth {
  connection: ConnectionState;
  hello: AgentHello | null;
  agentStatus: AgentStatus | null;
  /** Frames/s arriving in the browser. */
  fps: number;
  /** Agent send → browser decoded, ms (same machine, so clocks agree). */
  latencyMs: number;
  inferMs: number;
  /** Seconds since a frame last contained at least one detection. */
  lastDetectionAgeS: number | null;
  meanConfidence: number | null;
  error: string | null;
}

type FrameSink = (f: LiveFrame) => void;
type HealthListener = (h: AgentHealth) => void;

export function defaultAgentUrl(): string {
  const override = new URLSearchParams(location.search).get("agent");
  if (override) return override;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

export class AgentClient {
  private ws: WebSocket | null = null;
  private backoffMs = 500;
  private stopped = false;
  private sink: FrameSink | null = null;
  private healthListeners = new Set<HealthListener>();
  private latest: LiveFrame | null = null;
  private decoding = false;
  private pending: ArrayBuffer | null = null;
  private arrivals: number[] = [];
  private lastDetectionAt: number | null = null;
  private health: AgentHealth = {
    connection: "connecting",
    hello: null,
    agentStatus: null,
    fps: 0,
    latencyMs: 0,
    inferMs: 0,
    lastDetectionAgeS: null,
    meanConfidence: null,
    error: null,
  };
  private healthTimer: number | null = null;
  private readonly url: string;

  constructor(url: string = defaultAgentUrl()) {
    this.url = url;
  }

  start(): void {
    this.stopped = false;
    this.connect();
    this.healthTimer = window.setInterval(() => this.emitHealth(), 250);
  }

  stop(): void {
    this.stopped = true;
    if (this.healthTimer !== null) clearInterval(this.healthTimer);
    this.ws?.close();
    this.latest?.bitmap.close();
    this.latest = null;
  }

  setFrameSink(sink: FrameSink | null): void {
    this.sink = sink;
    if (sink && this.latest) sink(this.latest);
  }

  onHealth(fn: HealthListener): () => void {
    this.healthListeners.add(fn);
    fn(this.health);
    return () => this.healthListeners.delete(fn);
  }

  private connect(): void {
    this.setHealth({ connection: "connecting" });
    const ws = new WebSocket(this.url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.backoffMs = 500;
      this.setHealth({ connection: "open", error: null });
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) this.enqueue(ev.data);
      else this.handleText(String(ev.data));
    };
    ws.onerror = () => this.setHealth({ connection: "error", error: "Can't reach the booth agent" });
    ws.onclose = () => {
      this.setHealth({ connection: "closed" });
      if (this.stopped) return;
      setTimeout(() => this.connect(), this.backoffMs);
      this.backoffMs = Math.min(5000, this.backoffMs * 2);
    };
  }

  private handleText(text: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!isAgentMessage(msg)) return;
    if (msg.type === "hello") this.setHealth({ hello: msg });
    else this.setHealth({ agentStatus: msg, error: msg.error });
  }

  /** Keep only the newest undecoded frame; decoding is async and may lag the socket. */
  private enqueue(buf: ArrayBuffer): void {
    this.pending = buf;
    if (!this.decoding) void this.drain();
  }

  private async drain(): Promise<void> {
    this.decoding = true;
    try {
      while (this.pending) {
        const buf = this.pending;
        this.pending = null;
        let decoded;
        try {
          decoded = decodeFrame(buf);
        } catch (e) {
          this.setHealth({ error: (e as Error).message });
          continue;
        }
        const bitmap = await createImageBitmap(decoded.jpeg);
        const frame: LiveFrame = { header: decoded.header, bitmap, receivedAt: performance.now() };
        this.recordStats(frame);
        const prev = this.latest;
        this.latest = frame;
        this.sink?.(frame);
        prev?.bitmap.close();
      }
    } finally {
      this.decoding = false;
    }
  }

  private recordStats(f: LiveFrame): void {
    const now = f.receivedAt;
    this.arrivals.push(now);
    while (this.arrivals.length && now - this.arrivals[0]! > 2000) this.arrivals.shift();
    const dets = f.header.detections;
    if (dets.length) this.lastDetectionAt = now;
    this.health.latencyMs = Math.max(0, Date.now() - f.header.sentAtMs);
    this.health.inferMs = f.header.inferMs;
    this.health.meanConfidence = dets.length ? dets.reduce((s, d) => s + d.confidence, 0) / dets.length : this.health.meanConfidence;
  }

  private emitHealth(): void {
    const now = performance.now();
    const span = this.arrivals.length > 1 ? this.arrivals[this.arrivals.length - 1]! - this.arrivals[0]! : 0;
    this.health.fps = span > 0 ? ((this.arrivals.length - 1) * 1000) / span : 0;
    this.health.lastDetectionAgeS = this.lastDetectionAt === null ? null : (now - this.lastDetectionAt) / 1000;
    for (const fn of this.healthListeners) fn({ ...this.health });
  }

  private setHealth(patch: Partial<AgentHealth>): void {
    this.health = { ...this.health, ...patch };
    this.emitHealth();
  }
}
