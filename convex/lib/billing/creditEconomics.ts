/**
 * What a credit earns and what each task costs, per credit (docs/economics/08-pricing-recommendations.md). Pure: it reads the
 * live catalog, the in-force card, the simulator's cost assumptions and the registry's verified token rates, and calls
 * nothing. Every number is SIMULATED or ASSUMED until real runs are measured (aiUsage, agentRuns.costMicros).
 *
 * The proposed card below is kept OUT of RATE_CARDS on purpose: BILLING_RATE_CARD can only select a card from RATE_CARDS,
 * so nothing here can be put in force by a setting. Putting a proposal in force is a new entry in RATE_CARDS, approved by
 * the owner, disclosed to customers first, and never applied to credits already bought.
 */
import { feeCents, type Label } from "../economics/margin";
import { PAYMENT_FEES } from "../economics/providerPrices";
import { APPROVED_INCLUDED_CREDITS, AUTUMN, CREDIT_PACKS, EARLY_OFFER, earlyCentsOf, PLANS } from "./catalog";
import { AD_SPECS, rateCard, TASK_IDS, TASKS, type RateCard, type Task } from "./rateCards";
import { SIMULATION_CARD, unitCost, type Route } from "./simulator";
import { proposedAdRates } from "../economics/creativePricing";
import { optimizedAdjust } from "../economics/levers";
import { TASK_COSTS, type TaskCostAssumption } from "./simulatorAssumptions";

/** The newest approved card: the baseline every proposal is compared with. */
export const BASELINE_CARD = "2026-12w";

/**
 * Spread of one task's cost around its modeled shape (longer conversations, bigger files, more tool steps). ASSUMED
 * lognormal with this sigma, the modeled shape at the median. Replace with measured percentiles from aiUsage.
 */
export const COST_SPREAD_SIGMA = 0.5;
const Z = { p50: 0, p75: 0.6745, p90: 1.2816, p95: 1.6449, p99: 2.3263 } as const;
export type Percentile = keyof typeof Z;

export type TaskCost = {
  task: Task;
  /** Dollars per unit at each percentile, retries, failures, escalations and paid tools included. Null: unknown. */
  usd: Record<Percentile, number> | null;
  /** The expected (mean) cost of one unit. */
  meanUsd: number | null;
  label: Label;
  externalBasis: "verified" | "assumed" | null;
};

/** One unit's cost at the percentiles. A task run at several levels (agent runs) uses its level mix; others the assumed spread. */
export function taskCost(task: Task, route: Route, costs?: Partial<Record<Task, TaskCostAssumption>>): TaskCost {
  const assumption = costs?.[task] ?? TASK_COSTS[task];
  const unit = unitCost(task, route, { costs });
  if (!assumption || !unit || unit.external === null) return { task, usd: null, meanUsd: null, label: "UNKNOWN", externalBasis: unit?.externalBasis ?? null };
  const meanUsd = unit.model + unit.escalation + unit.overhead + unit.external;
  const label: Label = unit.externalBasis === "assumed" ? "ASSUMED" : "SIMULATED";
  if (assumption.mix) {
    // Levels sorted by cost; a percentile is the level it falls in, times the spread within the level.
    const levels = assumption.mix
      .map((row) => {
        const one = unitCost(task, route, { costs: { [task]: { legacy: row.calls, note: "" } } as Partial<Record<Task, TaskCostAssumption>> });
        return { share: row.share, usd: one ? one.model + one.overhead : NaN };
      })
      .sort((a, b) => a.usd - b.usd);
    const at = (p: number) => {
      let cumulative = 0;
      for (const level of levels) {
        cumulative += level.share;
        if (p <= cumulative + 1e-9) return level.usd;
      }
      return levels[levels.length - 1].usd;
    };
    return { task, usd: { p50: at(0.5), p75: at(0.75), p90: at(0.9), p95: at(0.95), p99: at(0.99) }, meanUsd, label, externalBasis: unit.externalBasis };
  }
  // The modeled shape is the median; the mean of the spread is exp(σ²/2) above it.
  const model = (unit.model + unit.escalation + unit.overhead) / Math.exp((COST_SPREAD_SIGMA * COST_SPREAD_SIGMA) / 2);
  const usd = Object.fromEntries((Object.keys(Z) as Percentile[]).map((p) => [p, model * Math.exp(COST_SPREAD_SIGMA * Z[p]) + unit.external!])) as Record<Percentile, number>;
  return { task, usd, meanUsd, label, externalBasis: unit.externalBasis };
}

export type CreditSource = { id: string; name: string; revenueCents: number; credits: number; note: string };

/** Every way a company gets credits for money, with what it pays. Free credits earn nothing and are an acquisition cost. */
export const CREDIT_SOURCES: readonly CreditSource[] = [
  { id: "recruiter", name: "Recruiter plan", revenueCents: PLANS.recruiter.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.recruiter, note: "All included credits used." },
  { id: "launch", name: "Launch plan", revenueCents: PLANS.essentials.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.essentials, note: "All included credits used." },
  { id: "operate", name: "Operate plan", revenueCents: PLANS.operate.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.operate, note: "All included credits used." },
  { id: "operate_early", name: "Operate, early-user price", revenueCents: EARLY_OFFER.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.operate, note: `${EARLY_OFFER.places} places for ${EARLY_OFFER.months} months.` },
  // Still a source while companies that bought it are in their 12 months: a rate must hold for the least any company pays.
  { id: "operate_early_199", name: "Operate, early-user price before December 30, 2026", revenueCents: earlyCentsOf(AUTUMN.earlyPlan199), credits: APPROVED_INCLUDED_CREDITS.operate, note: "Not sold any more; kept by the companies that bought it." },
  { id: "expand", name: "Expand plan", revenueCents: PLANS.expand.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.expand, note: "Provisional allowance; all credits used." },
  ...CREDIT_PACKS.map((pack) => ({ id: pack.planId, name: `$${pack.priceCents / 100} pack`, revenueCents: pack.priceCents, credits: pack.credits, note: `${pack.bonusPercent}% bonus credits.` })),
];

/** Net revenue per credit after card processing, in hundredths of a cent (so small differences survive integer money). */
export function netPerCreditCentiCents(source: CreditSource): number {
  return Math.floor(((source.revenueCents - feeCents(source.revenueCents, PAYMENT_FEES)) * 100) / source.credits);
}

/**
 * The most one credit's provider cost can be, in hundredths of a cent, for a source to keep the target margin when every
 * credit is used: revenue × (1 − target) − fees, spread over the credits. Plan revenue also pays for the platform, so this
 * is an upper bound for plans and exact for packs.
 */
export function allowableCostPerCreditCentiCents(source: CreditSource, targetBps: number): number {
  const budget = Math.floor((source.revenueCents * (10_000 - targetBps)) / 10_000) - feeCents(source.revenueCents, PAYMENT_FEES);
  return Math.max(0, Math.floor((budget * 100) / source.credits));
}

/** The reference a rate is set against: the cheapest credits anyone can buy at any time ($100 pack). The early price is reported apart. */
export const REFERENCE_SOURCE = "credit_pack_100";
export const REFERENCE_TARGET_BPS = 7_500;
/**
 * The cost a rate must cover: the larger of the expected cost and the P75 cost. A company's month averages many units, so
 * the expected cost is what the target needs; P75 protects against a company whose work runs systematically heavy. Tasks
 * run at several levels (agent runs) use the expected cost of their mix. P90 is reported as the adverse-selection check.
 */
export const RATE_PERCENTILE: Percentile = "p75";
export const rateCostUsd = (cost: TaskCost): number | null => (cost.usd && cost.meanUsd !== null ? Math.max(cost.meanUsd, cost.usd[RATE_PERCENTILE]) : null);

/** Grouped units a cheap task may use instead of fractions: "1 credit per N". */
export const GROUPS = [1, 2, 4, 5, 10, 20, 25, 50] as const;

export type RateAdvice = {
  task: Task;
  label: Label;
  current: number | null;
  /** Whole credits one unit needs at the reference percentile and target. Null when the cost is unknown. */
  floor: number | null;
  /** For a task far below one credit: the most units one credit could cover at the target. */
  groupOf: number | null;
  proposed: number | null;
  change: "keep" | "raise" | "new" | "unknown" | "unpriced";
  costUsd: number | null;
};

export function rateAdvice(task: Task, route: Route, options: { costs?: Partial<Record<Task, TaskCostAssumption>>; card?: RateCard; targetBps?: number } = {}): RateAdvice {
  const card = options.card ?? rateCard(BASELINE_CARD)!;
  const current = card.rates[task];
  const cost = taskCost(task, route, options.costs);
  const reference = CREDIT_SOURCES.find((source) => source.id === REFERENCE_SOURCE)!;
  const allowance = allowableCostPerCreditCentiCents(reference, options.targetBps ?? REFERENCE_TARGET_BPS);
  if (!cost.usd || allowance <= 0) return { task, label: "UNKNOWN", current, floor: null, groupOf: null, proposed: current, change: cost.usd ? "unpriced" : "unknown", costUsd: null };
  const costCentiCents = rateCostUsd(cost)! * 10_000;
  const floor = Math.max(1, Math.ceil(costCentiCents / allowance));
  const fits = Math.floor(allowance / Math.max(costCentiCents, 1e-9));
  const groupOf = floor === 1 ? ([...GROUPS].reverse().find((group) => group <= fits) ?? 1) : null;
  const proposed = current === null ? floor : Math.max(current, floor);
  const change = current === null ? "new" : proposed > current ? "raise" : "keep";
  return { task, label: cost.label, current, floor, groupOf, proposed, change, costUsd: rateCostUsd(cost) };
}

/** Tasks the platform can run today, with a cost model: the ones a rate card should price. */
export const PRICED_TASKS: readonly Task[] = TASK_IDS.filter((task) => TASKS[task].available && TASK_COSTS[task] !== undefined);

/** The proposed rates under the cost after the routing flags and every optimization lever (the cost Selestial can reach, not today's). */
export function proposedRates(): Record<Task, number | null> {
  const baseline = rateCard(BASELINE_CARD)!;
  const levers = optimizedAdjust();
  const rates = { ...baseline.rates };
  for (const task of PRICED_TASKS) rates[task] = rateAdvice(task, "routed", { costs: levers.costs }).proposed;
  return rates;
}

/** The approved card the finished-ad proposal starts from. */
const ADS_BASE_CARD = "2026-12y";

/**
 * PROPOSED cards. Not in RATE_CARDS, so no deployment setting can select them (tested). Each is a draft for the owner:
 * a cost-weighted card that keeps every task at or above the target on the cheapest credits, at the cost the optimization
 * levers reach. Customers must be told before any rate rises, and purchased credits keep their value.
 */
export const PROPOSED_RATE_CARDS: readonly (RateCard & { status: "proposed"; basis: string })[] = [
  {
    version: "proposal-2026-12x",
    fixture: false,
    status: "proposed",
    basis: `Whole credits per unit: ceil(max(expected, P75) unit cost ÷ allowable cost per credit at ${REFERENCE_TARGET_BPS / 100}% on the $100 pack), never below the ${BASELINE_CARD} rate. Costs are SIMULATED with the routing flags and every optimization lever on.`,
    note: "Draft for owner review. Not selectable by BILLING_RATE_CARD. Rates for tasks without a cost model are kept as they are.",
    rates: proposedRates(),
    specs: rateCard(BASELINE_CARD)!.specs,
    startingAt: rateCard(BASELINE_CARD)!.startingAt,
  },
  {
    version: "proposal-2026-12-ads",
    fixture: false,
    status: "proposed",
    basis: `The ${ADS_BASE_CARD} rates unchanged, plus one rate for each finished ad: ceil(planned cost ÷ allowable cost per credit at 80%) on the weakest paid source of credits, with 30% set aside for paid work that fails. A picture's cost, the renderer's time and storage are ASSUMED, so nothing here is ready to publish (docs/economics/10-creative-rates.md).`,
    note: "Draft for owner review. Not selectable by BILLING_RATE_CARD. Changes no rate a customer pays today.",
    rates: { ...rateCard(ADS_BASE_CARD)!.rates, ...proposedAdRates() },
    specs: { ...rateCard(ADS_BASE_CARD)!.specs, ...AD_SPECS },
    startingAt: rateCard(ADS_BASE_CARD)!.startingAt,
  },
];

export const proposedCard = (version: string) => PROPOSED_RATE_CARDS.find((card) => card.version === version) ?? null;

/**
 * Adverse selection: whether a company could buy the cheapest credits and spend them only on the task with the worst
 * cost per credit, its work running at P90 cost. Returns that task's margin on the reference pack, under a card.
 */
export function worstTaskMarginBps(card: RateCard, route: Route, costs?: Partial<Record<Task, TaskCostAssumption>>): { task: Task; marginBps: number } | null {
  const reference = CREDIT_SOURCES.find((source) => source.id === REFERENCE_SOURCE)!;
  const netPerCredit = (reference.revenueCents - feeCents(reference.revenueCents, PAYMENT_FEES)) / reference.credits;
  const revenuePerCredit = reference.revenueCents / reference.credits;
  let worst: { task: Task; marginBps: number } | null = null;
  for (const task of PRICED_TASKS) {
    const rate = card.rates[task];
    const cost = taskCost(task, route, costs).usd;
    if (!rate || !cost) continue;
    const costPerCreditCents = (cost.p90 * 100) / rate;
    const marginBps = Math.round(((netPerCredit - costPerCreditCents) * 10_000) / revenuePerCredit);
    if (!worst || marginBps < worst.marginBps) worst = { task, marginBps };
  }
  return worst;
}

export { SIMULATION_CARD };
