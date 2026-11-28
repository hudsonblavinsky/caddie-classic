/**
 * Booth agent ⇄ booth app wire protocol (v1).
 *
 * Binary frame message (agent → app), one per processed camera frame:
 *   [u32 big-endian headerLength][header: UTF-8 JSON FrameHeader][JPEG bytes]
 * Text messages (either direction) are JSON `AgentMessage` / `AppMessage`.
 *
 * The Python side mirrors this in agent/caddie_agent/protocol.py. Bump
 * PROTOCOL_VERSION on any breaking change; the app refuses mismatched agents.
 */
export const PROTOCOL_VERSION = 1;

export interface Detection {
  /** Box centre, pixels in the frame. */
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  /** ByteTrack id from the Workflow, if present. */
  trackerId: number | null;
  className: string;
  /** Workflow Velocity block speed (m/s), if present. Informational; the app computes its own. */
  speedMps: number | null;
}

export interface FrameHeader {
  v: number;
  type: "frame";
  seq: number;
  /** Capture time, seconds. Monotonic within a session (video time for file replays). */
  t: number;
  /** Agent wall clock when the message was sent, ms since epoch (for latency display). */
  sentAtMs: number;
  /** Time spent in the Workflow for this frame, ms. */
  inferMs: number;
  width: number;
  height: number;
  detections: Detection[];
}

export interface AgentHello {
  type: "hello";
  v: number;
  agentVersion: string;
  source: string;
  workflowId: string;
  workspace: string;
}

export interface AgentStatus {
  type: "status";
  cameraOk: boolean;
  /** Frames per second delivered by the pipeline. */
  fps: number;
  /** Frames the server dropped because the app was slower than the camera. */
  dropped: number;
  error: string | null;
}

export type AgentMessage = AgentHello | AgentStatus;

export interface AppPing {
  type: "ping";
  t: number;
}

export type AppMessage = AppPing;

export interface DecodedFrame {
  header: FrameHeader;
  jpeg: Blob;
}

export function decodeFrame(buf: ArrayBuffer): DecodedFrame {
  const view = new DataView(buf);
  const headerLen = view.getUint32(0, false);
  const headerBytes = new Uint8Array(buf, 4, headerLen);
  const header = JSON.parse(new TextDecoder().decode(headerBytes)) as FrameHeader;
  if (header.v !== PROTOCOL_VERSION) {
    throw new Error(`Protocol mismatch: agent v${header.v}, app v${PROTOCOL_VERSION}`);
  }
  const jpeg = new Blob([new Uint8Array(buf, 4 + headerLen)], { type: "image/jpeg" });
  return { header, jpeg };
}

/** Encoder (used by tests and the replay tool; the real agent encodes in Python). */
export function encodeFrame(header: FrameHeader, jpeg: Uint8Array): ArrayBuffer {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + h.length + jpeg.length);
  new DataView(out.buffer).setUint32(0, h.length, false);
  out.set(h, 4);
  out.set(jpeg, 4 + h.length);
  return out.buffer;
}

export function isAgentMessage(x: unknown): x is AgentMessage {
  return typeof x === "object" && x !== null && "type" in x && (x.type === "hello" || x.type === "status");
}
