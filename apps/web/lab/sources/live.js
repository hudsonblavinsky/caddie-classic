// Live source: Roboflow Cloud Streaming job → annotated video (WHEP) + ball results (WebSocket).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body, passcode) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-lab-passcode": passcode },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function listStreamJobs(passcode) {
  const res = await fetch("/api/stream/jobs", { headers: { "x-lab-passcode": passcode } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data.jobs;
}

/**
 * Pull ball detections out of one Cloud Streaming result. Workflow outputs live under
 * `outputs`, keyed by output name; detections come as {predictions, image} or a bare list.
 */
export function parseStreamResult(result, outputName = "ball") {
  const out = result?.outputs?.[outputName];
  const list = Array.isArray(out) ? out : Array.isArray(out?.predictions) ? out.predictions : [];
  const image = !Array.isArray(out) && out?.image ? out.image : null;
  const dets = list
    .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: p.x, y: p.y, width: p.width ?? 0, height: p.height ?? 0, confidence: p.confidence ?? 1 }));
  const ts = Date.parse(result?.timestamp ?? "");
  return {
    t: Number.isFinite(ts) ? ts / 1000 : performance.now() / 1000,
    frameId: result?.frameId ?? null,
    latencyMs: result?.latencyMs ?? null,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
    dets,
  };
}

/** WHEP playback: send an SDP offer, get an answer, play the incoming track. */
async function playWhep(whepUrl, video) {
  const pc = new RTCPeerConnection();
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.addTransceiver("audio", { direction: "recvonly" });
  const stream = new MediaStream();
  pc.ontrack = (e) => {
    stream.addTrack(e.track);
    video.srcObject = stream;
    video.play().catch(() => {});
  };
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => pc.iceGatheringState === "complete" && resolve();
    pc.addEventListener("icegatheringstatechange", done);
    setTimeout(resolve, 2000);
  });
  const res = await fetch(whepUrl, {
    method: "POST",
    headers: { "Content-Type": "application/sdp" },
    body: pc.localDescription.sdp,
  });
  if (!res.ok) {
    pc.close();
    throw new Error(`Video connection refused (HTTP ${res.status})`);
  }
  await pc.setRemoteDescription({ type: "answer", sdp: await res.text() });
  return pc;
}

export class LiveStream {
  /**
   * @param {{jobId:string, passcode:string, video:HTMLVideoElement, imageOutput?:string, ballOutput?:string,
   *          onDetections:(r:ReturnType<typeof parseStreamResult>)=>void, onStatus:(s:string, level?:string)=>void}} opts
   */
  constructor(opts) {
    this.o = opts;
    this.stopped = false;
    this.pc = null;
    this.ws = null;
    this.lastSeq = null;
    this.generation = null;
    this.whepUrl = null;
    this.results = 0;
  }

  async start() {
    this.stopped = false;
    this.o.onStatus("Connecting to the stream…");
    await Promise.all([this.connectVideo(), this.connectResults()]);
    this.renewTimer = setInterval(() => this.renewWatch().catch(() => {}), 30_000);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.renewTimer);
    clearTimeout(this.resubTimer);
    this.ws?.close();
    this.pc?.close();
    this.o.video.srcObject = null;
  }

  async connectVideo() {
    try {
      const g = await post("/api/stream/watch", { jobId: this.o.jobId, output: this.o.imageOutput }, this.o.passcode);
      if (!g.whepUrl) throw new Error("Roboflow didn't return a video link for this job");
      this.whepUrl = g.whepUrl;
      this.pc?.close();
      this.pc = await playWhep(g.whepUrl, this.o.video);
      this.pc.addEventListener("connectionstatechange", () => {
        if (this.stopped) return;
        if (["failed", "disconnected"].includes(this.pc.connectionState)) {
          this.o.onStatus("Video dropped, reconnecting…", "warn");
          sleep(1500).then(() => !this.stopped && this.connectVideo());
        }
      });
    } catch (e) {
      this.o.onStatus(`Video: ${e.message}`, "bad");
    }
  }

  async renewWatch() {
    const g = await post("/api/stream/watch", { jobId: this.o.jobId, output: this.o.imageOutput }, this.o.passcode);
    if (g.whepUrl && g.whepUrl !== this.whepUrl) await this.connectVideo();
  }

  async connectResults(backoff = 1000) {
    if (this.stopped) return;
    let g;
    try {
      g = await post("/api/stream/subscribe", { jobId: this.o.jobId }, this.o.passcode);
    } catch (e) {
      this.o.onStatus(`Results: ${e.message}`, "bad");
      this.resubTimer = setTimeout(() => this.connectResults(Math.min(10000, backoff * 2)), backoff);
      return;
    }
    if (g.ended) {
      if (g.successorJobId) {
        this.o.jobId = g.successorJobId;
        return this.connectResults();
      }
      this.o.onStatus("This stream job has ended. Start it again in Roboflow.", "bad");
      return;
    }
    if (g.retryAfterSeconds || !g.eventsUrl) {
      this.o.onStatus("Stream is starting up…", "warn");
      this.resubTimer = setTimeout(() => this.connectResults(), (g.retryAfterSeconds || 3) * 1000);
      return;
    }
    if (g.executionGeneration !== this.generation) {
      this.generation = g.executionGeneration;
      this.lastSeq = null;
    }
    const url = new URL(g.eventsUrl);
    url.searchParams.set("access_token", g.accessToken);
    if (this.lastSeq !== null) url.searchParams.set("after", String(this.lastSeq));
    const ws = new WebSocket(url.toString());
    this.ws = ws;
    ws.onopen = () => this.o.onStatus("Live", "ok");
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "result") {
        this.lastSeq = msg.seq;
        this.results++;
        this.o.onDetections(parseStreamResult(msg.result, this.o.ballOutput || "ball"));
      } else if (msg.type === "end") {
        this.o.onStatus(`Stream ended (${msg.reason})`, msg.reason === "replaced" ? "warn" : "bad");
      }
    };
    ws.onclose = () => {
      if (this.stopped) return;
      this.o.onStatus("Results feed reconnecting…", "warn");
      this.resubTimer = setTimeout(() => this.connectResults(), 1000);
    };
    // Tokens last ~10 minutes: resubscribe a minute before expiry.
    const ttl = g.accessTokenExpiresAt ? g.accessTokenExpiresAt - Date.now() - 60_000 : 8 * 60_000;
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (this.ws === ws) ws.close();
    }, Math.max(30_000, ttl));
  }
}
