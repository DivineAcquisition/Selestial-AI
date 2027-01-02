/**
 * What a finished creative costs to make and the fewest credits it can be sold for (docs/marketing/09-creative-sets.md,
 * "Margin"). Pure and integer: money is millionths of a dollar, shares are basis points. Allowed budgets round down and
 * required credits round up, so rounding never hides a loss.
 *
 *   delivery budget        = revenue × (1 − target margin)
 *   credit-funded budget   = delivery budget − payment fees − delivery costs credits don't pay for
 *   minimum credits        = ⌈ job cost × credits funded ÷ credit-funded budget ⌉
 *
 * This is for designing a rate. A customer's quote always uses the published rate card: the same work costs the same
 * credits whatever a company's own balance or margin is. Nothing here changes a rate, a plan or anyone's access.
 */
import { APPROVED_INCLUDED_CREDITS, AUTUMN, CREDIT_PACKS, EARLY_OFFER, earlyCentsOf, FOUNDING_PARTNER, PLANS } from "../billing/catalog";
import type { Task } from "../billing/rateCards";
import { FORMATS, type Format } from "../creative/spec";
import { feeCents, marginBps, marginStatus, TARGETS, weakest, type Label } from "./margin";
import { PAYMENT_FEES } from "./providerPrices";

export const MICROS_PER_CENT = 10_000;
export const centsToMicros = (cents: number) => Math.round(cents * MICROS_PER_CENT);

/** A cost in millionths of a dollar and where it came from. `micros` is null exactly when it is unknown. */
export type Cost = { micros: number | null; label: Label; source: string };

/** One way a company pays for credits: a plan's month or a pack. */
export type FundingSource = {
  id: string;
  name: string;
  revenueCents: number;
  /** Every credit it hands out, bonus credits included, all assumed used. */
  credits: number;
  /** Null when the fee isn't known. */
  feesCents: number | null;
  /** Delivery costs its revenue also has to cover that no credit pays for. Null when unknown. */
  nonCreditCents: number | null;
};

export type Capacity =
  | { ok: true; deliveryBudgetMicros: number; creditBudgetMicros: number }
  | { ok: false; why: "zero_revenue" | "unknown_cost" | "no_budget" | "no_credits"; words: string; deliveryBudgetMicros: number | null; creditBudgetMicros: number | null };

/** What a source leaves for work paid with credits at a target margin. */
export function capacityOf(source: FundingSource, targetBps: number): Capacity {
  const deliveryBudgetMicros = Math.floor((centsToMicros(source.revenueCents) * (10_000 - targetBps)) / 10_000);
  if (source.revenueCents <= 0) return { ok: false, why: "zero_revenue", words: "It brings in no money, so it is a subsidy with its own cap, not a source a rate can be set from.", deliveryBudgetMicros: 0, creditBudgetMicros: null };
  if (source.feesCents === null || source.nonCreditCents === null) return { ok: false, why: "unknown_cost", words: "A cost it has to cover isn't known.", deliveryBudgetMicros, creditBudgetMicros: null };
  if (source.credits <= 0) return { ok: false, why: "no_credits", words: "It hands out no credits.", deliveryBudgetMicros, creditBudgetMicros: null };
  const creditBudgetMicros = deliveryBudgetMicros - centsToMicros(source.feesCents) - centsToMicros(source.nonCreditCents);
  if (creditBudgetMicros <= 0) return { ok: false, why: "no_budget", words: "Fees and other delivery costs already use the whole budget at this target.", deliveryBudgetMicros, creditBudgetMicros };
  return { ok: true, deliveryBudgetMicros, creditBudgetMicros };
}

/**
 * The fewest whole credits that keep a job inside a source's budget with every credit used. Worked out as one division,
 * so a per-credit figure rounded on the way never raises or lowers the answer. Null when the source has no capacity.
 */
export function minimumCredits(jobMicros: number, source: FundingSource, targetBps: number): number | null {
  const capacity = capacityOf(source, targetBps);
  if (!capacity.ok) return null;
  return Number((BigInt(Math.ceil(jobMicros)) * BigInt(source.credits) + BigInt(capacity.creditBudgetMicros) - BigInt(1)) / BigInt(capacity.creditBudgetMicros));
}

/** The credits a rate needs so any of these sources can pay for it, which source decides that, and which can't be used to decide. */
export function universalCredits(jobMicros: number, sources: readonly FundingSource[], targetBps: number): { credits: number | null; limitedBy: string | null; bySource: { id: string; name: string; credits: number | null; why: string | null }[]; unresolved: { id: string; name: string; why: string }[] } {
  const bySource = sources.map((source) => {
    const capacity = capacityOf(source, targetBps);
    return { id: source.id, name: source.name, credits: minimumCredits(jobMicros, source, targetBps), why: capacity.ok ? null : capacity.words };
  });
  let limiting: (typeof bySource)[number] | null = null;
  for (const row of bySource) if (row.credits !== null && (limiting === null || row.credits > limiting.credits!)) limiting = row;
  return { credits: limiting?.credits ?? null, limitedBy: limiting?.id ?? null, bySource, unresolved: bySource.flatMap((row) => (row.why ? [{ id: row.id, name: row.name, why: row.why }] : [])) };
}

/** A job's cost with a reserve on top, rounded up to a whole cent. The reserve is a planning figure until retries are measured. */
export function withReserve(baseMicros: number, reserveBps: number): number {
  const raised = Math.ceil((baseMicros * (10_000 + reserveBps)) / 10_000);
  return Math.ceil(raised / MICROS_PER_CENT) * MICROS_PER_CENT;
}

/** What one success costs on average when every failure is paid for and tried again until it works. Not the same as a one-time reserve. */
export function untilItWorks(baseMicros: number, failureBps: number): number | null {
  if (failureBps < 0 || failureBps >= 10_000) return null;
  return Math.ceil((baseMicros * 10_000) / (10_000 - failureBps));
}

/** Added up, or unknown when any part is. An unknown cost is never counted as zero. */
export function sumCosts(costs: readonly Cost[]): Cost {
  const label = weakest(costs.map((cost) => cost.label));
  if (costs.some((cost) => cost.micros === null)) return { micros: null, label: "UNKNOWN", source: costs.filter((cost) => cost.micros === null).map((cost) => cost.source).join("; ") };
  return { micros: costs.reduce((sum, cost) => sum + cost.micros!, 0), label, source: [...new Set(costs.map((cost) => cost.source))].join("; ") };
}

/** A period's gross margin after every direct cost. Null with no revenue. */
export function realizedMarginBps(revenueCents: number, costCents: readonly number[]): number | null {
  return marginBps(revenueCents, costCents.reduce((sum, cents) => sum + cents, 0));
}

/** Delivery a plan's month pays for besides credit-funded work: hosting, email, support tools. A planning figure. */
export const PLAN_NON_CREDIT_CENTS = 2_000;

/**
 * Every way a company that can use Creative Studio gets credits today. Free months are listed so they are flagged, not
 * forgotten. Read from the live catalog, so it can't drift.
 */
export function fundingSources(): FundingSource[] {
  const plan = (id: string, name: string, revenueCents: number, credits: number): FundingSource => ({ id, name, revenueCents, credits, feesCents: feeCents(revenueCents, PAYMENT_FEES), nonCreditCents: PLAN_NON_CREDIT_CENTS });
  return [
    plan("operate", "Operate", PLANS.operate.monthlyCents, APPROVED_INCLUDED_CREDITS.operate),
    plan("operate_early", "Operate, early-user price", EARLY_OFFER.monthlyCents, APPROVED_INCLUDED_CREDITS.operate),
    // Still a source while companies that bought it are in their 12 months: a rate must hold for the least any company pays.
    plan("operate_early_199", "Operate, early-user price before December 30, 2026", earlyCentsOf(AUTUMN.earlyPlan199), APPROVED_INCLUDED_CREDITS.operate),
    plan("expand", "Expand", PLANS.expand.monthlyCents, APPROVED_INCLUDED_CREDITS.expand),
    plan("founding_partner", `Founding Partner (free ${FOUNDING_PARTNER.months} months)`, 0, APPROVED_INCLUDED_CREDITS.operate),
    ...CREDIT_PACKS.map((pack): FundingSource => ({ id: pack.planId, name: `$${pack.priceCents / 100} pack`, revenueCents: pack.priceCents, credits: pack.credits, feesCents: feeCents(pack.priceCents, PAYMENT_FEES), nonCreditCents: 0 })),
  ];
}

// ── What each format is made of ──────────────────────────────────────────────────────────────────

export type Component = "image" | "clip_second" | "narration_character" | "render" | "render_second" | "storage";
export type Recipe = Partial<Record<Component, number>>;

/** The most each format's proposed rate covers. The rate card's specs say the same thing to the quote. */
export const RECIPES: Record<Format, Recipe> = {
  static: { image: 1, render: 2, storage: 2 },
  carousel: { image: 3, render: 5, storage: 5 },
  before_after: { render: 2, storage: 2 },
  animated: { image: 2, render: 2, render_second: 20, storage: 2 },
  narrated: { image: 1, clip_second: 6, narration_character: 600, render: 1, render_second: 30, storage: 1 },
  presenter: { narration_character: 0, render: 1, render_second: 45, storage: 1 },
  cinematic: { clip_second: 18, render: 1, render_second: 30, storage: 1 },
};

/** Kling 4.5 Preview's published price for direct 1080p, read December 28, 2026. */
export const KLING_1080P_SECOND_MICROS = 197_000;
/** ElevenLabs' published price for eleven_v4 speech, $0.08 per 1,000 characters, read December 28, 2026. */
export const SPEECH_CHARACTER_MICROS = 80;

export const COMPONENT_COSTS: Record<Component, Cost> = {
  image: { micros: 94_000, label: "ASSUMED", source: "Higgsfield's documentation shows $0.094 as an example answer for one SOUL picture. Replace it with your account's own estimate; OpenAI's price per picture isn't known." },
  clip_second: { micros: KLING_1080P_SECOND_MICROS, label: "ESTIMATED", source: "Kling 4.5 Preview, direct 1080p, docs.higgsfield.ai, December 28, 2026." },
  narration_character: { micros: SPEECH_CHARACTER_MICROS, label: "ESTIMATED", source: "ElevenLabs API pricing, eleven_v4, December 28, 2026." },
  render: { micros: 1_000, label: "ASSUMED", source: "Worker time to lay out one picture or start one video. Not measured." },
  render_second: { micros: 500, label: "ASSUMED", source: "Worker time per finished second of video. Not measured." },
  storage: { micros: 1_000, label: "ASSUMED", source: "Keeping and serving one finished file for a year. Not measured." },
};

export const formatCost = (format: Format, costs: Record<Component, Cost> = COMPONENT_COSTS): Cost => recipeCost(RECIPES[format], costs);

function recipeCost(recipe: Recipe, costs: Record<Component, Cost> = COMPONENT_COSTS): Cost {
  const parts = (Object.entries(recipe) as [Component, number][]).filter(([, units]) => units > 0).map(([component, units]): Cost => {
    const one = costs[component];
    return { micros: one.micros === null ? null : one.micros * units, label: one.label, source: one.source };
  });
  return sumCosts(parts);
}

/** Set aside for paid work that doesn't end in an ad. Assumed until enough jobs have finished to measure it. */
export const PLANNING_RESERVE_BPS = 3_000;
/** The stress case: everything costs this much more than expected. */
export const STRESS_BPS = 5_000;

export type FormatAdvice = {
  format: Format;
  cost: Cost;
  plannedMicros: number | null;
  recommendedCredits: number | null;
  limitedBy: string | null;
  floorCredits: number | null;
  expectedMarginBps: number | null;
  stressMarginBps: number | null;
  status: string;
  unresolved: { id: string; name: string; why: string }[];
  /** Never automatic: what a person has to settle before this rate could be published. */
  releasable: boolean;
  blockers: string[];
};

/** The margin a source keeps when all its credits go to one kind of work at a rate. */
export function marginAt(source: FundingSource, credits: number, jobMicros: number): number | null {
  if (source.revenueCents <= 0 || source.feesCents === null || source.nonCreditCents === null || credits <= 0) return null;
  const jobsMicros = (source.credits / credits) * jobMicros;
  return marginBps(source.revenueCents, source.feesCents + source.nonCreditCents + Math.ceil(jobsMicros / MICROS_PER_CENT));
}

/** A rate for a format, designed at the top of the target band and checked against the floor on every source that can pay for it. */
export function formatAdvice(format: Format, options: { costs?: Record<Component, Cost>; sources?: readonly FundingSource[]; targetBps?: number; reserveBps?: number; measured?: { delivered: number; costPerDelivered: Cost } | null } = {}): FormatAdvice {
  const sources = options.sources ?? fundingSources();
  const targetBps = options.targetBps ?? TARGETS.targetHighBps;
  const enough = options.measured && options.measured.delivered >= MIN_DELIVERED && options.measured.costPerDelivered.micros !== null ? options.measured.costPerDelivered : null;
  // A measured cost per finished ad already includes the attempts that failed, so no reserve goes on top of it.
  const cost = enough ?? formatCost(format, options.costs);
  const plannedMicros = cost.micros === null ? null : enough ? cost.micros : withReserve(cost.micros, options.reserveBps ?? PLANNING_RESERVE_BPS);
  const at = plannedMicros === null ? null : universalCredits(plannedMicros, sources, targetBps);
  const floor = plannedMicros === null ? null : universalCredits(plannedMicros, sources, TARGETS.floorBps);
  const limiting = sources.find((source) => source.id === at?.limitedBy) ?? null;
  const expected = limiting && at?.credits ? marginAt(limiting, at.credits, plannedMicros!) : null;
  const stress = limiting && at?.credits ? marginAt(limiting, at.credits, Math.ceil((plannedMicros! * (10_000 + STRESS_BPS)) / 10_000)) : null;
  const blockers: string[] = [];
  if (cost.micros === null) blockers.push(`A cost isn't known: ${cost.source}`);
  if (cost.label === "ASSUMED" || cost.label === "SIMULATED") blockers.push("Part of the cost is assumed. Run a controlled live test and use what it costs.");
  if (!enough) blockers.push(`Fewer than ${MIN_DELIVERED} of these have been finished, so retries and failures aren't measured.`);
  if (!at?.credits) blockers.push("No source of credits can pay for it at this target.");
  if (expected !== null && expected < TARGETS.floorBps) blockers.push("It misses the 70% floor on the source that decides the rate.");
  if (stress !== null && stress < TARGETS.floorBps) blockers.push("It falls under the 70% floor if costs run half again higher.");
  return { format, cost, plannedMicros, recommendedCredits: at?.credits ?? null, limitedBy: at?.limitedBy ?? null, floorCredits: floor?.credits ?? null, expectedMarginBps: expected, stressMarginBps: stress, status: cost.micros === null ? "Unknown: a cost is missing" : marginStatus(expected).label, unresolved: at?.unresolved ?? [], releasable: blockers.length === 0, blockers };
}

/** Finished ads of one kind needed before its measured cost is used instead of the planned one. */
export const MIN_DELIVERED = 20;

export const allAdvice = (options?: Parameters<typeof formatAdvice>[1]) => FORMATS.map((format) => formatAdvice(format, options));

/** An ad laid out from what the company already has: up to 30 seconds, two shapes, nothing new. */
const LAYOUT_RECIPE: Recipe = { render: 2, render_second: 60, storage: 2 };
const AD_TASK = { static: "static_ad", carousel: "carousel_ad", before_after: "before_after_ad", animated: "animated_ad", narrated: "narrated_ad", presenter: "presenter_ad", cinematic: "cinematic_ad" } as const satisfies Record<Format, Task>;

/** The rates a proposed card would carry. A draft to read: no setting can select it (lib/billing/creditEconomics.ts). */
export function proposedAdRates(): Partial<Record<Task, number | null>> {
  const rates: Partial<Record<Task, number | null>> = { layout_ad: universalCredits(withReserve(recipeCost(LAYOUT_RECIPE).micros!, PLANNING_RESERVE_BPS), fundingSources(), TARGETS.targetHighBps).credits };
  for (const row of allAdvice()) rates[AD_TASK[row.format]] = row.recommendedCredits;
  return rates;
}

// ── The rate simulator ────────────────────────────────────────────────────────────────────────────

export const SIMULATED_COMPANIES = [10, 25, 50, 100, 150] as const;
export type SimulationInput = {
  /** Shares of paying companies on each source, in basis points. They need not add to 100%: they are weighed against each other. */
  mix: Partial<Record<"operate" | "operate_early" | "expand", number>>;
  /** Of each month's included credits, the share used, in basis points. */
  usageBps: number;
  /** Of the credits used, the share spent on creative sets, in basis points. The rest is other agents' work. */
  creativeShareBps: number;
  /** What creative work costs for each credit it charges, in millionths of a dollar. */
  creativeMicrosPerCredit: number;
  /** What every other agent's work costs for each credit it charges. */
  otherMicrosPerCredit: number;
  /** Paid attempts that didn't end in an ad, as a share of creative cost, in basis points. */
  retryBps: number;
  /** Running the business, kept apart from gross margin. */
  overheadCents: number;
};
export type SimulationRow = { companies: number; revenueCents: number; feesCents: number; nonCreditCents: number; creativeCents: number; otherCents: number; grossProfitCents: number; grossMarginBps: number | null; status: string; overheadCents: number; operatingResultCents: number };

export function simulateRates(input: SimulationInput, companies: readonly number[] = SIMULATED_COMPANIES): SimulationRow[] {
  const sources = fundingSources();
  const picked = (Object.entries(input.mix) as [string, number][]).filter(([, share]) => share > 0).map(([id, share]) => ({ source: sources.find((row) => row.id === id)!, share }));
  const whole = picked.reduce((sum, row) => sum + row.share, 0);
  return companies.map((count) => {
    let revenueCents = 0;
    let feesCents = 0;
    let nonCreditCents = 0;
    let credits = 0;
    // Whole companies, so ten customers are never split into fractions: the largest group takes the remainder.
    let left = count;
    [...picked].sort((a, b) => a.share - b.share).forEach((row, index) => {
      const n = index === picked.length - 1 ? left : Math.min(left, Math.round((count * row.share) / Math.max(1, whole)));
      left -= n;
      revenueCents += n * row.source.revenueCents;
      feesCents += n * (row.source.feesCents ?? 0);
      nonCreditCents += n * (row.source.nonCreditCents ?? 0);
      credits += Math.ceil((n * row.source.credits * input.usageBps) / 10_000);
    });
    const creative = Math.ceil((credits * input.creativeShareBps) / 10_000);
    const creativeCents = Math.ceil((creative * input.creativeMicrosPerCredit * (10_000 + input.retryBps)) / 10_000 / MICROS_PER_CENT);
    const otherCents = Math.ceil(((credits - creative) * input.otherMicrosPerCredit) / MICROS_PER_CENT);
    const costs = feesCents + nonCreditCents + creativeCents + otherCents;
    const bps = marginBps(revenueCents, costs);
    return { companies: count, revenueCents, feesCents, nonCreditCents, creativeCents, otherCents, grossProfitCents: revenueCents - costs, grossMarginBps: bps, status: marginStatus(bps).label, overheadCents: input.overheadCents, operatingResultCents: revenueCents - costs - input.overheadCents };
  });
}
