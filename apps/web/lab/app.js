// The Caddie Classic web app: upload a video or connect a live Roboflow stream, set up the hole,
// and play a two-player closest-to-the-hole round with a live scorecard.
import { fetchModels, findHoles, getPasscode, setPasscode } from "./api.js";
import { computeRound, PUTTS_PER_PLAYER } from "./game/round.js";
import { GameRunner } from "./game/runner.js";
import { buildGameSetup, footprintOf, medianBallWidth, normBox, pickHole } from "./game/setup.js";
import { GestureWatcher } from "./features/gesture.js";
import { HardFrameLogger } from "./features/hardframes.js";
import { grabVideo } from "./features/post.js";
import { playFrameReplay, playVideoReplay } from "./features/replay.js";
import { runStrokeAnalysis } from "./features/strokeRunner.js";
import { FrameSampler } from "./sampler.js";
import { FrameBuffer } from "./ui/framebuffer.js";
import { drawOverlay, drawTimeline } from "./overlay.js";
import { LiveStream, listStreamJobs } from "./sources/live.js";
import { plannedTimes, processVideo, CONCURRENCY } from "./sources/upload.js";
import { listCameras, WebcamSource } from "./sources/webcam.js";
import { renderScorecard, showMessage, showPuttPopup, showWinnerPopup } from "./ui/scorecard.js";
import { feetInches } from "./game/units.js";
import { clientToVideo, drawGame, drawRawDets, drawSetupMarks, prepareCanvas } from "./ui/stage.js";
import { buildTracks, nearestSampleIndex, summarize } from "./tracker.js";

const $ = (id) => document.getElementById(id);
const el = Object.fromEntries(
  [
    "tab-upload", "tab-live", "tab-webcam", "webcam-card", "camera", "cam-model", "cam-start", "cam-stop", "cam-model-on",
    "cam-status", "cam-stats", "pass-row", "pass", "upload-card", "live-card", "drop", "file", "upload-setup", "file-name",
    "model", "fps", "start", "cancel", "estimate", "progress", "progress-bar", "progress-text", "job", "find-jobs",
    "connect", "disconnect", "live-status", "error", "stage-wrap", "stage", "video", "overlay", "setup-banner",
    "setup-step", "setup-manual", "setup-cancel", "setup-draw", "turn-badge", "start-turn", "stage-replay",
    "replay", "replay-layer", "replay-canvas", "replay-close", "stroke-on", "stroke", "learn-on", "learn-count", "popup", "timeline", "conf", "conf-value", "download", "stats",
    "scorecard", "redo", "count-holed", "new-round", "p1", "p2", "setup-status", "hole-type",
    "setup-start", "setup-clear",
  ].map((id) => [id.replace(/-(\w)/g, (_, c) => c.toUpperCase()), $(id)]),
);

const state = {
  mode: "upload",
  minConfidence: 0.5,
  // upload
  file: null,
  url: null,
  meta: null,
  samples: [],
  tracks: [],
  step: 0.1,
  model: "v2",
  processing: false,
  processed: false,
  abort: null,
  apiMs: [],
  errors: 0,
  // live
  live: null,
  webcam: null,
  liveDets: [],
  // game
  setupClicks: null,
  game: null, // { setup, runner }
  settingUp: false,
  setupPhase: null, // "click" | "finding" | "drag"
  setupClick: null,
  setupBox: null,
  dragFrom: null,
  turn: { seen: 0, lastSourceT: 0, lastResultWall: 0, overSince: null },
  pendingHoleBox: null,
  strokes: {}, // puttId → analysis | "pending"
  lastPutt: null, // last counted putt result, for replay
  replay: null,
  overrides: {},
  roundFrom: 0,
  poppedIds: new Set(),
  winnerShownFor: null,
  lastRoundSig: "",
};

const perPlayer = PUTTS_PER_PLAYER;
const frameBuffer = new FrameBuffer({ seconds: 12, fps: 8, width: 640 });
const gesture = new GestureWatcher({
  video: el.video,
  passcode: () => passcode(),
  onThumbsUp: () => startRound("thumbs"),
});
const hardFrames = new HardFrameLogger({
  passcode: () => passcode(),
  onSent: (n) => {
    el.learnCount.textContent = String(n);
  },
});

/** "Now" on the same clock as the detections (capture time), for each source. */
function sourceNow() {
  if (state.mode === "upload") return el.video.currentTime;
  if (state.mode === "webcam") return performance.now() / 1000;
  return state.turn.lastSourceT + (performance.now() - state.turn.lastResultWall) / 1000;
}

function logHardFrame(reason, puttId) {
  if (!el.learnOn.checked || !el.video.videoWidth) return;
  const { image } = grabVideo(el.video, 1280, 0.85);
  const model = state.mode === "webcam" ? el.camModel.value : el.model.value;
  hardFrames.log(`${reason}:${state.mode}:${puttId}`, { image, reason, model, mode: state.mode, puttId });
}
const passcode = () => el.pass.value.trim();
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
const setupKey = () => `caddie-setup-${state.mode}`;

// ---------- init ----------
async function init() {
  el.pass.value = getPasscode();
  const prefs = store.get("caddie-prefs") || {};
  if (prefs.holeType) el.holeType.value = prefs.holeType;
  if (prefs.p1) el.p1.value = prefs.p1;
  if (prefs.p2) el.p2.value = prefs.p2;
  try {
    const info = await fetchModels();
    el.model.innerHTML = info.models.map((m) => `<option value="${m.id}">${m.label}</option>`).join("");
    el.camModel.innerHTML = el.model.innerHTML;
    // v3 learned from straight putts, the booth's main setup.
    if (info.models.some((m) => m.id === "v3")) el.model.value = el.camModel.value = "v3";
    el.passRow.hidden = !info.passcodeRequired;
    if (!info.configured) showError("The server isn't connected to Roboflow yet (missing API key).");
  } catch (e) {
    showError(e.message);
  }
  setMode("upload");
  requestAnimationFrame(frame);
}

function savePrefs() {
  store.set("caddie-prefs", { holeType: el.holeType.value, p1: el.p1.value, p2: el.p2.value });
  setPasscode(passcode());
}

// ---------- mode ----------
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
  state.setupClicks = store.get(setupKey());
  tryRestoreSetup();
  resetRound();
}

// ---------- hole setup ----------
function frameSize() {
  return { w: el.video.videoWidth, h: el.video.videoHeight };
}

function tryRestoreSetup() {
  const c = state.setupClicks;
  const { w, h } = frameSize();
  if (!c || !w) {
    updateSetupStatus();
    return;
  }
  if (c.frameWidth !== w || c.frameHeight !== h) {
    state.game = null;
    updateSetupStatus(`Saved setup was for a ${c.frameWidth}×${c.frameHeight} picture; this one is ${w}×${h}. Set up the hole again.`);
    return;
  }
  if (!c.teeBox) {
    state.game = null;
    updateSetupStatus("Set up again: there's now a tee box step (where players putt from).");
    return;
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
  else if (state.game) {
    el.setupStatus.textContent =
      state.game.setup.scaleFrom === "ball"
        ? "Hole set ✓ Measuring with the golf ball as the ruler."
        : "Hole set ✓ No ball was in view, so distances use the hole's size as the ruler. Pick the hole again with a ball on the mat for better numbers.";
  } else el.setupStatus.textContent = "Not set up yet. Until you pick the hole, the page only finds balls.";
}

/** Detections at the current moment, for measuring the ball's size during setup. */
function currentDets() {
  if (state.mode !== "upload") return state.liveDets;
  const i = nearestSampleIndex(state.samples, el.video.currentTime);
  return state.samples[i]?.dets ?? [];
}

function grabFrame() {
  const v = el.video;
  const scale = Math.min(1, 1280 / v.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * scale);
  c.height = Math.round(v.videoHeight * scale);
  c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  return { image: url.slice(url.indexOf(",") + 1), scale };
}

function startSetup(manual = false) {
  if (!el.video.videoWidth) {
    showError(state.mode === "upload" ? "Load a video first." : state.mode === "webcam" ? "Start the camera first." : "Connect to the live camera first.");
    return;
  }
  showError("");
  savePrefs();
  if (state.mode === "upload") el.video.pause();
  state.settingUp = true;
  state.setupClick = null;
  state.setupBox = null;
  state.dragFrom = null;
  state.pendingHoleBox = null;
  setSetupPhase(manual ? "drag" : "click");
  el.overlay.classList.add("clickable");
  el.setupBanner.hidden = false;
}

function setSetupPhase(phase, text) {
  state.setupPhase = phase;
  el.setupStep.textContent =
    text ??
    (phase === "click"
      ? el.holeType.value === "target" ? "Step 1 of 2: click the target (e.g. the can)" : "Step 1 of 2: click the hole"
      : phase === "finding"
        ? "Looking for it…"
        : phase === "tee"
          ? "Step 2 of 2: drag a box around the TEE, where players putt from"
          : el.holeType.value === "target" ? "Step 1 of 2: drag a box around the base of the target" : "Step 1 of 2: drag a box around the hole");
  el.setupManual.hidden = phase !== "click";
}

function endSetup() {
  state.settingUp = false;
  state.setupPhase = null;
  el.overlay.classList.remove("clickable");
  el.setupBanner.hidden = true;
}

async function onSetupClick(e) {
  if (!state.settingUp || state.setupPhase !== "click") return;
  const p = clientToVideo(el.video, e.clientX, e.clientY);
  const { w, h } = frameSize();
  if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) return;
  state.setupClick = p;
  setSetupPhase("finding");
  try {
    const { image, scale } = grabFrame();
    const preds = (await findHoles({ image, passcode: passcode() })).map((q) => ({
      ...q,
      x: q.x / scale,
      y: q.y / scale,
      width: q.width / scale,
      height: q.height / scale,
    }));
    const found = pickHole(preds, p, w, h);
    const box = found && el.holeType.value === "target" ? footprintOf(found) : found;
    if (box) {
      targetChosen(box);
      return;
    }
    setSetupPhase("drag", "Couldn't spot it automatically. Drag a box around the hole");
  } catch (err) {
    setSetupPhase("drag", `Couldn't check (${err.message}). Drag a box around the hole`);
  }
}

function onSetupPointerDown(e) {
  if (!state.settingUp || (state.setupPhase !== "drag" && state.setupPhase !== "tee")) return;
  state.dragFrom = clientToVideo(el.video, e.clientX, e.clientY);
  state.setupBox = { x0: state.dragFrom.x, y0: state.dragFrom.y, x1: state.dragFrom.x, y1: state.dragFrom.y };
  el.overlay.setPointerCapture?.(e.pointerId);
}

function onSetupPointerMove(e) {
  if (!state.dragFrom) return;
  const p = clientToVideo(el.video, e.clientX, e.clientY);
  state.setupBox = { x0: state.dragFrom.x, y0: state.dragFrom.y, x1: p.x, y1: p.y };
}

function onSetupPointerUp() {
  if (!state.dragFrom) return;
  state.dragFrom = null;
  const b = normBox(state.setupBox);
  if (b.x1 - b.x0 < 6 || b.y1 - b.y0 < 4) return; // a click, not a drag
  if (state.setupPhase === "tee") finishSetup(state.pendingHoleBox, b);
  else targetChosen(b);
}

/** Step 1 done: keep the target outline on screen and ask for the tee box. */
function targetChosen(box) {
  state.pendingHoleBox = box;
  state.setupBox = null;
  setSetupPhase("tee");
}

function finishSetup(box, teeBox) {
  const { w, h } = frameSize();
  const input = {
    frameWidth: w,
    frameHeight: h,
    holeBox: box,
    teeBox,
    ballWidthPx: medianBallWidth(currentDets(), state.minConfidence),
    holeType: el.holeType.value,
  };
  endSetup();
  try {
    const setup = buildGameSetup(input);
    state.setupClicks = input;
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
const manualTurns = () => state.mode !== "upload";
/** Seconds the winner stays up before a ball in the tee box starts the next round. */
const WINNER_HOLD_S = 4;

/**
 * Turn flow, driven by the tee box (all modes):
 *   - A putt counts only if the ball was resting inside the tee box and rolls out of it.
 *   - Between putts the last ball stays labelled. A ball arriving in the tee box means the next
 *     player is up; anything happening outside the tee box (fetching balls) is ignored.
 *   - After 3 putts each the winner shows; the next ball in the tee box starts a new round.
 */
function resetRound() {
  state.overrides = {};
  state.roundFrom = state.game ? state.game.runner.results.length : 0;
  state.poppedIds = new Set();
  state.winnerShownFor = null;
  state.lastRoundSig = "";
  state.turn.overSince = null;
  state.lastPutt = null;
  updateRound(true);
}

function startRound(via = "button") {
  if (!state.game) {
    showMessage(el.popup, "Set up the target and tee box first (Hole setup, right).");
    return;
  }
  resetRound();
  showMessage(el.popup, `New round! ${players()[0]}, you're up.`);
  void via;
}

function currentRound() {
  const results = state.game ? state.game.runner.results.slice(Math.min(state.roundFrom, state.game.runner.results.length)) : [];
  return {
    round: computeRound(results, state.overrides, { players: players(), puttsPerPlayer: perPlayer, touchCounts: el.holeType.value === "target" }),
    results,
  };
}

/** Log putts the tracker lost, for retraining. */
function acceptNewResults() {
  if (!state.game) return;
  const res = state.game.runner.results;
  if (state.turn.seen > res.length) state.turn.seen = 0;
  for (const r of res.slice(state.turn.seen)) if (r.outcome === "lost" && !r.touched) logHardFrame("putt_lost", r.id);
  state.turn.seen = res.length;
}

/** Is there a ball sitting in the tee box right now? */
const ballInTee = () => (state.game?.runner.snapshot?.balls ?? []).some((b) => b.role === "ready");

/** Round over + winner shown long enough + a ball placed in the tee → new round. */
function checkAutoNewRound() {
  const { round } = currentRound();
  if (!round.done) {
    state.turn.overSince = null;
    return;
  }
  state.turn.overSince ??= performance.now();
  if (performance.now() - state.turn.overSince > WINNER_HOLD_S * 1000 && ballInTee()) startRound("tee");
}

function renderStroke(puttId, who) {
  const a = state.strokes[puttId];
  if (!a) return;
  if (a === "pending") {
    el.stroke.innerHTML = `<p class="hint">Checking ${who}'s stroke…</p>`;
    return;
  }
  const facts = [
    a.tempo !== null ? `Tempo ${a.tempo.toFixed(1)} : 1 (back ${a.backswingS.toFixed(2)} s, through ${a.forwardS.toFixed(2)} s)` : null,
    a.headMoveIn !== null ? `Head moved ${a.headMoveIn.toFixed(1)} in` : null,
  ].filter(Boolean);
  el.stroke.innerHTML = `<strong>${who}</strong><ul>${a.tips.map((t) => `<li>${t}</li>`).join("")}</ul>
    <p class="meta">${facts.join(" · ")}${facts.length ? " · " : ""}${a.framesUsed} frames checked</p>`;
}

async function analyzeStrokeFor(result, who) {
  if (!el.strokeOn.checked || state.strokes[result.id]) return;
  state.strokes[result.id] = "pending";
  renderStroke(result.id, who);
  try {
    let frames;
    if (state.mode === "upload") {
      const sampler = new FrameSampler(state.url, { maxWidth: 960, quality: 0.8 });
      await sampler.open();
      frames = [];
      for (let t = Math.max(0, result.startT - 2.2); t <= result.startT + 0.25; t += 0.22) frames.push({ t, image: await sampler.frameAt(t) });
      sampler.close();
    } else {
      frames = frameBuffer.between(result.startT - 2.4, result.startT + 0.3);
    }
    state.strokes[result.id] = await runStrokeAnalysis(frames, result.startT, passcode());
  } catch (e) {
    state.strokes[result.id] = { tips: [`Stroke check failed: ${e.message}`], tempo: null, headMoveIn: null, framesUsed: 0 };
  }
  renderStroke(result.id, who);
}

function updateTurnBadge() {
  const badge = el.turnBadge;
  el.startTurn.hidden = true;
  if (!state.game || el.stageWrap.hidden) {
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
  } else if (state.game.runner.snapshot?.active) {
    text = `${name}: rolling…`;
    cls = "rolling";
  } else if (ballInTee()) {
    text = `${name}: putt when ready (${round.next.puttNo} of ${perPlayer})`;
    cls = "armed";
  } else text = `${name}: put your ball in the tee box`;
  badge.textContent = text;
  badge.className = `turn-badge ${cls}`;
  badge.hidden = false;
}

function updateRound(force = false) {
  acceptNewResults();
  const { round, results } = currentRound();
  const sig = JSON.stringify([results.map((r) => r.id), state.overrides, round.players]);
  if (!force && sig === state.lastRoundSig) return;
  state.lastRoundSig = sig;
  renderScorecard(el.scorecard, round, perPlayer);
  el.redo.disabled = round.lastCountedId === null;
  el.countHoled.disabled = results.length === 0;

  // Pop-ups for newly finished putts
  for (const l of round.log) {
    if (state.poppedIds.has(l.id)) continue;
    state.poppedIds.add(l.id);
    const fresh = state.mode !== "upload" || (!el.video.paused && Math.abs(el.video.currentTime - l.result.endT) < 1.5);
    if (!fresh) continue;
    if (l.status === "counted") {
      showPuttPopup(el.popup, l.entry, round.players[l.entry.playerIdx], perPlayer, el.holeType.value === "target");
      state.lastPutt = l.result;
      el.replay.disabled = false;
      el.stageReplay.hidden = false;
      analyzeStrokeFor(l.result, round.players[l.entry.playerIdx]);
    }
    else if (l.status === "lost") showMessage(el.popup, "Lost sight of the ball. That one doesn't count; putt again from the tee.");
  }
  if (round.done && state.winnerShownFor !== sig) {
    state.winnerShownFor = sig;
    setTimeout(() => showWinnerPopup(el.popup, currentRound().round), 4000);
  }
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
    tryRestoreSetup();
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
    `${state.meta.duration.toFixed(1)} s · ${state.meta.width}×${state.meta.height} · ${times.length} frames to check ` +
    `(about ${secs < 60 ? `${secs} s` : `${Math.ceil(secs / 60)} min`})` +
    (capped ? ` · only the first ${times.length} frames` : "");
}

async function runModel() {
  if (state.processing || !state.meta) return;
  showError("");
  savePrefs();
  const { times, step } = plannedTimes(state.meta.duration, Number(el.fps.value));
  state.step = step;
  state.model = el.model.value;
  state.samples = times.map((t) => ({ t, dets: null, error: null }));
  state.tracks = [];
  state.processing = true;
  state.processed = false;
  state.abort = new AbortController();
  el.start.disabled = true;
  el.cancel.hidden = false;
  el.progress.hidden = false;
  el.download.hidden = true;
  const res = await processVideo({
    url: state.url,
    samples: state.samples,
    model: state.model,
    passcode: passcode(),
    signal: state.abort.signal,
    onProgress: (done, total) => {
      el.progressBar.style.width = `${(done / total) * 100}%`;
      el.progressText.textContent = done === total ? `Done · ${total} frames checked` : `Checking frames… ${done} / ${total}`;
      if (done % 10 === 0) renderStats();
    },
  });
  state.processing = false;
  state.processed = state.samples.some((s) => s.dets);
  state.apiMs = res.apiMs;
  state.errors = res.errors;
  el.start.disabled = false;
  el.cancel.hidden = true;
  el.download.hidden = !state.processed;
  retrack();
  renderStats();
  if (state.game) {
    state.game.runner.reset();
    resetRound();
  }
  if (res.fatal) {
    const auth = res.fatal.name === "AuthError" || /passcode/i.test(res.fatal.message);
    showError(auth ? "Wrong passcode. Check it (top right) and press Run model again." : res.fatal.message);
    if (auth) el.passRow.hidden = false;
  } else if (res.errors) {
    const first = state.samples.find((s) => s.error)?.error;
    showError(`${res.errors} frame(s) failed${first ? `: ${first}` : ""}`);
  } else if (state.processed) {
    el.video.currentTime = 0;
    if (!state.game) showMessage(el.popup, "Done! Set up the hole (right) to start scoring, then press play.");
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
    ["Most balls in one frame", s.processed ? String(s.maxBalls) : "—"],
    ["Time per frame (incl. internet)", Number.isFinite(ms) ? `${Math.round(ms)} ms` : "—"],
    ["Failed frames", String(state.errors)],
  ];
  el.stats.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
}

function downloadJson() {
  const out = {
    file: state.file?.name,
    model: state.model,
    video: state.meta,
    sampleStepS: state.step,
    setup: state.setupClicks,
    samples: state.samples.map((s) => ({ t: s.t, detections: s.dets, error: s.error })),
    putts: state.game?.runner.results ?? [],
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.download = `${(state.file?.name || "video").replace(/\.[^.]+$/, "")}-${state.model}-detections.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- live source ----------
async function findJobs() {
  showError("");
  savePrefs();
  el.findJobs.disabled = true;
  try {
    const jobs = await listStreamJobs(passcode());
    const running = jobs.filter((j) => !/stop|cancel|fail|complete|ended/i.test(j.status));
    const list = running.length ? running : jobs;
    el.job.innerHTML = list.length
      ? list
          .map((j) => `<option value="${j.id}">${[j.source, j.workflow].filter(Boolean).join(" · ") || j.id} (${j.status})</option>`)
          .join("")
      : `<option value="">No streams found. Start one in Roboflow first</option>`;
    const putt = list.find((j) => /putt/i.test(String(j.workflow)));
    if (putt) el.job.value = putt.id;
  } catch (e) {
    showError(`Couldn't list streams: ${e.message}`);
  } finally {
    el.findJobs.disabled = false;
  }
}

function setLiveStatus(text, level = "") {
  el.liveStatus.textContent = text;
  el.liveStatus.className = `status ${level}`;
}

async function connectLive() {
  const jobId = el.job.value;
  if (!jobId) {
    showError('Press "Find streams" and pick your camera first.');
    return;
  }
  showError("");
  savePrefs();
  disconnectLive();
  el.video.removeAttribute("src");
  el.video.load();
  el.stageWrap.hidden = false;
  el.connect.hidden = true;
  el.disconnect.hidden = false;
  el.video.onloadedmetadata = () => {
    tryRestoreSetup();
    updateRound(true);
  };
  state.live = new LiveStream({
    jobId,
    passcode: passcode(),
    video: el.video,
    imageOutput: "annotated",
    ballOutput: "ball",
    onStatus: setLiveStatus,
    onDetections: (r) => {
      const vw = el.video.videoWidth;
      const k = r.imageWidth && vw ? vw / r.imageWidth : 1;
      const dets = k === 1 ? r.dets : r.dets.map((d) => ({ x: d.x * k, y: d.y * k, width: d.width * k, height: d.height * k, confidence: d.confidence }));
      state.liveDets = dets;
      state.turn.lastSourceT = r.t;
      state.turn.lastResultWall = performance.now();
      if (state.game && !state.settingUp) {
        state.game.runner.push(r.t, dets);
        updateRound();
      }
    },
  });
  try {
    await state.live.start();
  } catch (e) {
    setLiveStatus(e.message, "bad");
  }
}

function disconnectLive() {
  state.live?.stop();
  state.live = null;
  state.liveDets = [];
  el.connect.hidden = false;
  el.disconnect.hidden = true;
  setLiveStatus("Not connected");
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
    /* keep default option */
  }
}

function setCamStatus(text, level = "") {
  el.camStatus.textContent = text;
  el.camStatus.className = `status ${level}`;
}

async function startWebcam() {
  showError("");
  savePrefs();
  if (!navigator.mediaDevices?.getUserMedia) {
    showError("This browser can't use the camera here. Try Chrome or Safari.");
    return;
  }
  stopWebcam();
  el.stageWrap.hidden = false;
  el.video.controls = false;
  state.webcam = new WebcamSource({
    video: el.video,
    model: el.camModel.value || "v2",
    passcode: passcode(),
    onStatus: setCamStatus,
    onStats: ({ fps, lagS }) => {
      el.camStats.textContent = state.webcam?.modelOn ? `· model checking ${fps.toFixed(1)} frames/s, ${lagS.toFixed(1)} s behind` : "";
    },
    onDetections: ({ t, dets }) => {
      state.liveDets = dets;
      state.turn.lastSourceT = t;
      state.turn.lastResultWall = performance.now();
      if (state.game && !state.settingUp) {
        state.game.runner.push(t, dets);
        updateRound();
      }
    },
  });
  state.webcam.setModelOn(el.camModelOn.checked);
  try {
    await state.webcam.start(el.camera.value || undefined);
    el.camStart.hidden = true;
    el.camStop.hidden = false;
    await refreshCameras();
    tryRestoreSetup();
    updateRound(true);
  } catch (e) {
    setCamStatus("Camera off");
    showError(e.name === "NotAllowedError" ? "Camera permission was blocked. Allow the camera for this site in your browser, then try again." : `Couldn't start the camera: ${e.message}`);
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
  setCamStatus("Camera off");
}

/** The last counted putt stays labelled on screen until the next one starts. */
function lastPuttLabel() {
  const { round } = currentRound();
  const last = [...round.log].reverse().find((l) => l.status === "counted");
  if (!last || state.game.runner.snapshot?.active) return null;
  const e = last.entry;
  return { rest: last.result.rest, text: e.holed ? (el.holeType.value === "target" ? "HIT!" : "IN!") : feetInches(e.distance), holed: e.holed };
}

// ---------- per-frame extras for live modes ----------
function liveExtras() {
  const live = state.mode !== "upload" && (state.webcam || state.live) && el.video.videoWidth;
  if (live) frameBuffer.maybeCapture(el.video, sourceNow());
  if (state.game && !state.settingUp) checkAutoNewRound();
  // Hard frame: the putted ball has been out of sight for a moment mid-roll.
  const a = state.game?.runner.snapshot?.active;
  if (a && state.mode !== "upload") {
    const lastSeen = a.trail[a.trail.length - 1]?.t ?? 0;
    if (state.turn.lastSourceT - lastSeen > 0.3) logHardFrame("ball_lost", `t${Math.round((a.trail[0]?.t ?? 0) * 10)}`);
  }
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

// ---------- render loop ----------
function frame() {
  requestAnimationFrame(frame);
  if (el.stageWrap.hidden) return;
  const video = el.video;

  if (state.mode === "upload" && state.game && state.processed) {
    state.game.runner.replayTo(state.samples, video.currentTime);
    updateRound();
  }

  if (state.settingUp) {
    const ctx = prepareCanvas(el.overlay, video);
    drawSetupMarks(ctx, video, { click: state.setupClick, box: state.setupBox, hole: state.pendingHoleBox });
  } else if (state.game) {
    const ctx = prepareCanvas(el.overlay, video);
    drawGame(ctx, video, state.game.setup, state.game.runner.snapshot, lastPuttLabel());
  } else if (state.mode === "upload") {
    drawOverlay(el.overlay, video, { samples: state.samples, tracks: state.tracks, step: state.step, minConfidence: state.minConfidence, trailS: 1.5, showLabels: true });
  } else {
    const ctx = prepareCanvas(el.overlay, video);
    drawRawDets(ctx, video, state.liveDets, state.minConfidence);
  }
  updateTurnBadge();
  liveExtras();
  if (state.mode === "upload" && state.meta) drawTimeline(el.timeline, state.samples, state.meta.duration, video.currentTime, state.minConfidence);
}

// ---------- wiring ----------
el.tabUpload.addEventListener("click", () => setMode("upload"));
el.tabLive.addEventListener("click", () => setMode("live"));
el.tabWebcam.addEventListener("click", () => setMode("webcam"));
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
el.start.addEventListener("click", runModel);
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
el.overlay.addEventListener("click", onSetupClick);
el.overlay.addEventListener("pointerdown", onSetupPointerDown);
el.overlay.addEventListener("pointermove", onSetupPointerMove);
el.overlay.addEventListener("pointerup", onSetupPointerUp);
el.setupStart.addEventListener("click", () => startSetup(false));
el.setupDraw.addEventListener("click", () => startSetup(true));
el.setupManual.addEventListener("click", () => setSetupPhase("drag"));
el.setupCancel.addEventListener("click", endSetup);
el.startTurn.addEventListener("click", () => startRound("button"));
el.replay.addEventListener("click", replayLast);
el.stageReplay.addEventListener("click", replayLast);
el.replayClose.addEventListener("click", () => {
  state.replay?.stop();
  el.replayLayer.hidden = true;
});
el.learnOn.addEventListener("change", () => {
  hardFrames.enabled = el.learnOn.checked;
});
el.holeType.addEventListener("change", () => {
  savePrefs();
  if (state.setupClicks) {
    state.setupClicks = { ...state.setupClicks, holeType: el.holeType.value };
    store.set(setupKey(), state.setupClicks);
    tryRestoreSetup();
    resetRound();
  }
});
el.setupClear.addEventListener("click", () => {
  state.setupClicks = null;
  state.game = null;
  store.set(setupKey(), null);
  updateSetupStatus();
  resetRound();
});
el.redo.addEventListener("click", () => {
  const { round } = currentRound();
  if (round.lastCountedId === null) return;
  state.overrides = { ...state.overrides, [round.lastCountedId]: "void" };
  // Same player goes again with their next ball from the tee.
  updateRound(true);
});
el.countHoled.addEventListener("click", () => {
  const { results } = currentRound();
  const last = [...results].reverse().find((r) => state.overrides[r.id] !== "void");
  if (!last) return;
  state.overrides = { ...state.overrides, [last.id]: "holed" };
  updateRound(true);
});
el.newRound.addEventListener("click", () => startRound("button"));
[el.p1, el.p2].forEach((i) =>
  i.addEventListener("input", () => {
    savePrefs();
    updateRound(true);
  }),
);
el.pass.addEventListener("change", savePrefs);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.settingUp) endSetup();
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (e.key === "Enter" && !typing && !state.settingUp && currentRound().round.done) {
    e.preventDefault();
    startRound("enter");
  }
});

init();
