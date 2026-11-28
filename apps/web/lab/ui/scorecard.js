// Scorecard panel and the per-putt result pop-up.
import { feetInches, feetPerSecond } from "../game/units.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** @param {HTMLElement} el @param {ReturnType<import("../game/round.js").computeRound>} round */
export function renderScorecard(el, round, perPlayer) {
  const head = Array.from({ length: perPlayer }, (_, i) => `<th>Putt ${i + 1}</th>`).join("");
  const rows = round.cards
    .map((card, pi) => {
      const isNext = round.next?.playerIdx === pi;
      const isWinner = round.winner?.kind === "win" && round.winner.playerIdx === pi;
      const cells = Array.from({ length: perPlayer }, (_, i) => {
        const p = card.putts[i];
        if (!p) return `<td class="empty">${isNext && round.next.puttNo === i + 1 ? "up next" : ""}</td>`;
        return `<td class="${p.holed ? "holed" : ""}" title="Speed ${feetPerSecond(p.speed)}">${p.holed ? "MADE" : feetInches(p.distance)}${p.overridden ? " *" : ""}</td>`;
      }).join("");
      return `<tr class="${isNext ? "next" : ""} ${isWinner ? "winner" : ""}">
        <th>${esc(card.name)}${isWinner ? " 🏆" : ""}</th>${cells}<td class="total">${feetInches(card.total)}</td></tr>`;
    })
    .join("");
  let status;
  if (round.done) {
    status =
      round.winner.kind === "win"
        ? `<strong>${esc(round.players[round.winner.playerIdx])} wins</strong>, closest to the hole overall.`
        : "<strong>It's a tie!</strong>";
  } else {
    status = `Up next: <strong>${esc(round.players[round.next.playerIdx])}</strong>, putt ${round.next.puttNo} of ${perPlayer}`;
  }
  el.innerHTML = `
    <table class="scorecard">
      <thead><tr><th></th>${head}<th>Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="turn">${status}</p>`;
}

let popupTimer = null;

/** Big result card over the video for a few seconds. */
export function showPuttPopup(el, entry, playerName, perPlayer, targetMode = false) {
  const made = targetMode ? "HIT!" : "HOLED!";
  el.innerHTML = `
    <div class="who">${esc(playerName)} · Putt ${entry.puttNo} of ${perPlayer}</div>
    <div class="big ${entry.holed ? "holed" : ""}">${entry.holed ? made : feetInches(entry.distance)}</div>
    <div class="sub">${entry.holed ? (targetMode ? "Hit the target" : "In the hole") : targetMode ? "from the target" : "from the hole"} · ${feetPerSecond(entry.speed)}</div>`;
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
