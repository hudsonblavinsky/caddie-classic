// Model Lab: upload a video, run the ball model on sampled frames, play it back with detections.
import { AuthError, detectFrame, fetchModels, getPasscode, setPasscode } from "./api.js";
import { drawOverlay, drawTimeline } from "./overlay.js";
import { FrameSampler } from "./sampler.js";
import { buildTracks, summarize } from "./tracker.js";

const MAX_FRAMES = 1200; // safety cap per run (credits)
const CONCURRENCY = 6;

const $ = (id) => document.getElementById(id);
const els = {
  drop: $("drop"),
  file: $("file"),
  setup: $("setup"),
  fileName: $("file-name"),
  model: $("model"),
  fps: $("fps"),
  estimate: $("estimate"),
  start: $("start"),
  cancel: $("cancel"),
  passRow: $("pass-row"),
  pass: $("pass"),
  player: $("player"),
  video: $("video"),
  overlay: $("overlay"),
  timeline: $("timeline"),
  progress: $("progress"),
  progressBar: $("progress-bar"),
  progressText: $("progress-text"),
  stats: $("stats"),
  conf: $("conf"),
  confValue: $("conf-value"),
  labels: $("labels"),
  download: $("download"),
  error: $("error"),
};

const state = {
  file: null,
  url: null,
  meta: null,
  samples: [],
  tracks: [],
  step: 0.1,
  model: "v2",
  minConfidence: 0.3,
  showLabels: true,
  trailS: 1.5,
  running: false,
  abort: null,
  apiMs: [],
  errors: 0,
};

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}

function fmt(n, d = 0) {
  return Number.isFinite(n) ? n.toFixed(d) : "—";
}

async function init() {
  try {
    const info = await fetchModels();
    els.model.innerHTML = info.models.map((m) => `<option value="${m.id}">${m.label}</option>`).join("");
    els.passRow.hidden = !info.passcodeRequired;
    els.pass.value = getPasscode();
    if (!info.configured) showError("The server isn't connected to Roboflow yet (missing API key).");
  } catch (e) {
    showError(e.message);
  }
}

function pickFile(file) {
  if (!file) return;
  if (!file.type.startsWith("video/") && !/\.(mov|mp4|m4v|webm)$/i.test(file.name)) {
    showError("That doesn't look like a video file.");
    return;
  }
  showError("");
  if (state.url) URL.revokeObjectURL(state.url);
  state.file = file;
  state.url = URL.createObjectURL(file);
  state.samples = [];
  state.tracks = [];
  els.fileName.textContent = file.name;
  els.video.src = state.url;
  els.video.onloadedmetadata = () => {
    state.meta = { width: els.video.videoWidth, height: els.video.videoHeight, duration: els.video.duration };
    updateEstimate();
    els.setup.hidden = false;
    els.player.hidden = false;
    els.download.hidden = true;
    renderStats();
    redraw();
  };
  els.video.onerror = () => showError("The browser can't play this video. Try exporting it as H.264 MP4 (iPhone: Settings → Camera → Formats → Most Compatible).");
}

function plannedTimes() {
  const fps = Number(els.fps.value);
  const step = 1 / fps;
  const dur = state.meta?.duration ?? 0;
  const times = [];
  for (let t = 0; t < dur - 1e-3 && times.length < MAX_FRAMES; t += step) times.push(Number(t.toFixed(4)));
  return { times, step, capped: dur / step > MAX_FRAMES };
}

function updateEstimate() {
  if (!state.meta) return;
  const { times, capped } = plannedTimes();
  const secs = Math.ceil((times.length * 0.35) / CONCURRENCY);
  els.estimate.textContent =
    `${fmt(state.meta.duration, 1)} s video · ${state.meta.width}×${state.meta.height} · ` +
    `${times.length} frames to check (~${secs < 60 ? `${secs} s` : `${Math.ceil(secs / 60)} min`})` +
    (capped ? ` · capped at the first ${MAX_FRAMES} frames` : "");
}

async function run() {
  if (state.running || !state.meta) return;
  showError("");
  setPasscode(els.pass.value.trim());
  const { times, step } = plannedTimes();
  state.step = step;
  state.model = els.model.value;
  state.samples = times.map((t) => ({ t, dets: null, error: null }));
  state.tracks = [];
  state.apiMs = [];
  state.errors = 0;
  state.running = true;
  state.abort = new AbortController();
  els.start.disabled = true;
  els.cancel.hidden = false;
  els.progress.hidden = false;
  els.download.hidden = true;

  const sampler = new FrameSampler(state.url, { maxWidth: 1280, quality: 0.85 });
  const passcode = els.pass.value.trim();
  let inFlight = 0;
  let finished = 0;
  let fatal = null;
  const wake = [];
  const waitSlot = () => (inFlight < CONCURRENCY ? Promise.resolve() : new Promise((r) => wake.push(r)));

  const onDone = () => {
    inFlight--;
    finished++;
    wake.shift()?.();
    progress(finished, times.length);
    if (finished % 10 === 0 || finished === times.length) {
      retrack();
      renderStats();
      redraw();
    }
  };

  try {
    await sampler.open();
    const inv = 1 / sampler.scale;
    const pending = [];
    for (let i = 0; i < times.length; i++) {
      if (fatal || state.abort.signal.aborted) break;
      await waitSlot();
      const image = await sampler.frameAt(times[i]);
      inFlight++;
      const sample = state.samples[i];
      pending.push(
        detectFrame({ image, model: state.model, t: sample.t, passcode, signal: state.abort.signal })
          .then((r) => {
            state.apiMs.push(r.ms);
            sample.dets = r.predictions.map((p) => ({
              x: p.x * inv,
              y: p.y * inv,
              width: p.width * inv,
              height: p.height * inv,
              confidence: p.confidence,
            }));
          })
          .catch((e) => {
            if (e.name === "AbortError") return;
            if (e instanceof AuthError) fatal = e;
            sample.error = e.message;
            state.errors++;
          })
          .finally(onDone),
      );
    }
    await Promise.all(pending);
  } catch (e) {
    fatal = e;
  } finally {
    sampler.close();
    state.running = false;
    els.start.disabled = false;
    els.cancel.hidden = true;
    retrack();
    renderStats();
    redraw();
    els.download.hidden = !state.samples.some((s) => s.dets);
  }
  if (fatal) {
    showError(fatal instanceof AuthError ? "Wrong passcode — check it and press Run again." : fatal.message);
    if (fatal instanceof AuthError) els.passRow.hidden = false;
  } else if (state.errors) {
    const firstErr = state.samples.find((s) => s.error)?.error;
    showError(`${state.errors} frame(s) failed${firstErr ? `: ${firstErr}` : ""}`);
  }
}

function retrack() {
  const diag = Math.hypot(state.meta.width, state.meta.height);
  state.tracks = buildTracks(state.samples, {
    gatePx: Math.max(40, 0.08 * diag),
    maxGapS: Math.max(0.35, state.step * 3),
    minConfidence: state.minConfidence,
  });
}

function progress(done, total) {
  const pct = total ? (done / total) * 100 : 0;
  els.progressBar.style.width = `${pct}%`;
  els.progressText.textContent = done === total ? `Done · ${total} frames checked` : `Checking frames… ${done} / ${total}`;
}

function renderStats() {
  const s = summarize(state.samples, state.minConfidence);
  const ms = state.apiMs.length ? state.apiMs.reduce((a, b) => a + b, 0) / state.apiMs.length : NaN;
  const moving = state.tracks.filter((t) => t.points.length >= 3).length;
  const rows = [
    ["Frames checked", `${s.processed} / ${s.total}`],
    ["Frames with a ball", s.processed ? `${s.framesWithBall} (${Math.round(s.pctWithBall * 100)}%)` : "—"],
    ["Average confidence", s.meanConfidence === null ? "—" : `${Math.round(s.meanConfidence * 100)}%`],
    ["Most balls in one frame", s.processed ? String(s.maxBalls) : "—"],
    ["Ball tracks (3+ frames)", s.processed ? String(moving) : "—"],
    ["Model time per frame", Number.isFinite(ms) ? `${fmt(ms)} ms (incl. network)` : "—"],
    ["Failed frames", String(state.errors)],
  ];
  els.stats.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
}

function redraw() {
  drawOverlay(els.overlay, els.video, state);
  drawTimeline(els.timeline, state.samples, state.meta?.duration ?? 0, els.video.currentTime, state.minConfidence);
}

function loop() {
  redraw();
  if (typeof els.video.requestVideoFrameCallback === "function") els.video.requestVideoFrameCallback(loop);
}

function downloadJson() {
  const out = {
    file: state.file?.name,
    model: state.model,
    video: state.meta,
    sampleStepS: state.step,
    samples: state.samples.map((s) => ({ t: s.t, detections: s.dets, error: s.error })),
    tracks: state.tracks,
  };
  const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.file?.name || "video").replace(/\.[^.]+$/, "")}-${state.model}-detections.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Wiring
els.drop.addEventListener("click", () => els.file.click());
els.file.addEventListener("change", () => pickFile(els.file.files?.[0]));
["dragenter", "dragover"].forEach((ev) =>
  els.drop.addEventListener(ev, (e) => {
    e.preventDefault();
    els.drop.classList.add("over");
  }),
);
["dragleave", "drop"].forEach((ev) => els.drop.addEventListener(ev, () => els.drop.classList.remove("over")));
els.drop.addEventListener("drop", (e) => {
  e.preventDefault();
  pickFile(e.dataTransfer?.files?.[0]);
});
els.fps.addEventListener("change", updateEstimate);
els.start.addEventListener("click", run);
els.cancel.addEventListener("click", () => state.abort?.abort());
els.conf.addEventListener("input", () => {
  state.minConfidence = Number(els.conf.value) / 100;
  els.confValue.textContent = `${els.conf.value}%`;
  if (state.meta) retrack();
  renderStats();
  redraw();
});
els.labels.addEventListener("change", () => {
  state.showLabels = els.labels.checked;
  redraw();
});
els.download.addEventListener("click", downloadJson);
els.timeline.addEventListener("click", (e) => {
  if (!state.meta) return;
  const r = els.timeline.getBoundingClientRect();
  els.video.currentTime = ((e.clientX - r.left) / r.width) * state.meta.duration;
});
els.video.addEventListener("seeked", redraw);
els.video.addEventListener("play", loop);
window.addEventListener("resize", redraw);
setInterval(() => {
  if (els.video.paused) redraw();
}, 250);

init();
