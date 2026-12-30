/**
 * The staff page's figures (convex/platformEconomics.ts), worked out from records. Pure.
 *
 * Money collected, AI cost, messaging cost and shared bills are RECORDED. Card fees and support time aren't recorded anywhere
 * yet, so they are planning figures and every row says which part of its cost that is. A goal is shown beside a figure and
 * never in place of one: with nothing recorded, the figure is null.
 */
import { deliveryMargin, marginBand, PLANNING_FEES, type MarginBand } from "./delivery";
import { GOALS } from "./forecast";

const DAY = 86_400_000;
const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);

export type CompanyFacts = {
  id: string;
  /** Kept of what was collected in the month, in dollars. Null: billing couldn't say. */
  revenue: number | null;
  mrr: number | null;
  /** From the ledger: a cost the provider reported. */
  aiSettled: number;
  /** Held for calls still running, and for calls whose cost nobody knows. Counted as cost until known. */
  aiOutstanding: number;
  messaging: number;
  support: number;
  usage: number;
  shared: number;
  /** AI calls that recorded no cost at all. */
  uncostedCalls: number;
};

export type CompanyFigures = CompanyFacts & {
  fees: number;
  cost: number;
  deliveryMargin: number | null;
  /** The repo's older measure: collected money less AI and messaging. */
  grossMargin: number | null;
  contribution: number | null;
  loss: number;
  band: MarginBand | "unknown";
  /** The share of this cost that comes from records, not planning figures. */
  recordedShare: number;
};

export function companyFigures(row: CompanyFacts): CompanyFigures {
  const revenue = row.revenue;
  const ai = row.aiSettled + row.aiOutstanding;
  const fees = revenue && revenue > 0 ? revenue * PLANNING_FEES.percent + PLANNING_FEES.fixed : 0;
  const direct = ai + row.messaging + row.support + row.usage + fees;
  const cost = direct + row.shared;
  const margin = revenue === null ? null : deliveryMargin({ revenue, ai, support: row.support, usage: row.usage, shared: row.shared, other: row.messaging });
  const contribution = revenue === null ? null : revenue - direct;
  return {
    ...row,
    fees,
    cost,
    deliveryMargin: margin,
    grossMargin: revenue ? (revenue - ai - row.messaging) / revenue : null,
    contribution,
    // Under half a cent is rounding, not a loss.
    loss: revenue === null || cost - revenue < 0.005 ? 0 : cost - revenue,
    band: revenue === null ? "unknown" : marginBand(margin),
    recordedShare: cost > 0 ? (row.aiSettled + row.messaging) / cost : 1,
  };
}

/** Everyone together. Weighted by money: a mean of percentages would let forty small companies hide one large loss. */
export function portfolioTotals(rows: readonly CompanyFigures[]) {
  const known = rows.filter((row) => row.revenue !== null);
  const sum = (pick: (row: CompanyFigures) => number, from = rows) => from.reduce((total, row) => total + pick(row), 0);
  const revenue = sum((row) => row.revenue ?? 0, known);
  const cost = sum((row) => row.cost, known);
  const ai = sum((row) => row.aiSettled + row.aiOutstanding, known);
  const messaging = sum((row) => row.messaging, known);
  return {
    companies: rows.length,
    unknownRevenue: rows.length - known.length,
    mrr: sum((row) => row.mrr ?? 0),
    revenue,
    cost,
    aiSettled: sum((row) => row.aiSettled),
    aiOutstanding: sum((row) => row.aiOutstanding),
    support: sum((row) => row.support),
    deliveryMargin: revenue > 0 ? (revenue - cost) / revenue : null,
    grossMargin: revenue > 0 ? (revenue - ai - messaging) / revenue : null,
    contribution: sum((row) => row.contribution ?? 0, known),
    /** What companies that pay less than they cost lose, added up on their own. */
    losses: sum((row) => row.loss, known),
    losing: known.filter((row) => row.loss > 0).length,
    recordedShare: cost > 0 ? sum((row) => row.aiSettled + row.messaging, known) / cost : 1,
    uncostedCalls: sum((row) => row.uncostedCalls),
  };
}

/** The tenth of companies whose AI costs the most, at least one when anyone has any. */
export function dearest(rows: readonly { id: string; aiSettled: number; aiOutstanding: number }[]): Set<string> {
  const spent = rows.filter((row) => row.aiSettled + row.aiOutstanding > 0).sort((a, b) => b.aiSettled + b.aiOutstanding - (a.aiSettled + a.aiOutstanding));
  return new Set(spent.slice(0, Math.ceil(spent.length / 10)).map((row) => row.id));
}

// ── Customers over time ─────────────────────────────────────────────────────────────────────────

export type MrrChange = { companyId: string; fromCents: number; toCents: number; kind: string; at: number };
/** What a company paid a month on a day: the last change up to then. */
export function mrrOn(changes: readonly MrrChange[], at: number): number {
  let cents = 0;
  for (const row of changes) if (row.at <= at) cents = row.toCents;
  return cents;
}

export type CustomerFacts = { companyId: string; signedUpAt: number; trialAt: number | null; firstOutcomeAt: number | null; contribution: number | null };
const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);
const median = (values: readonly number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** A trial counts once it has had time to turn into a payment: seven days, and a few for the card. */
export const TRIAL_SETTLES_DAYS = 10;

/** What customers did, grouped by the month they first paid. Someone too new for a question isn't in its answer. */
export function customerCohorts(customers: readonly CustomerFacts[], changes: readonly MrrChange[], now: number) {
  const by = new Map<string, MrrChange[]>();
  for (const row of [...changes].sort((a, b) => a.at - b.at)) by.set(row.companyId, [...(by.get(row.companyId) ?? []), row]);
  const paidAt = new Map<string, number>();
  for (const [id, rows] of by) {
    const first = rows.find((row) => row.fromCents === 0 && row.toCents > 0 && row.kind !== "baseline") ?? rows.find((row) => row.toCents > 0);
    if (first) paidAt.set(id, first.at);
  }
  const months = new Map<string, CustomerFacts[]>();
  for (const row of customers) {
    const paid = paidAt.get(row.companyId);
    if (paid !== undefined) months.set(monthOf(paid), [...(months.get(monthOf(paid)) ?? []), row]);
  }
  const stayed = (rows: readonly CustomerFacts[], days: number) => {
    const old = rows.filter((row) => now - paidAt.get(row.companyId)! >= days * DAY);
    return ratio(old.filter((row) => mrrOn(by.get(row.companyId)!, paidAt.get(row.companyId)! + days * DAY) > 0).length, old.length);
  };
  const cohorts = [...months]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([month, rows]) => {
      const known = rows.filter((row) => row.contribution !== null);
      return { month, customers: rows.length, day30: stayed(rows, 30), day60: stayed(rows, 60), day90: stayed(rows, 90), payingNow: rows.filter((row) => mrrOn(by.get(row.companyId)!, now) > 0).length, contributionEach: known.length === rows.length && rows.length ? known.reduce((sum, row) => sum + row.contribution!, 0) / rows.length : null };
    });

  const monthAgo = now - 30 * DAY;
  let startCents = 0;
  let keptCents = 0;
  let grewCents = 0;
  let began = 0;
  let left = 0;
  for (const rows of by.values()) {
    const then = mrrOn(rows, monthAgo);
    if (then <= 0) continue;
    const cents = mrrOn(rows, now);
    began += 1;
    if (cents === 0) left += 1;
    startCents += then;
    keptCents += cents;
    grewCents += Math.max(0, cents - then);
  }
  const trials = customers.filter((row) => row.trialAt !== null);
  const settled = trials.filter((row) => now - row.trialAt! >= TRIAL_SETTLES_DAYS * DAY);
  const outcomes = customers.flatMap((row) => (row.firstOutcomeAt !== null && row.firstOutcomeAt >= row.signedUpAt ? [(row.firstOutcomeAt - row.signedUpAt) / DAY] : []));
  return {
    cohorts,
    last30: { payingAtStart: began, left, churn: ratio(left, began), expansion: ratio(grewCents, startCents), netRevenueRetention: ratio(keptCents, startCents) },
    trials: { started: trials.length, decided: settled.length, paid: settled.filter((row) => paidAt.has(row.companyId)).length, conversion: ratio(settled.filter((row) => paidAt.has(row.companyId)).length, settled.length) },
    firstOutcome: { companies: outcomes.length, of: customers.length, medianDays: median(outcomes) },
    goals: GOALS,
  };
}

/** Payback and lifetime value from what was recorded. Null whenever a part is missing: a goal never fills it in. */
export function unitEconomics(input: { cacUsd: number | null; contributionEach: number | null; churn: number | null }) {
  const { cacUsd, contributionEach, churn } = input;
  return {
    paybackMonths: cacUsd !== null && contributionEach !== null && contributionEach > 0 ? cacUsd / contributionEach : null,
    /** Contribution a month over the rate customers leave. Needs someone to have left: with none, it isn't known. */
    lifetimeUsd: contributionEach !== null && churn !== null && churn > 0 ? contributionEach / churn : null,
    ltvToCac: cacUsd && contributionEach !== null && churn !== null && churn > 0 ? contributionEach / churn / cacUsd : null,
  };
}
