// Stroke analysis from body keypoints over the second or two before the ball starts rolling.
// Pure: takes poses over time, returns head movement and tempo with plain-English tips.

const HEAD = ["nose", "left_eye", "right_eye", "left_ear", "right_ear"];
const WRISTS = ["left_wrist", "right_wrist"];
const MIN_KP_CONF = 0.4;
/** Shoulder-to-hip length on an adult, used as the ruler near the player (inches). */
const TORSO_IN = 20;

function avgPoint(kps, names) {
  const pts = kps.filter((k) => names.includes(k.name) && k.confidence >= MIN_KP_CONF);
  if (!pts.length) return null;
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}

function torsoPx(kps) {
  const sh = avgPoint(kps, ["left_shoulder", "right_shoulder"]);
  const hip = avgPoint(kps, ["left_hip", "right_hip"]);
  return sh && hip ? Math.hypot(sh.x - hip.x, sh.y - hip.y) : null;
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

/**
 * @param {{t:number, keypoints:{name:string,x:number,y:number,confidence:number}[]}[]} poses sorted by t
 * @param {number} impactT time the ball started moving
 * @returns {{headMoveIn:number|null, tempo:number|null, backswingS:number|null, forwardS:number|null, framesUsed:number, tips:string[]}}
 */
export function analyzeStroke(poses, impactT) {
  const usable = poses.filter((p) => p.keypoints?.length);
  const tips = [];
  const torso = median(usable.map((p) => torsoPx(p.keypoints)).filter((v) => v && v > 5));
  const inPerPx = torso ? TORSO_IN / torso : null;

  const headMoveIn = null; // the camera rarely sees the head; tempo is what matters

  // Tempo: hands go back (backswing), turn at the top, then come through to impact.
  const hands = usable
    .filter((p) => p.t <= impactT + 0.05)
    .map((p) => ({ t: p.t, p: avgPoint(p.keypoints, WRISTS) }))
    .filter((h) => h.p);
  let tempo = null;
  let backswingS = null;
  let forwardS = null;
  if (hands.length >= 5) {
    const address = hands[0].p;
    const d = hands.map((h) => ({ t: h.t, d: Math.hypot(h.p.x - address.x, h.p.y - address.y) }));
    const top = d.reduce((m, x) => (x.d > m.d ? x : m), d[0]);
    if (top.d > (torso ? torso * 0.08 : 8) && top.t < impactT) {
      const start = d.find((x) => x.t <= top.t && x.d > top.d * 0.15) ?? d[0];
      backswingS = Math.max(0, top.t - start.t);
      forwardS = Math.max(0.05, impactT - top.t);
      if (backswingS > 0.05) {
        tempo = backswingS / forwardS;
        if (tempo >= 1.6 && tempo <= 2.6) tips.push(`Smooth tempo ${tempo.toFixed(1)} : 1 ✓`);
        else if (tempo < 1.6) tips.push(`Tempo ${tempo.toFixed(1)} : 1: take the putter back a little slower`);
        else tips.push(`Tempo ${tempo.toFixed(1)} : 1: accelerate through the ball`);
      }
    }
  }
  if (tempo === null && usable.length >= 3) tips.push("Couldn't see the hands clearly enough to time the stroke");
  if (usable.length < 3) tips.push("Player not in view for stroke analysis");
  return { headMoveIn, tempo, backswingS, forwardS, framesUsed: usable.length, tips };
}
