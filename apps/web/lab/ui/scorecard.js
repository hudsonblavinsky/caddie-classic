// Scorecard panel and the per-putt result pop-up.
import { feetInches, feetInchesShort, feetPerSecond } from "../game/units.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** @param {HTMLElement} el @param {ReturnType<import("../game/round.js").computeRound>} round */
export function renderScorecard(el, round, perPlayer) {
  // Who's ahead (only once everyone has putted at least once and the round isn't over).
  let leader = -1;
  if (!round.done && round.cards.every((c) => c.putts.length > 0)) {
    const totals = round.cards.map((c) => c.total);
    const best = Math.min(...totals);
    if (totals.filter((t) => t === best).length === 1) leader = totals.indexOf(best);
  }
  const winnerIdx = round.winner?.kind === "win" ? round.winner.playerIdx : -1;

  let status;
  if (round.done) {
    status =
      winnerIdx >= 0
        ? `<div class="sc-status done">🏆 ${esc(round.players[winnerIdx])} wins!</div>`
        : `<div class="sc-status done">It's a tie!</div>`;
  } else {
    status = `<div class="sc-status"><span class="sc-up">${esc(round.players[round.next.playerIdx])}</span> is up · putt ${round.next.puttNo} of ${perPlayer}</div>`;
  }

  const head = `<div class="sc-row sc-head"><span></span>${Array.from({ length: perPlayer }, (_, i) => `<span>Putt ${i + 1}</span>`).join("")}<span>Total</span></div>`;
  const rows = round.cards
    .map((card, pi) => {
      const up = !round.done && round.next.playerIdx === pi;
      const cells = Array.from({ length: perPlayer }, (_, i) => {
        const p = card.putts[i];
        if (!p) return `<span class="sc-cell empty">–</span>`;
        if (p.holed) return `<span class="sc-cell made" title="Speed ${feetPerSecond(p.speed)}">MADE</span>`;
        return `<span class="sc-cell" title="${feetInches(p.distance)} from the hole · ${feetPerSecond(p.speed)}">${feetInchesShort(p.distance)}</span>`;
      }).join("");
      const tag = pi === winnerIdx ? `<em class="sc-tag gold">Winner</em>` : pi === leader ? `<em class="sc-tag">Leading</em>` : "";
      return `<div class="sc-row ${up ? "up" : ""} ${pi === winnerIdx ? "win" : ""}">
        <span class="sc-name">${esc(card.name)}${tag}</span>${cells}
        <span class="sc-total">${card.putts.length ? feetInchesShort(card.total) : "–"}</span></div>`;
    })
    .join("");
  el.innerHTML = `${status}<div class="sc-grid" style="--putts:${perPlayer}">${head}${rows}</div>
    <p class="sc-foot">Total = distance from the hole added up. MADE counts as 0. Lowest total wins.</p>`;
}

let popupTimer = null;

/** Big result card over the video for a few seconds. */
export function showPuttPopup(el, entry, playerName, perPlayer) {
  el.innerHTML = `
    <div class="who">${esc(playerName)} · Putt ${entry.puttNo} of ${perPlayer}</div>
    <div class="big ${entry.holed ? "holed" : ""}">${entry.holed ? "MADE!" : feetInches(entry.distance)}</div>
    <div class="sub">${entry.holed ? "Right at the hole" : "from the hole"} · ${feetPerSecond(entry.speed)}</div>`;
  el.hidden = false;
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => {
    el.hidden = true;
  }, 4500);
}

export function showWinnerPopup(el, round) {
  const w = round.winner;
  el.innerHTML =
    w.kind === "win"
      ? `<div class="who">Round over</div><div class="big holed">${esc(round.players[w.playerIdx])} wins!</div>
         <div class="sub">${round.cards.map((c) => `${esc(c.name)}: ${feetInches(c.total)}`).join(" · ")}</div>`
      : `<div class="who">Round over</div><div class="big">Tie!</div>`;
  el.hidden = false;
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => {
    el.hidden = true;
  }, 8000);
}

export function showMessage(el, text) {
  el.innerHTML = `<div class="sub">${esc(text)}</div>`;
  el.hidden = false;
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => {
    el.hidden = true;
  }, 3000);
}
