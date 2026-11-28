export const DEFAULT_RULES = {
    holed: 100,
    missBase: 60,
    missPerInch: 5,
    beatTheCaddieBonus: 25,
    beatTheCaddieOdds: 0.2,
    stayedInRouteBonus: 10,
    streakMultipliers: [1, 1.5, 2],
    puttsPerRound: 3,
};
export function scorePutt(r, streakBefore, rules = DEFAULT_RULES) {
    const holed = r.outcome === "holed";
    const base = holed ? rules.holed : Math.max(0, rules.missBase - rules.missPerInch * r.finalDistance);
    const btc = holed && r.minOddsAfterHalf !== null && r.minOddsAfterHalf < rules.beatTheCaddieOdds ? rules.beatTheCaddieBonus : 0;
    const route = r.stayedInRoute && r.outcome !== "lost" ? rules.stayedInRouteBonus : 0;
    const mults = rules.streakMultipliers;
    const multiplier = holed ? (mults[Math.min(streakBefore, mults.length - 1)] ?? 1) : 1;
    const total = Math.round((base + btc + route) * multiplier);
    return { base: Math.round(base), beatTheCaddie: btc, stayedInRoute: route, multiplier, total };
}
/** One player's round in drill mode. */
export class Round {
    putts = [];
    streak = 0;
    rules;
    constructor(rules = DEFAULT_RULES) {
        this.rules = rules;
    }
    get done() {
        return this.countedPutts().length >= this.rules.puttsPerRound;
    }
    get total() {
        return this.countedPutts().reduce((s, p) => s + p.points.total, 0);
    }
    get beatTheCaddie() {
        return this.countedPutts().some((p) => p.points.beatTheCaddie > 0);
    }
    countedPutts() {
        return this.putts.filter((p) => p.counted);
    }
    add(result) {
        if (this.done)
            throw new Error("Round already complete");
        const points = scorePutt(result, this.streak, this.rules);
        this.streak = result.outcome === "holed" ? this.streak + 1 : 0;
        const putt = { result, points, counted: result.outcome !== "lost" };
        this.putts.push(putt);
        return putt;
    }
    /** Staff override on the last putt. Recomputes the streak chain. */
    overrideLast(action) {
        const last = this.putts[this.putts.length - 1];
        if (!last)
            return;
        if (action === "void")
            last.counted = false;
        else {
            last.result = { ...last.result, outcome: "holed", finalDistance: 0 };
            last.counted = true;
        }
        this.rescore();
    }
    rescore() {
        this.streak = 0;
        for (const p of this.putts) {
            if (!p.counted)
                continue;
            p.points = scorePutt(p.result, this.streak, this.rules);
            this.streak = p.result.outcome === "holed" ? this.streak + 1 : 0;
        }
    }
}
export const DEFAULT_PRIZES = [
    { id: "ball", label: "Branded ball" },
    { id: "hat", label: "Hat", minScore: 150 },
    { id: "instant", label: "Beat the Caddie prize", requiresBeatTheCaddie: true },
];
export function prizesFor(total, beatTheCaddie, rules = DEFAULT_PRIZES) {
    return rules.filter((r) => (r.minScore === undefined || total >= r.minScore) && (!r.requiresBeatTheCaddie || beatTheCaddie));
}
