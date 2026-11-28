/** Scoring rules. All tunable through ScoringRules so staff/config can change them without code. */
import type { EnrichedResult } from "./engine.ts";

export interface ScoringRules {
  holed: number;
  missBase: number;
  missPerInch: number;
  beatTheCaddieBonus: number;
  beatTheCaddieOdds: number;
  stayedInRouteBonus: number;
  /** Multiplier by current streak of consecutive holes (index = streak length before this putt). */
  streakMultipliers: number[];
  puttsPerRound: number;
}

export const DEFAULT_RULES: ScoringRules = {
  holed: 100,
  missBase: 60,
  missPerInch: 5,
  beatTheCaddieBonus: 25,
  beatTheCaddieOdds: 0.2,
  stayedInRouteBonus: 10,
  streakMultipliers: [1, 1.5, 2],
  puttsPerRound: 3,
};

export interface PointsBreakdown {
  base: number;
  beatTheCaddie: number;
  stayedInRoute: number;
  multiplier: number;
  total: number;
}

type ScorablePutt = Pick<EnrichedResult, "outcome" | "finalDistance" | "minOddsAfterHalf" | "stayedInRoute">;

export function scorePutt(r: ScorablePutt, streakBefore: number, rules: ScoringRules = DEFAULT_RULES): PointsBreakdown {
  const holed = r.outcome === "holed";
  const base = holed ? rules.holed : Math.max(0, rules.missBase - rules.missPerInch * r.finalDistance);
  const btc = holed && r.minOddsAfterHalf !== null && r.minOddsAfterHalf < rules.beatTheCaddieOdds ? rules.beatTheCaddieBonus : 0;
  const route = r.stayedInRoute && r.outcome !== "lost" ? rules.stayedInRouteBonus : 0;
  const mults = rules.streakMultipliers;
  const multiplier = holed ? (mults[Math.min(streakBefore, mults.length - 1)] ?? 1) : 1;
  const total = Math.round((base + btc + route) * multiplier);
  return { base: Math.round(base), beatTheCaddie: btc, stayedInRoute: route, multiplier, total };
}

export interface RoundPutt {
  result: ScorablePutt;
  points: PointsBreakdown;
  counted: boolean;
}

/** One player's round in drill mode. */
export class Round {
  readonly putts: RoundPutt[] = [];
  private streak = 0;
  readonly rules: ScoringRules;
  constructor(rules: ScoringRules = DEFAULT_RULES) {
    this.rules = rules;
  }

  get done(): boolean {
    return this.countedPutts().length >= this.rules.puttsPerRound;
  }
  get total(): number {
    return this.countedPutts().reduce((s, p) => s + p.points.total, 0);
  }
  get beatTheCaddie(): boolean {
    return this.countedPutts().some((p) => p.points.beatTheCaddie > 0);
  }

  private countedPutts(): RoundPutt[] {
    return this.putts.filter((p) => p.counted);
  }

  add(result: ScorablePutt): RoundPutt {
    if (this.done) throw new Error("Round already complete");
    const points = scorePutt(result, this.streak, this.rules);
    this.streak = result.outcome === "holed" ? this.streak + 1 : 0;
    const putt: RoundPutt = { result, points, counted: result.outcome !== "lost" };
    this.putts.push(putt);
    return putt;
  }

  /** Staff override on the last putt. Recomputes the streak chain. */
  overrideLast(action: "count_as_holed" | "void"): void {
    const last = this.putts[this.putts.length - 1];
    if (!last) return;
    if (action === "void") last.counted = false;
    else {
      last.result = { ...last.result, outcome: "holed", finalDistance: 0 };
      last.counted = true;
    }
    this.rescore();
  }

  private rescore(): void {
    this.streak = 0;
    for (const p of this.putts) {
      if (!p.counted) continue;
      p.points = scorePutt(p.result, this.streak, this.rules);
      this.streak = p.result.outcome === "holed" ? this.streak + 1 : 0;
    }
  }
}

export interface PrizeRule {
  id: string;
  label: string;
  minScore?: number;
  requiresBeatTheCaddie?: boolean;
}

export const DEFAULT_PRIZES: PrizeRule[] = [
  { id: "ball", label: "Branded ball" },
  { id: "hat", label: "Hat", minScore: 150 },
  { id: "instant", label: "Beat the Caddie prize", requiresBeatTheCaddie: true },
];

export function prizesFor(total: number, beatTheCaddie: boolean, rules: PrizeRule[] = DEFAULT_PRIZES): PrizeRule[] {
  return rules.filter(
    (r) => (r.minScore === undefined || total >= r.minScore) && (!r.requiresBeatTheCaddie || beatTheCaddie),
  );
}
