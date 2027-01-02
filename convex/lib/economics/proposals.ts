/**
 * Commercial changes put to the Owner on December 30, 2026 (docs/economics/13-proposed-offers.md), beside the prices the Owner has
 * since set: Recruiter $69, Operate $349, early $249. NOTHING THAT NAMES A NEW PLAN HERE IS SOLD.
 * No checkout, page or grant reads this file; tests/proposals keep it that way. An approved row is copied into the catalog
 * (convex/lib/billing/catalog.ts) with its new Autumn plan id, and only then can it be bought.
 *
 * An existing subscription keeps its own plan id, price, term and credits: a new price is always a new plan id.
 */
import { APPROVED_INCLUDED_CREDITS, AUTUMN, CREDIT_PACKS, EARLY_OFFER, earlyCentsOf, PLANS, type PlanId } from "../billing/catalog";
import { PROPOSED_RATE_CARDS } from "../billing/creditEconomics";
import type { RateCard, Task } from "../billing/rateCards";
import { unitCost } from "../billing/simulator";
import { aiRoomUsd, BLOCKED_TASKS, basisOf, DELIVERY, demandOf, deliveryMargin, HARD_USD, OPERATING_USD, sharedUsd, supportUsd, underLimit, USAGE_USD } from "./delivery";
import type { PricePath } from "./forecast";
import type { Basis } from "./platformSimulator";

export const PROPOSAL_VERSION = "proposal-2026-12-30";
/** Margins are judged with this many paying companies sharing the common bills. */
export const JUDGED_AT = 25;

export type Verdict = "ready" | "revise" | "hold";
export type ProposedOffer = {
  id: string;
  offerId: string;
  plan: PlanId;
  name: string;
  path: PricePath;
  credits: number;
  /** A plan id that doesn't exist in Autumn yet. Null: nothing new is made. */
  autumnPlanId: string | null;
  role: "keep" | "recommended" | "alternative" | "price_test";
  note: string;
};

const NEW = "2612";
const operate = (row: Pick<ProposedOffer, "id" | "name" | "path" | "role" | "note">): ProposedOffer => ({ offerId: "operate", plan: "operate", credits: APPROVED_INCLUDED_CREDITS.operate, autumnPlanId: `operate_${NEW}_${row.id}`, ...row });
const STANDARD = PLANS.operate.monthlyCents / 100;
/** Three hours of someone's time moving a new company's records over. ASSUMED at $25 an hour, and spent once. */
export const MIGRATION_HELP_USD = 75;

export const PROPOSED_OFFERS: readonly ProposedOffer[] = [
  { id: "operate_early_199_kept", offerId: "operate_early_199", plan: "operate", name: "Operate, $199 early price already sold", path: { startUsd: earlyCentsOf(AUTUMN.earlyPlan199) / 100, startMonths: EARLY_OFFER.months, thenUsd: STANDARD }, credits: APPROVED_INCLUDED_CREDITS.operate, autumnPlanId: null, role: "keep", note: "Every company that has it keeps its price, its 12 months, its credits and its renewal price." },
  { id: "operate_early_kept", offerId: "operate_early", plan: "operate", name: `Operate, $${EARLY_OFFER.monthlyCents / 100} early price`, path: { startUsd: EARLY_OFFER.monthlyCents / 100, startMonths: EARLY_OFFER.months, thenUsd: STANDARD }, credits: APPROVED_INCLUDED_CREDITS.operate, autumnPlanId: null, role: "keep", note: "On sale since December 30, 2026, for the first companies." },
  { ...operate({ id: "help", name: "Operate with migration help", path: { startUsd: STANDARD, setupUsd: MIGRATION_HELP_USD }, role: "recommended", note: "The same price from the first day. Selestial moves clients, cleaners and the next 30 days of jobs, up to three hours." }), autumnPlanId: null },
  operate({ id: "199x3", name: "Operate, $199 for 3 months", path: { startUsd: 199, startMonths: 3, thenUsd: STANDARD }, role: "alternative", note: "Then the standard price." }),
  operate({ id: "299", name: "Operate at $299", path: { startUsd: 299 }, role: "alternative", note: "The price for part of December 31, 2026. For new companies only." }),
  operate({ id: "399", name: "Operate at $399", path: { startUsd: 399 }, role: "price_test", note: "For new companies only." }),
  operate({ id: "449", name: "Operate at $449", path: { startUsd: 449 }, role: "price_test", note: "For new companies only." }),
  { id: "launch_149", offerId: "launch", plan: "essentials", name: "Launch at $149", path: { startUsd: 149 }, credits: APPROVED_INCLUDED_CREDITS.essentials, autumnPlanId: null, role: "recommended", note: "No change." },
  { id: "launch_179", offerId: "launch", plan: "essentials", name: "Launch at $179", path: { startUsd: 179 }, credits: APPROVED_INCLUDED_CREDITS.essentials, autumnPlanId: `essentials_${NEW}_179`, role: "price_test", note: "For new companies only." },
  { id: "launch_199", offerId: "launch", plan: "essentials", name: "Launch at $199", path: { startUsd: 199 }, credits: APPROVED_INCLUDED_CREDITS.essentials, autumnPlanId: `essentials_${NEW}_199`, role: "price_test", note: "For new companies only." },
  { id: "recruiter_69", offerId: "recruiter", plan: "recruiter", name: "Recruiter at $69", path: { startUsd: PLANS.recruiter.monthlyCents / 100 }, credits: APPROVED_INCLUDED_CREDITS.recruiter, autumnPlanId: null, role: "recommended", note: "The Owner's price since December 30, 2026." },
  { id: "expand_699", offerId: "expand", plan: "expand", name: "Expand at $699", path: { startUsd: 699 }, credits: APPROVED_INCLUDED_CREDITS.expand, autumnPlanId: null, role: "keep", note: "Stays off sale." },
];

const costsAt = (offerId: string, priceUsd: number, companies: number) => ({ revenue: priceUsd, support: supportUsd(offerId).value, usage: USAGE_USD, shared: sharedUsd(companies) / companies });

/**
 * The monthly AI limit proposed for an offer: the most one company may use while that same company still clears the 65%
 * floor, in whole half-dollars, and never above the operating limit. Ordinary use is far below it.
 */
export function proposedLimitUsd(offerId: string, priceUsd: number, companies = JUDGED_AT): number {
  const room = aiRoomUsd(costsAt(offerId, priceUsd, companies), DELIVERY.floor);
  return Math.min(OPERATING_USD, Math.max(0, Math.floor(room * 2) / 2));
}

export type Judged = ProposedOffer & {
  limitUsd: number;
  /** The lowest price the company ever pays, and its ordinary month at it. */
  margin: number;
  laterMargin: number | null;
  marginAtLimit: number;
  ordinaryAiUsd: number;
  ordinaryDone: number;
  heavyDone: number;
  fullCreditsDone: number;
  verdict: Verdict;
  why: string;
};

export function judge(row: ProposedOffer, options: { basis?: Basis; companies?: number } = {}): Judged {
  const basis = options.basis ?? basisOf("optimized");
  const companies = options.companies ?? JUDGED_AT;
  const price = row.path.startUsd;
  const limitUsd = proposedLimitUsd(row.offerId, price, companies);
  const under = (load: Parameters<typeof demandOf>[1]) => underLimit(demandOf(row.offerId, load, basis), limitUsd);
  const ordinary = under("ordinary");
  const at = (revenue: number, ai: number) => deliveryMargin({ ...costsAt(row.offerId, revenue, companies), ai })!;
  const margin = at(price, ordinary.spentUsd);
  // What an ordinary company wants, apart from the kinds of work that are refused whatever the room.
  const allowed = ordinary.demandUsd - ordinary.blockedUsd;
  const short = allowed > limitUsd + 1e-9;
  const verdict: Verdict = short ? "hold" : margin >= DELIVERY.target ? "ready" : margin >= DELIVERY.floor ? "revise" : "hold";
  const why = short ? "An ordinary month needs more AI than its limit." : verdict === "ready" ? "An ordinary month is delivered in full at 75% or more." : verdict === "revise" ? "Delivered in full, but under the 75% target." : "Under the 65% floor.";
  return { ...row, limitUsd, margin, laterMargin: row.path.thenUsd ? at(row.path.thenUsd, ordinary.spentUsd) : null, marginAtLimit: at(price, limitUsd), ordinaryAiUsd: ordinary.spentUsd, ordinaryDone: ordinary.completedShare, heavyDone: under("heavy").completedShare, fullCreditsDone: under("full_credits").completedShare, verdict, why };
}

// ── What a credit may cost ──────────────────────────────────────────────────────────────────────

export type CreditCheck = { task: Task; credits: number; costUsd: number; perCreditUsd: number };
/** Every priced kind of work, dearest credit first. Work the ceiling refuses is left out: its credits are never spent. */
export function creditCosts(card: RateCard, basis: Basis = basisOf("optimized")): CreditCheck[] {
  const rows: CreditCheck[] = [];
  for (const [task, credits] of Object.entries(card.rates) as [Task, number][]) {
    if (!credits || BLOCKED_TASKS.has(task)) continue;
    const cost = unitCost(task, basis.route, { costs: basis.adjust.costs });
    if (!cost || cost.external === null) continue;
    const costUsd = cost.model + cost.escalation + cost.overhead + cost.external;
    rows.push({ task, credits, costUsd, perCreditUsd: costUsd / credits });
  }
  return rows.sort((a, b) => b.perCreditUsd - a.perCreditUsd);
}

export type PackCheck = { planId: string; priceUsd: number; credits: number; mixMargin: number; worst: { task: Task; margin: number }; losing: Task[]; mixAiUsd: number; fitsBesideOrdinaryOperate: boolean };
/** Each credit pack spent on Operate's usual mix, and spent entirely on its dearest work. No plan revenue is counted towards it. */
export function packChecks(card: RateCard, basis: Basis = basisOf("optimized")): PackCheck[] {
  const costs = creditCosts(card, basis);
  const ordinary = demandOf("operate", "ordinary", basis).filter((row) => !BLOCKED_TASKS.has(row.task));
  const mixCredits = ordinary.reduce((sum, row) => sum + (card.rates[row.task] ?? 0) * row.units, 0);
  const mixPerCredit = ordinary.reduce((sum, row) => sum + row.usd, 0) / Math.max(1, mixCredits);
  const left = OPERATING_USD - underLimit(ordinary, OPERATING_USD).spentUsd;
  return CREDIT_PACKS.map((pack) => {
    const priceUsd = pack.priceCents / 100;
    const kept = priceUsd * (1 - 0.036) - 0.3;
    // Nothing a pack buys can cost more in a month than the ceiling lets through, but the credits stay owed.
    const marginOn = (perCredit: number) => (kept - perCredit * pack.credits) / priceUsd;
    return { planId: pack.planId, priceUsd, credits: pack.credits, mixMargin: marginOn(mixPerCredit), worst: { task: costs[0]!.task, margin: marginOn(costs[0]!.perCreditUsd) }, losing: costs.filter((row) => marginOn(row.perCreditUsd) < 0).map((row) => row.task), mixAiUsd: mixPerCredit * pack.credits, fitsBesideOrdinaryOperate: mixPerCredit * pack.credits <= left };
  });
}

export const PROPOSED_CARD: RateCard = PROPOSED_RATE_CARDS[0]!;

// ── Months with no revenue ──────────────────────────────────────────────────────────────────────

/** Limits for offers that bring in nothing. Room for the first results, not for a month's work. */
export const SUBSIDY_LIMITS = [
  { id: "operate_trial", name: "Operate trial, 7 days", limitUsd: 12, supportUsd: 3, why: "A week of Operate's ordinary work is about $9 of AI with the levers on." },
  { id: "launch_trial", name: "Launch trial, 7 days", limitUsd: 5, supportUsd: 1, why: "A week of Launch's ordinary work is about $3." },
  { id: "recruiter_free", name: "Recruiter Free, each month", limitUsd: 2, supportUsd: 0, why: "Its 150 credits cost about $1.90 on an ordinary mix, and could cost $8 on applicant files alone." },
  { id: "founding_partner", name: "Founding Partner, each month", limitUsd: 25, supportUsd: 12, why: "Free for up to 24 months. Two thirds of an ordinary Operate month, with the rest done by hand or by rules." },
] as const;

// ── Moving what exists ──────────────────────────────────────────────────────────────────────────

export type Held = { companyId: string; autumnPlanId: string; priceCents: number; renewsCents?: number; purchasedCredits: number };
export type Move = Held & { action: "keep"; newPriceCents: number; changes: string[] };
/**
 * What approving the proposal would do to subscriptions that already exist: nothing. Written as code so that the answer is
 * tested, and so a later version that does move someone has to say whom and how.
 */
export function dryRun(held: readonly Held[]): Move[] {
  return held.map((row) => ({ ...row, action: "keep", newPriceCents: row.priceCents, changes: [] }));
}

/** Plan ids a rollback archives in Autumn: those this proposal adds. Companies that bought one keep it. */
export const newPlanIds = (): string[] => PROPOSED_OFFERS.flatMap((row) => (row.autumnPlanId ? [row.autumnPlanId] : []));
export const EXISTING_PLAN_IDS: ReadonlySet<string> = new Set([...Object.values(AUTUMN.plans), AUTUMN.earlyPlan, AUTUMN.recruiterIntroPlan, AUTUMN.recruiterFreePlan, AUTUMN.foundingPartnerPlan]);

/** Shown before anyone pays, once approved. It states a real limit in plain words and no provider cost. */
export const LIMIT_WORDS = {
  short: "Your plan includes a monthly amount of AI work. If it runs out, new AI work waits until the 1st, and everything else keeps working.",
  credits: "Credits pay for AI work within that monthly amount. Extra credits don't raise it. Credits you buy are kept until you use them.",
  busy: "Most companies on this plan never reach it. Reading many applicant files or running agents all day uses it fastest.",
} as const;
export { HARD_USD, OPERATING_USD };
