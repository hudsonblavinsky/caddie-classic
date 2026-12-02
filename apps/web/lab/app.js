// RoboGolf: a two-player putting game. A camera (webcam, phone stream or an uploaded video) watches
// the mat, a Roboflow ball model finds the ball, and the game scores how close each putt finishes.
import { detectFrame, fetchModels } from "./api.js";
import { computeRound, PUTTS_PER_PLAYER } from "./game/round.js";
import { GameRunner } from "./game/runner.js";
import { buildGameSetup, medianBallWidth, normBox } from "./game/setup.js";
import { feetInches } from "./game/units.js";
import { HardFrameLogger } from "./features/hardframes.js";
import { grabVideo } from "./features/post.js";
import { playFrameReplay, playVideoReplay } from "./features/replay.js";
import { drawOverlay, drawTimeline } from "./overlay.js";
import { LiveStream, listStreamJobs } from "./sources/live.js";
import { CONCURRENCY, LIVE_FPS, plannedTimes, processVideo, streamVideo } from "./sources/upload.js";
import { listCameras, WebcamSource } from "./sources/webcam.js";
import { buildTracks, nearestSampleIndex, summarize } from "./tracker.js";
import { FrameBuffer } from "./ui/framebuffer.js";
import { renderScorecard, showMessage, showPuttPopup, showWinnerPopup } from "./ui/scorecard.js";
import { clientToVideo, drawGame, drawRawDets, drawSetupMarks, drawSurface, prepareCanvas } from "./ui/stage.js";
import { buildSurfaceMap, stimpText } from "./game/surface.js";

const $ = (id) => document.getElementById(id);
const el = Object.fromEntries(
  [
    "tab-upload", "tab-webcam", "tab-live", "upload-card", "webcam-card", "live-card",
    "camera", "cam-model", "cam-start", "cam-stop", "cam-model-on", "cam-status", "cam-stats",
    "drop", "file", "upload-setup", "file-name", "model", "fps", "start", "play-live", "cancel", "estimate", "progress", "progress-bar",
    "progress-text", "job", "find-jobs", "connect", "disconnect", "live-status", "error",
    "stage-wrap", "video", "overlay", "setup-banner", "setup-step", "setup-cancel", "turn-badge", "stage-replay", "popup",
    "replay-layer", "replay-canvas", "replay-close", "timeline", "conf", "conf-value", "download", "stats",
    "scorecard", "redo", "count-holed", "replay", "new-round", "p1", "p2",
    "setup-status", "setup-start", "setup-clear", "learn-on", "learn-count", "surface-on", "surface-clear", "surface-status",
  ].map((id) => [id.replace(/-(\w)/g, (_, c) => c.toUpperCase()), $(id)]),
);

const PER_PLAYER = PUTTS_PER_PLAYER;
/** Seconds the winner stays up before a ball in the tee box starts the next round. */
const WINNER_HOLD_S = 4;

const state = {
  mode: "webcam",
  minConfidence: 0.5,
  // upload
  file: null,
  url: null,
  meta: null,
  samples: [],
  tracks: [],
  step: 0.1,
  model: "v3",
  processing: false,
  processed: false,
  abort: null,
  apiMs: [],
  errors: 0,
  // live sources
  live: null,
  webcam: null,
  liveDets: [],
  lastSourceT: 0,
  lastResultWall: 0,
  // setup
  setupInput: null,
  game: null, // { setup, runner }
  settingUp: false,
  setupPhase: null, // "hole" | "tee"
  setupBox: null,
  pendingHoleBox: null,
  dragFrom: null,
  // round
  overrides: {},
  roundFrom: 0,
  poppedIds: new Set(),
  winnerShownFor: null,
  lastRoundSig: "",
  overSince: null,
  seenResults: 0,
  lastPutt: null,
  replay: null,
  // estimated surface heat map, built from every putt since setup (or since "Clear map")
  surface: { on: true, runner: null, from: 0, key: "", map: null },
};

const frameBuffer = new FrameBuffer({ seconds: 12, fps: 8, width: 640 });
const hardFrames = new HardFrameLogger({
  onSent: (n) => {
    el.learnCount.textContent = String(n);
  },
});

const players = () => [el.p1.value.trim() || "Player 1", el.p2.value.trim() || "Player 2"];

function showError(msg) {
  el.error.textContent = msg || "";
  el.error.hidden = !msg;
}

// ---------- persistence ----------
const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k) || "null");
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  },
};
const setupKey = () => `robogolf-setup-${state.mode}`;
const savePrefs = () => store.set("robogolf-prefs", { p1: el.p1.value, p2: el.p2.value });

/** "Now" on the same clock as the detections (capture time), for each source. */
function sourceNow() {
  if (state.mode === "upload") return el.video.currentTime;
  if (state.mode === "webcam") return performance.now() / 1000;
  return state.lastSourceT + (performance.now() - state.lastResultWall) / 1000;
}

// ---------- init ----------
async function init() {
  const prefs = store.get("robogolf-prefs") || {};
  if (prefs.p1) el.p1.value = prefs.p1;
  if (prefs.p2) el.p2.value = prefs.p2;
  try {
    const info = await fetchModels();
    const options = info.models.map((m) => `<option value="${m.id}">${m.label}</option>`).join("");
    el.model.innerHTML = el.camModel.innerHTML = options;
    // v3 learned from straight putts too.
    if (info.models.some((m) => m.id === "v3")) el.model.value = el.camModel.value = "v3";
    if (!info.configured) showError("The server isn't connected to Roboflow yet (missing API key).");
  } catch (e) {
    showError(e.message);
  }
  setMode("webcam");
  requestAnimationFrame(frame);
}

// ---------- source tabs ----------
function setMode(mode) {
  if (state.mode === "live" && mode !== "live") disconnectLive();
  if (state.mode === "webcam" && mode !== "webcam") stopWebcam();
  state.mode = mode;
  for (const [m, tab] of [["upload", el.tabUpload], ["webcam", el.tabWebcam], ["live", el.tabLive]]) {
    tab.classList.toggle("active", mode === m);
    tab.setAttribute("aria-selected", String(mode === m));
  }
  el.uploadCard.hidden = mode !== "upload";
  el.webcamCard.hidden = mode !== "webcam";
  el.liveCard.hidden = mode !== "live";
  if (mode === "webcam") refreshCameras();
  el.timeline.hidden = mode !== "upload";
  el.stats.hidden = mode !== "upload";
  el.download.hidden = mode !== "upload" || !state.processed;
  el.video.controls = mode === "upload";
  if (mode === "upload" && state.url && !el.video.src) {
    el.video.srcObject = null;
    el.video.src = state.url;
  }
  el.stageWrap.hidden = mode === "upload" ? !state.meta : mode === "webcam" ? !state.webcam : !state.live;
  showError("");
  state.game = null;
  state.setupInput = store.get(setupKey());
  restoreSetup();
  resetRound();
}

// ---------- setup: drag the hole, then the tee ----------
const frameSize = () => ({ w: el.video.videoWidth, h: el.video.videoHeight });

function restoreSetup() {
  const c = state.setupInput;
  const { w, h } = frameSize();
  if (!c || !w) return updateSetupStatus();
  if (c.frameWidth !== w || c.frameHeight !== h) {
    state.game = null;
    return updateSetupStatus(`The saved setup was for a ${c.frameWidth}×${c.frameHeight} picture; this one is ${w}×${h}. Set it up again.`);
  }
  try {
    const setup = buildGameSetup(c);
    state.game = { setup, runner: new GameRunner(setup, { minConfidence: state.minConfidence }) };
    updateSetupStatus();
  } catch (e) {
    state.game = null;
    updateSetupStatus(e.message);
  }
}

function updateSetupStatus(msg) {
  if (msg) el.setupStatus.textContent = msg;
  else if (state.game)
    el.setupStatus.textContent =
      state.game.setup.scaleFrom === "ball"
        ? "Ready ✓ Distances use the golf ball as the ruler."
        : "Ready ✓ No ball was in view during setup, so distances use the hole's size. Set up again with a ball on the mat for better numbers.";
  else el.setupStatus.textContent = "Not set up yet. Drag a box around the hole, then around the tee.";
  updateSurfaceStatus();
}

/** Detections right now, to measure how big a ball looks (the ruler). */
function currentDets() {
  if (state.mode !== "upload") return state.liveDets;
  const i = nearestSampleIndex(state.samples, el.video.currentTime);
  return state.samples[i]?.dets ?? [];
}

function startSetup() {
  if (!el.video.videoWidth) {
    showError(state.mode === "upload" ? "Load a video first." : state.mode === "webcam" ? "Start the camera first." : "Connect to the stream first.");
    return;
  }
  showError("");
  if (state.mode === "upload") el.video.pause();
  state.settingUp = true;
  state.setupBox = null;
  state.pendingHoleBox = null;
  state.dragFrom = null;
  setSetupPhase("hole");
  el.overlay.classList.add("clickable");
  el.setupBanner.hidden = false;
}

function setSetupPhase(phase) {
  state.setupPhase = phase;
  el.setupStep.textContent =
    phase === "hole" ? "Step 1 of 2: drag a box around the hole" : "Step 2 of 2: drag a box around the tee, where players putt from";
}

function endSetup() {
  state.settingUp = false;
  state.setupPhase = null;
  state.dragFrom = null;
  el.overlay.classList.remove("clickable");
  el.setupBanner.hidden = true;
}

function onPointerDown(e) {
  if (!state.settingUp) return;
  state.dragFrom = clientToVideo(el.video, e.clientX, e.clientY);
  state.setupBox = { x0: state.dragFrom.x, y0: state.dragFrom.y, x1: state.dragFrom.x, y1: state.dragFrom.y };
  el.overlay.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e) {
  if (!state.dragFrom) return;
  const p = clientToVideo(el.video, e.clientX, e.clientY);
  state.setupBox = { x0: state.dragFrom.x, y0: state.dragFrom.y, x1: p.x, y1: p.y };
}

function onPointerUp() {
  if (!state.dragFrom) return;
  state.dragFrom = null;
  const b = normBox(state.setupBox);
  state.setupBox = null;
  if (b.x1 - b.x0 < 6 || b.y1 - b.y0 < 4) return; // a click, not a drag
  if (state.setupPhase === "hole") {
    state.pendingHoleBox = b;
    setSetupPhase("tee");
  } else finishSetup(state.pendingHoleBox, b);
}

/**
 * Ball size on screen, used as the ruler. If the model hasn't looked at this frame yet (an
 * uploaded video before Play live), check it once now.
 */
async function ballWidthNow() {
  const known = medianBallWidth(currentDets(), state.minConfidence);
  if (known || state.mode !== "upload") return known;
  try {
    const { image, scale } = grabVideo(el.video, 1280, 0.85);
    const r = await detectFrame({ image, model: el.model.value, t: el.video.currentTime });
    const dets = r.predictions.map((p) => ({ x: p.x / scale, y: p.y / scale, width: p.width / scale, height: p.height / scale, confidence: p.confidence }));
    return medianBallWidth(dets, state.minConfidence);
  } catch {
    return null;
  }
}

async function finishSetup(holeBox, teeBox) {
  const { w, h } = frameSize();
  const input = {
    frameWidth: w,
    frameHeight: h,
    holeBox,
    teeBox,
    ballWidthPx: await ballWidthNow(),
    // A ball that drops, is swallowed by a return, touches or bounces off the hole all count as made.
    holeType: "ramp",
  };
  endSetup();
  try {
    const setup = buildGameSetup(input);
    state.setupInput = input;
    store.set(setupKey(), input);
    state.game = { setup, runner: new GameRunner(setup, { minConfidence: state.minConfidence }) };
    updateSetupStatus();
    resetRound();
    showMessage(el.popup, "All set ✓ Put a ball in the tee box to start.");
  } catch (err) {
    showError(`Setup didn't work: ${err.message}`);
  }
}

// ---------- round ----------
/**
 * Turn flow, driven by the tee box:
 *   - A putt counts only if the ball was resting inside the tee box and rolls out of it.
 *   - Between putts the last ball stays labelled. A ball arriving in the tee box means the next
 *     player is up; anything outside the tee box (fetching balls) is ignored.
 *   - After 3 putts each the winner shows; the next ball in the tee box starts a new round.
 */
function resetRound() {
  state.overrides = {};
  state.roundFrom = state.game ? state.game.runner.results.length : 0;
  state.poppedIds = new Set();
  state.winnerShownFor = null;
  state.lastRoundSig = "";
  state.overSince = null;
  state.lastPutt = null;
  el.stageReplay.hidden = true;
  updateRound(true);
}

function startRound() {
  if (!state.game) {
    showMessage(el.popup, "Set up the hole and tee first (right).");
    return;
  }
  resetRound();
  showMessage(el.popup, `New round! ${players()[0]}, you're up.`);
}

function currentRound() {
  const results = state.game ? state.game.runner.results.slice(Math.min(state.roundFrom, state.game.runner.results.length)) : [];
  return { round: computeRound(results, state.overrides, { players: players(), puttsPerPlayer: PER_PLAYER, touchCounts: true }), results };
}

const ballInTee = () => (state.game?.runner.snapshot?.balls ?? []).some((b) => b.role === "ready");

function checkAutoNewRound() {
  const { round } = currentRound();
  if (!round.done) {
    state.overSince = null;
    return;
  }
  state.overSince ??= performance.now();
  if (performance.now() - state.overSince > WINNER_HOLD_S * 1000 && ballInTee()) startRound();
}

function logHardFrame(reason, puttId) {
  if (!el.learnOn.checked || !el.video.videoWidth) return;
  const { image } = grabVideo(el.video, 1280, 0.85);
  const model = state.mode === "webcam" ? el.camModel.value : el.model.value;
  hardFrames.log(`${reason}:${state.mode}:${puttId}`, { image, reason, model, mode: state.mode, puttId });
}

function updateRound(force = false) {
  if (state.game) {
    const res = state.game.runner.results;
    if (state.seenResults > res.length) state.seenResults = 0;
    for (const r of res.slice(state.seenResults)) if (r.outcome === "lost" && !r.touched) logHardFrame("putt_lost", r.id);
    state.seenResults = res.length;
  }
  const { round, results } = currentRound();
  const sig = JSON.stringify([results.map((r) => r.id), state.overrides, round.players]);
  if (!force && sig === state.lastRoundSig) return;
  state.lastRoundSig = sig;
  renderScorecard(el.scorecard, round, PER_PLAYER);
  el.redo.disabled = round.lastCountedId === null;
  el.countHoled.disabled = results.length === 0;

  for (const l of round.log) {
    if (state.poppedIds.has(l.id)) continue;
    state.poppedIds.add(l.id);
    const fresh = state.mode !== "upload" || (!el.video.paused && Math.abs(el.video.currentTime - l.result.endT) < 1.5);
    if (!fresh) continue;
    if (l.status === "counted") {
      showPuttPopup(el.popup, l.entry, round.players[l.entry.playerIdx], PER_PLAYER);
      state.lastPutt = l.result;
      el.replay.disabled = false;
      el.stageReplay.hidden = false;
    } else if (l.status === "lost") showMessage(el.popup, "Lost sight of the ball. That one doesn't count; putt again from the tee.");
  }
  if (round.done && state.winnerShownFor !== sig) {
    state.winnerShownFor = sig;
    setTimeout(() => showWinnerPopup(el.popup, currentRound().round), 4000);
  }
}

function updateTurnBadge() {
  const badge = el.turnBadge;
  if (!state.game || el.stageWrap.hidden || state.settingUp) {
    badge.hidden = true;
    return;
  }
  const { round } = currentRound();
  const name = round.next ? round.players[round.next.playerIdx] : "";
  let text;
  let cls = "";
  if (round.done) {
    const w = round.winner;
    text = `${w?.kind === "win" ? `${round.players[w.playerIdx]} wins!` : "It's a tie!"} Put a ball in the tee box to play again`;
    cls = "winner";
  } else if (state.game.runner.snapshot?.active) {
    text = `${name}: rolling…`;
    cls = "rolling";
  } else if (ballInTee()) {
    text = `${name}: putt when ready (${round.next.puttNo} of ${PER_PLAYER})`;
    cls = "armed";
  } else text = `${name}: put your ball in the tee box`;
  badge.textContent = text;
  badge.className = `turn-badge ${cls}`;
  badge.hidden = false;
}

/** The last counted putt stays labelled where it finished until the next one starts. */
function lastPuttLabel() {
  const { round } = currentRound();
  const last = [...round.log].reverse().find((l) => l.status === "counted");
  if (!last || state.game.runner.snapshot?.active) return null;
  const e = last.entry;
  return { rest: last.result.rest, text: e.holed ? "MADE!" : feetInches(e.distance), holed: e.holed };
}

async function replayLast() {
  const r = state.lastPutt;
  if (!r || !state.game) return;
  if (state.mode === "upload") {
    await playVideoReplay(el.video, r.startT - 1, r.endT + 0.6, 0.5);
    return;
  }
  const frames = frameBuffer.between(r.startT - 1, r.endT + 0.8);
  if (frames.length < 3) {
    showMessage(el.popup, "That putt is too old to replay (the last ~12 seconds are kept).");
    return;
  }
  el.replayLayer.hidden = false;
  state.replay?.stop();
  state.replay = playFrameReplay(el.replayCanvas, frames, state.game.setup, r);
  await state.replay.done;
  el.replayLayer.hidden = true;
  state.replay = null;
}

// ---------- upload source ----------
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
  state.abort?.abort();
  state.livePlay = null;
  state.samples = [];
  state.tracks = [];
  state.processed = false;
  el.fileName.textContent = file.name;
  el.video.srcObject = null;
  el.video.src = state.url;
  el.video.onloadedmetadata = () => {
    state.meta = { width: el.video.videoWidth, height: el.video.videoHeight, duration: el.video.duration };
    el.uploadSetup.hidden = false;
    el.stageWrap.hidden = false;
    el.download.hidden = true;
    updateEstimate();
    renderStats();
    restoreSetup();
    resetRound();
  };
  el.video.onerror = () =>
    showError("The browser can't play this video. Export it as H.264 MP4 (iPhone: Settings → Camera → Formats → Most Compatible).");
}

function updateEstimate() {
  if (!state.meta) return;
  const { times, capped } = plannedTimes(state.meta.duration, Number(el.fps.value));
  const secs = Math.ceil((times.length * 0.35) / CONCURRENCY);
  el.estimate.textContent =
    `${state.meta.duration.toFixed(1)} s · ${times.length} frames to check (about ${secs < 60 ? `${secs} s` : `${Math.ceil(secs / 60)} min`})` +
    (capped ? ` · only the first ${times.length} frames` : "");
}

/**
 * Play live: the video plays like a webcam feed while 30 frames a second are checked just ahead of
 * it. If the model falls behind, playback pauses for a moment to let it catch up.
 */
function playLive() {
  if (state.processing || !state.meta) return;
  el.video.pause();
  el.video.currentTime = 0;
  state.livePlay = { gated: true };
  if (state.game) {
    state.game.runner.reset();
    resetRound();
  }
  runModel({ live: true });
}

/** Time up to which every frame has been checked (Infinity once all are done). */
function checkedUpTo() {
  const s = state.samples.find((x) => x.dets === null && !x.error);
  if (s) return s.t;
  if (state.processing) return state.samples.length ? state.samples[state.samples.length - 1].t : 0;
  return Infinity;
}

/** Keep playback just behind the model during Play live. */
function gateLivePlay() {
  const lp = state.livePlay;
  if (!lp) return;
  const v = el.video;
  const ready = checkedUpTo();
  if (!v.paused && v.currentTime > ready - 0.05) {
    v.pause();
    lp.gated = true;
  } else if (lp.gated && v.paused && (ready === Infinity || ready - v.currentTime > 0.8)) {
    lp.gated = false;
    v.play().catch(() => {});
  }
  el.progressText.textContent =
    ready === Infinity ? "Live · all frames checked" : lp.gated ? "Live · catching up…" : `Live · checking ${LIVE_FPS} frames/s`;
}

async function runModel({ live = false } = {}) {
  if (state.processing || !state.meta) return;
  showError("");
  if (!live) state.livePlay = null;
  const { times, step } = live ? { times: [], step: 1 / LIVE_FPS } : plannedTimes(state.meta.duration, Number(el.fps.value));
  state.step = step;
  state.model = el.model.value;
  state.samples = times.map((t) => ({ t, dets: null, error: null }));
  state.tracks = [];
  state.processing = true;
  // Play live feeds the game as frames come back, so treat the video as processed from the start.
  state.processed = live;
  state.abort = new AbortController();
  el.start.disabled = true;
  el.playLive.disabled = true;
  el.cancel.hidden = false;
  el.progress.hidden = false;
  el.download.hidden = true;
  const run = live ? streamVideo : processVideo;
  const res = await run({
    url: state.url,
    samples: state.samples,
    model: state.model,
    signal: state.abort.signal,
    getPlayhead: () => el.video.currentTime,
    onProgress: (done, total) => {
      el.progressBar.style.width = `${(done / total) * 100}%`;
      if (!live) el.progressText.textContent = done === total ? `Done · ${total} frames checked` : `Checking frames… ${done} / ${total}`;
      if (done % 10 === 0) renderStats();
    },
  });
  state.processing = false;
  state.processed = state.samples.some((s) => s.dets);
  state.apiMs = res.apiMs;
  state.errors = res.errors;
  el.start.disabled = false;
  el.playLive.disabled = false;
  el.cancel.hidden = true;
  el.download.hidden = !state.processed;
  retrack();
  renderStats();
  if (live) {
    // Keep the round that was played live; just finish playback.
    if (state.livePlay?.gated && el.video.paused) el.video.play().catch(() => {});
    state.livePlay = null;
    el.progressBar.style.width = "100%";
    el.progressText.textContent = `Done · ${state.samples.length} frames checked live`;
    if (res.fatal) showError(res.fatal.message);
    else if (res.errors) showError(`${res.errors} frame(s) couldn't be checked and were skipped.`);
    return;
  }
  if (state.game) {
    state.game.runner.reset();
    resetRound();
  }
  if (res.fatal) showError(res.fatal.message);
  else if (res.errors) {
    const first = state.samples.find((s) => s.error)?.error;
    showError(`${res.errors} frame(s) failed${first ? `: ${first}` : ""}`);
  } else if (state.processed) {
    el.video.currentTime = 0;
    if (!state.game) showMessage(el.popup, "Done! Set up the hole and tee (right), then press play.");
  }
}

function retrack() {
  if (!state.meta) return;
  const diag = Math.hypot(state.meta.width, state.meta.height);
  state.tracks = buildTracks(state.samples, { gatePx: Math.max(40, 0.08 * diag), maxGapS: Math.max(0.35, state.step * 3), minConfidence: state.minConfidence });
}

function renderStats() {
  const s = summarize(state.samples, state.minConfidence);
  const ms = state.apiMs.length ? state.apiMs.reduce((a, b) => a + b, 0) / state.apiMs.length : NaN;
  const rows = [
    ["Frames checked", `${s.processed} / ${s.total}`],
    ["Frames with a ball", s.processed ? `${s.framesWithBall} (${Math.round(s.pctWithBall * 100)}%)` : "—"],
    ["How sure, on average", s.meanConfidence === null ? "—" : `${Math.round(s.meanConfidence * 100)}%`],
    ["Time per frame", Number.isFinite(ms) ? `${Math.round(ms)} ms` : "—"],
  ];
  el.stats.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
}

function downloadJson() {
  const out = {
    file: state.file?.name,
    model: state.model,
    video: state.meta,
    sampleStepS: state.step,
    setup: state.setupInput,
    samples: state.samples.map((s) => ({ t: s.t, detections: s.dets, error: s.error })),
    putts: state.game?.runner.results ?? [],
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.download = `${(state.file?.name || "video").replace(/\.[^.]+$/, "")}-${state.model}-detections.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- webcam source ----------
async function refreshCameras() {
  try {
    const cams = await listCameras();
    const current = el.camera.value;
    el.camera.innerHTML =
      `<option value="">Default camera</option>` + cams.filter((c) => c.id).map((c) => `<option value="${c.id}">${c.label}</option>`).join("");
    if (cams.some((c) => c.id === current)) el.camera.value = current;
  } catch {
    /* keep the default option */
  }
}

function setStatus(node, text, level = "") {
  node.textContent = text;
  node.className = `status ${level}`;
}

/** Detections from a live source (webcam or stream) feed the game as they arrive. */
function onLiveDetections(t, dets) {
  state.liveDets = dets;
  state.lastSourceT = t;
  state.lastResultWall = performance.now();
  if (state.game && !state.settingUp) {
    state.game.runner.push(t, dets);
    updateRound();
  }
}

async function startWebcam() {
  showError("");
  if (!navigator.mediaDevices?.getUserMedia) {
    showError("This browser can't use the camera here. Try Chrome or Safari.");
    return;
  }
  stopWebcam();
  el.stageWrap.hidden = false;
  el.video.controls = false;
  state.webcam = new WebcamSource({
    video: el.video,
    model: el.camModel.value || "v3",
    onStatus: (text, level) => setStatus(el.camStatus, text, level),
    onStats: ({ fps, lagS }) => {
      el.camStats.textContent = state.webcam?.modelOn ? `· checking ${fps.toFixed(1)} frames/s, ${lagS.toFixed(1)} s behind` : "";
    },
    onDetections: ({ t, dets }) => onLiveDetections(t, dets),
  });
  state.webcam.setModelOn(el.camModelOn.checked);
  try {
    await state.webcam.start(el.camera.value || undefined);
    el.camStart.hidden = true;
    el.camStop.hidden = false;
    await refreshCameras();
    restoreSetup();
    updateRound(true);
  } catch (e) {
    showError(e.name === "NotAllowedError" ? "Camera permission was blocked. Allow the camera for this site, then try again." : `Couldn't start the camera: ${e.message}`);
    stopWebcam();
  }
}

function stopWebcam() {
  frameBuffer.clear();
  state.webcam?.stop();
  state.webcam = null;
  state.liveDets = [];
  el.camStart.hidden = false;
  el.camStop.hidden = true;
  el.camStats.textContent = "";
  setStatus(el.camStatus, "Camera off");
}

// ---------- phone stream source ----------
async function findJobs() {
  showError("");
  el.findJobs.disabled = true;
  try {
    const jobs = await listStreamJobs();
    const running = jobs.filter((j) => !/stop|cancel|fail|complete|ended/i.test(j.status));
    const list = running.length ? running : jobs;
    el.job.innerHTML = list.length
      ? list.map((j) => `<option value="${j.id}">${[j.source, j.workflow].filter(Boolean).join(" · ") || j.id} (${j.status})</option>`).join("")
      : `<option value="">No streams found. Start one in Roboflow first</option>`;
    const putt = list.find((j) => /putt/i.test(String(j.workflow)));
    if (putt) el.job.value = putt.id;
  } catch (e) {
    showError(`Couldn't list streams: ${e.message}`);
  } finally {
    el.findJobs.disabled = false;
  }
}

async function connectLive() {
  const jobId = el.job.value;
  if (!jobId) {
    showError('Press "Find streams" and pick your camera first.');
    return;
  }
  showError("");
  disconnectLive();
  el.video.removeAttribute("src");
  el.video.load();
  el.stageWrap.hidden = false;
  el.connect.hidden = true;
  el.disconnect.hidden = false;
  el.video.onloadedmetadata = () => {
    restoreSetup();
    updateRound(true);
  };
  state.live = new LiveStream({
    jobId,
    video: el.video,
    imageOutput: "annotated",
    ballOutput: "ball",
    onStatus: (text, level) => setStatus(el.liveStatus, text, level),
    onDetections: (r) => {
      const vw = el.video.videoWidth;
      const k = r.imageWidth && vw ? vw / r.imageWidth : 1;
      const dets = k === 1 ? r.dets : r.dets.map((d) => ({ x: d.x * k, y: d.y * k, width: d.width * k, height: d.height * k, confidence: d.confidence }));
      onLiveDetections(r.t, dets);
    },
  });
  try {
    await state.live.start();
  } catch (e) {
    setStatus(el.liveStatus, e.message, "bad");
  }
}

function disconnectLive() {
  state.live?.stop();
  state.live = null;
  state.liveDets = [];
  el.connect.hidden = false;
  el.disconnect.hidden = true;
  setStatus(el.liveStatus, "Not connected");
}

// ---------- surface heat map ----------
/** The heat map for the current game, rebuilt only when new putts have finished. */
function currentSurface() {
  const sf = state.surface;
  const runner = state.game?.runner;
  if (!runner) return null;
  if (sf.runner !== runner) Object.assign(sf, { runner, from: 0, key: "" });
  const res = runner.results;
  if (sf.from > res.length) sf.from = 0; // the runner was reset (scrubbing back, new video)
  const key = `${sf.from}:${res.length}`;
  if (key !== sf.key) {
    sf.key = key;
    sf.map = buildSurfaceMap(res.slice(sf.from), state.game.setup.hole);
    updateSurfaceStatus();
  }
  return sf.map;
}

function updateSurfaceStatus() {
  const m = state.surface.map;
  if (!state.game) el.surfaceStatus.textContent = "Set up the hole and tee first.";
  else if (!m || !m.cells.length) el.surfaceStatus.textContent = "No putts measured yet. The map fills in as balls roll.";
  else {
    const f = stimpText;
    el.surfaceStatus.textContent = `${m.putts} putt${m.putts === 1 ? "" : "s"} measured. Average Stimp ≈ ${f(m.medianDecel)} (fastest patches ≈ ${f(m.fastDecel)}, slowest ≈ ${f(m.slowDecel)}).`;
  }
}

// ---------- render loop ----------
function frame() {
  requestAnimationFrame(frame);
  if (el.stageWrap.hidden) return;
  const video = el.video;

  if (state.mode === "upload") gateLivePlay();
  if (state.mode === "upload" && state.game && state.processed) {
    state.game.runner.replayTo(state.samples, video.currentTime);
    updateRound();
  }

  if (state.settingUp) {
    const ctx = prepareCanvas(el.overlay, video);
    drawSetupMarks(ctx, video, { box: state.setupBox, hole: state.pendingHoleBox });
  } else if (state.game) {
    const ctx = prepareCanvas(el.overlay, video);
    const surface = currentSurface();
    if (state.surface.on) drawSurface(ctx, video, state.game.setup, surface);
    drawGame(ctx, video, state.game.setup, state.game.runner.snapshot, lastPuttLabel());
  } else if (state.mode === "upload") {
    drawOverlay(el.overlay, video, { samples: state.samples, tracks: state.tracks, step: state.step, minConfidence: state.minConfidence, trailS: 1.5, showLabels: true });
  } else {
    drawRawDets(prepareCanvas(el.overlay, video), video, state.liveDets, state.minConfidence);
  }
  updateTurnBadge();

  const live = state.mode !== "upload" && (state.webcam || state.live) && video.videoWidth;
  if (live) frameBuffer.maybeCapture(video, sourceNow());
  if (state.game && !state.settingUp) checkAutoNewRound();
  // Auto-learning: the putted ball has been out of sight for a moment mid-roll.
  const a = state.game?.runner.snapshot?.active;
  if (a && live && state.lastSourceT - (a.trail[a.trail.length - 1]?.t ?? 0) > 0.3) logHardFrame("ball_lost", `t${Math.round((a.trail[0]?.t ?? 0) * 10)}`);
  if (state.mode === "upload" && state.meta) drawTimeline(el.timeline, state.samples, state.meta.duration, video.currentTime, state.minConfidence);
}

// ---------- wiring ----------
el.tabUpload.addEventListener("click", () => setMode("upload"));
el.tabWebcam.addEventListener("click", () => setMode("webcam"));
el.tabLive.addEventListener("click", () => setMode("live"));
el.camStart.addEventListener("click", startWebcam);
el.camStop.addEventListener("click", () => {
  stopWebcam();
  el.stageWrap.hidden = true;
});
el.camModel.addEventListener("change", () => state.webcam?.setModel(el.camModel.value));
el.camModelOn.addEventListener("change", () => {
  state.webcam?.setModelOn(el.camModelOn.checked);
  if (!el.camModelOn.checked) state.liveDets = [];
});
el.camera.addEventListener("change", () => state.webcam && startWebcam());
el.drop.addEventListener("click", () => el.file.click());
el.file.addEventListener("change", () => pickFile(el.file.files?.[0]));
["dragenter", "dragover"].forEach((ev) =>
  el.drop.addEventListener(ev, (e) => {
    e.preventDefault();
    el.drop.classList.add("over");
  }),
);
["dragleave", "drop"].forEach((ev) => el.drop.addEventListener(ev, () => el.drop.classList.remove("over")));
el.drop.addEventListener("drop", (e) => {
  e.preventDefault();
  pickFile(e.dataTransfer?.files?.[0]);
});
el.fps.addEventListener("change", updateEstimate);
el.start.addEventListener("click", () => runModel());
el.playLive.addEventListener("click", playLive);
el.cancel.addEventListener("click", () => state.abort?.abort());
el.download.addEventListener("click", downloadJson);
el.findJobs.addEventListener("click", findJobs);
el.connect.addEventListener("click", connectLive);
el.disconnect.addEventListener("click", disconnectLive);
el.conf.addEventListener("input", () => {
  state.minConfidence = Number(el.conf.value) / 100;
  el.confValue.textContent = `${el.conf.value}%`;
  retrack();
  renderStats();
  if (state.game) {
    state.game.runner.setMinConfidence(state.minConfidence);
    if (state.mode === "upload") {
      state.game.runner.reset();
      state.lastRoundSig = "";
    }
  }
});
el.timeline.addEventListener("click", (e) => {
  if (!state.meta) return;
  const r = el.timeline.getBoundingClientRect();
  el.video.currentTime = ((e.clientX - r.left) / r.width) * state.meta.duration;
});
el.overlay.addEventListener("pointerdown", onPointerDown);
el.overlay.addEventListener("pointermove", onPointerMove);
el.overlay.addEventListener("pointerup", onPointerUp);
el.setupStart.addEventListener("click", startSetup);
el.setupCancel.addEventListener("click", endSetup);
el.setupClear.addEventListener("click", () => {
  state.setupInput = null;
  state.game = null;
  store.set(setupKey(), null);
  updateSetupStatus();
  resetRound();
});
el.replay.addEventListener("click", replayLast);
el.surfaceOn.checked = store.get("robogolf-surface-on") ?? true;
state.surface.on = el.surfaceOn.checked;
el.surfaceOn.addEventListener("change", () => {
  state.surface.on = el.surfaceOn.checked;
  store.set("robogolf-surface-on", state.surface.on);
});
el.surfaceClear.addEventListener("click", () => {
  state.surface.from = state.game?.runner.results.length ?? 0;
  state.surface.key = "";
  currentSurface();
  updateSurfaceStatus();
});
el.stageReplay.addEventListener("click", replayLast);
el.replayClose.addEventListener("click", () => {
  state.replay?.stop();
  el.replayLayer.hidden = true;
});
el.learnOn.addEventListener("change", () => {
  hardFrames.enabled = el.learnOn.checked;
});
el.redo.addEventListener("click", () => {
  const { round } = currentRound();
  if (round.lastCountedId === null) return;
  // Doesn't count; the same player goes again with their next ball from the tee.
  state.overrides = { ...state.overrides, [round.lastCountedId]: "void" };
  updateRound(true);
});
el.countHoled.addEventListener("click", () => {
  const { results } = currentRound();
  const last = [...results].reverse().find((r) => state.overrides[r.id] !== "void");
  if (!last) return;
  state.overrides = { ...state.overrides, [last.id]: "holed" };
  updateRound(true);
});
el.newRound.addEventListener("click", startRound);
[el.p1, el.p2].forEach((i) =>
  i.addEventListener("input", () => {
    savePrefs();
    updateRound(true);
  }),
);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.settingUp) endSetup();
});

init();
