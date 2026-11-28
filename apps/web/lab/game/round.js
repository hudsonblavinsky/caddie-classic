// Two-player closest-to-the-hole round: players alternate, N putts each,
// lowest total distance to the hole wins. Pure: state is derived from the
// list of finished putts plus staff overrides, so replays and redos are exact.

/**
 * @typedef {{id:number, outcome:"holed"|"missed"|"lost", finalDistance:number, startSpeed:number,
 *            maxSpeed:number, closestApproach:number, endT:number}} PuttResult
 * @typedef {"void"|"holed"} Override
 */

export const DEFAULT_PLAYERS = ["Player 1", "Player 2"];
/** In "hit the target" mode, a ball whose path came within this of the target's edge touched it (inches). */
export const TOUCH_IN = 1.0;
export const PUTTS_PER_PLAYER = 3;

/**
 * @param {PuttResult[]} results finished putts in order
 * @param {Record<number, Override>} overrides by putt id
 * @param {{players?: string[], puttsPerPlayer?: number, touchCounts?: boolean}} opts
 */
export function computeRound(results, overrides = {}, opts = {}) {
  const players = opts.players ?? DEFAULT_PLAYERS;
  const per = opts.puttsPerPlayer ?? PUTTS_PER_PLAYER;
  const cards = players.map((name) => ({ name, putts: [], total: 0 }));
  const log = [];
  let turn = 0;
  const maxTurns = players.length * per;

  for (const r of results) {
    const ov = overrides[r.id];
    if (ov === "void") {
      log.push({ id: r.id, status: "voided", result: r });
      continue;
    }
    const hit = (x) => (x.touched !== undefined ? x.touched : x.closestApproach <= TOUCH_IN);
    const touchedLost = Boolean(opts.touchCounts) && hit(r);
    if (r.outcome === "lost" && ov !== "holed" && !touchedLost) {
      log.push({ id: r.id, status: "lost", result: r });
      continue;
    }
    if (turn >= maxTurns) {
      log.push({ id: r.id, status: "after_round", result: r });
      continue;
    }
    const playerIdx = turn % players.length;
    const touched = Boolean(opts.touchCounts) && hit(r);
    const holed = ov === "holed" || r.outcome === "holed" || touched;
    const distance = holed ? 0 : r.finalDistance;
    const entry = {
      id: r.id,
      playerIdx,
      puttNo: Math.floor(turn / players.length) + 1,
      holed,
      distance,
      speed: r.startSpeed,
      closest: r.closestApproach,
      overridden: Boolean(ov),
      endT: r.endT,
    };
    cards[playerIdx].putts.push(entry);
    cards[playerIdx].total += distance;
    log.push({ id: r.id, status: "counted", entry, result: r });
    turn++;
  }

  const done = turn >= maxTurns;
  let winner = null;
  if (done) {
    const best = Math.min(...cards.map((c) => c.total));
    const leaders = cards.map((c, i) => (c.total === best ? i : -1)).filter((i) => i >= 0);
    winner = leaders.length === 1 ? { kind: "win", playerIdx: leaders[0] } : { kind: "tie", players: leaders };
  }
  return {
    players,
    cards,
    turn,
    done,
    winner,
    next: done ? null : { playerIdx: turn % players.length, puttNo: Math.floor(turn / players.length) + 1 },
    log,
    lastCountedId: [...log].reverse().find((l) => l.status === "counted")?.id ?? null,
  };
}
