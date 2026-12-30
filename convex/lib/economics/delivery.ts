/**
 * Delivery margin: what is left of a payment after everything it takes to serve the company, AI included
 * (docs/economics/12-delivery-margin.md). Beside the repo's gross margin (margin.ts), which leaves support and shared bills
 * out; this one leaves nothing out.
 *
 *   delivery margin  = (R − N − AI) / R
 *   AI room at m     = R × (1 − m) − N
 *   plan budget      = min($50, approved plan limit, max(0, AI room))
 *   lowest price     = (AI + other dollar costs) / (1 − m − percentage fees)
 *
 * Dollars at full precision; only the last step that shows a figure rounds it. Everything here is a projection from stated
 * assumptions. A margin Selestial actually made is computed from records (convex/platformEconomics.ts), never here.
 */
import type { Task } from "../billing/rateCards";
import { HARD_LIMIT_MICROS, OPERATING_LIMIT_MICROS } from "../aiBudget/policy";
import { SUPPORT_USD } from "../billing/simulatorAssumptions";
import { infrastructureMonth, PER_COMPANY_USAGE } from "./infrastructure";
import type { Label } from "./margin";
import { offer } from "./offers";
import { bases, month, RECRUITER_SUPPORT_CENTS, type Basis, type CompanyPercentile } from "./platformSimulator";

export const HARD_USD = HARD_LIMIT_MICROS / 1_000_000;
export const OPERATING_USD = OPERATING_LIMIT_MICROS / 1_000_000;

/** The brief's rules: the delivery target, the aim, and the level below which an offer isn't released as it is. */
export const DELIVERY = { floor: 0.65, target: 0.75, aim: 0.8 } as const;
export const MARGIN_LEVELS = [DELIVERY.floor, DELIVERY.target, DELIVERY.aim] as const;

/** What a dollar of revenue and a payment cost to take. 2.9% card processing and 0.7% billing; not measured yet. */
export type Fees = { percent: number; fixed: number };
export const PLANNING_FEES: Fees & { label: Label; source: string } = { percent: 0.036, fixed: 0.3, label: "ASSUMED", source: "2.9% + 30¢ card processing and 0.7% billing, the brief's planning figures. No live charge has been measured." };

/** Bills that don't belong to one company: hosting, database, email, and the optional custom-domain add-on. */
export const SHARED_USD = { value: 85.55, domainAddOn: 20, label: "ASSUMED" as Label, source: "The brief's monthly total, with the $20 custom-domain add-on that is only paid if it is turned on. The Clerk and Autumn bills are unknown and not in it." };
/** Hosting and database use one company adds. */
export const USAGE_USD = PER_COMPANY_USAGE.hostingCents.value / 100;

/** The shared bills at a scale: the planning total, plus what providers meter once their included amounts are used up. */
export function sharedUsd(companies: number, domainAddOn = true): number {
  const infra = infrastructureMonth(companies);
  const metered = infra.lines.filter((line) => line.item.startsWith("Convex ") && !line.item.startsWith("Convex Professional")).reduce((sum, line) => sum + line.cents, 0);
  const email = infra.lines.find((line) => line.item === "Resend")!.cents - 2_000;
  return SHARED_USD.value - (domainAddOn ? 0 : SHARED_USD.domainAddOn) + (metered + Math.max(0, email)) / 100;
}

/** Support per company. Each plan has its own figure: Operate's twenty minutes say nothing about Recruiter or Launch. */
export function supportUsd(offerId: string): { value: number; label: Label; source: string } {
  const plan = offer(offerId).plan;
  if (plan === "recruiter") return { value: RECRUITER_SUPPORT_CENTS / 100, label: "ASSUMED", source: "About 5 minutes a month at $25 an hour." };
  const row = SUPPORT_USD[(plan ?? "operate") as keyof typeof SUPPORT_USD];
  return { value: row.value, label: "ASSUMED", source: row.source };
}

export type CompanyCosts = {
  /** R: what is kept of the payments, after discounts, credits and refunds. */
  revenue: number;
  ai: number;
  support: number;
  usage: number;
  shared: number;
  /** Payments taken in the month: a plan renewal is one, each credit pack another. */
  payments?: number;
  other?: number;
  fees?: Fees;
};

export const feesUsd = (revenue: number, payments = 1, fees: Fees = PLANNING_FEES): number => (revenue > 0 ? revenue * fees.percent + payments * fees.fixed : 0);
/** N: everything but AI. */
export const nonAiUsd = (row: CompanyCosts): number => feesUsd(row.revenue, row.payments, row.fees) + row.support + row.usage + row.shared + (row.other ?? 0);
export const costUsd = (row: CompanyCosts): number => nonAiUsd(row) + row.ai;
/** Null with no revenue: that is a subsidy in dollars, never a percentage. */
export const deliveryMargin = (row: CompanyCosts): number | null => (row.revenue > 0 ? (row.revenue - costUsd(row)) / row.revenue : null);
/** Below zero: the offer can't make this margin with no AI at all. */
export const aiRoomUsd = (row: Omit<CompanyCosts, "ai">, margin: number): number => row.revenue * (1 - margin) - nonAiUsd({ ...row, ai: 0 });
export function planBudgetUsd(row: Omit<CompanyCosts, "ai">, margin: number, approvedLimit = OPERATING_USD): { usd: number; feasible: boolean } {
  const room = aiRoomUsd(row, margin);
  return { usd: Math.min(HARD_USD, approvedLimit, Math.max(0, room)), feasible: room > 0 };
}
/** Null when the margin and the percentage fee leave nothing of a dollar. */
export function minimumPriceUsd(row: Pick<CompanyCosts, "ai" | "support" | "usage" | "shared" | "other" | "payments" | "fees">, margin: number): number | null {
  const fees = row.fees ?? PLANNING_FEES;
  const left = 1 - margin - fees.percent;
  if (left <= 0) return null;
  return (row.ai + row.support + row.usage + row.shared + (row.other ?? 0) + (row.payments ?? 1) * fees.fixed) / left;
}

export type MarginBand = "aim" | "target" | "watch" | "problem" | "subsidy";
/** The staff bands. Under 65% is a problem with the release or the price, not a number to live with. */
export const marginBand = (margin: number | null): MarginBand => (margin === null ? "subsidy" : margin >= DELIVERY.aim ? "aim" : margin >= DELIVERY.target ? "target" : margin >= DELIVERY.floor ? "watch" : "problem");

// ── Demand, and what the monthly limit does to it ───────────────────────────────────────────────

/** Work whose highest possible price couldn't be proven, so the ceiling refuses it (docs/economics/11-ai-ceiling.md). */
export const BLOCKED_TASKS: ReadonlySet<Task> = new Set<Task>(["video_generation", "image_generation", "image_edit", "research_brief"]);

/**
 * What goes first when a month's room is short. Someone is waiting for the first group; the second can be done by the
 * workflows that follow rules; the third can wait for next month without harm.
 */
const FIRST: readonly Task[] = ["chat_response_standard", "chat_response_advanced", "sales_message_reading", "care_message_reading", "hiring_message_reading", "follow_up_draft", "hiring_reply_draft"];
const LAST: readonly Task[] = ["campaign_generation", "retention_assessment", "knowledge_preview_answer"];
const priority = (task: Task) => (FIRST.includes(task) ? 0 : LAST.includes(task) ? 2 : 1);

export type Protected = {
  /** What the company's work would cost if nothing held it back. */
  demandUsd: number;
  /** Of that, work the ceiling refuses whatever the room. Reported apart: it is not a saving. */
  blockedUsd: number;
  spentUsd: number;
  deferredUsd: number;
  /** Shares of the units of work asked for. */
  completedShare: number;
  firstCompletedShare: number;
  deferredUnits: number;
  blockedUnits: number;
};

/** One month's work under a limit, the most needed first. Nothing over the limit is counted as done. */
export function underLimit(tasks: readonly { task: Task; units: number; usd: number }[], limitUsd: number, blocked: ReadonlySet<Task> = BLOCKED_TASKS): Protected {
  const demandUsd = tasks.reduce((sum, row) => sum + row.usd, 0);
  const all = tasks.reduce((sum, row) => sum + row.units, 0);
  const refused = tasks.filter((row) => blocked.has(row.task));
  let left = limitUsd;
  let doneUnits = 0;
  let firstDone = 0;
  let firstAll = 0;
  let deferredUnits = 0;
  // Cheapest first within a group: it finishes the most work for the same money.
  const rows = tasks.filter((row) => !blocked.has(row.task)).sort((a, b) => priority(a.task) - priority(b.task) || a.usd / Math.max(1e-9, a.units) - b.usd / Math.max(1e-9, b.units));
  for (const row of rows) {
    const share = row.usd <= left ? 1 : row.usd > 0 ? Math.max(0, left / row.usd) : 1;
    left -= row.usd * share;
    doneUnits += row.units * share;
    deferredUnits += row.units * (1 - share);
    if (priority(row.task) === 0) {
      firstAll += row.units;
      firstDone += row.units * share;
    }
  }
  const spentUsd = limitUsd - left;
  const blockedUsd = refused.reduce((sum, row) => sum + row.usd, 0);
  return { demandUsd, blockedUsd, spentUsd, deferredUsd: Math.max(0, demandUsd - blockedUsd - spentUsd), completedShare: all ? doneUnits / all : 1, firstCompletedShare: firstAll ? firstDone / firstAll : 1, deferredUnits, blockedUnits: refused.reduce((sum, row) => sum + row.units, 0) };
}

export const LOADS = [
  { id: "ordinary", label: "Ordinary month", percentile: "P50" as CompanyPercentile },
  { id: "heavy", label: "Heavy company (P90)", percentile: "P90" as CompanyPercentile },
  { id: "peak", label: "Peak (P99)", percentile: "P99" as CompanyPercentile },
  { id: "full_credits", label: "Every included credit used", utilization: 1 },
  { id: "one_expensive", label: "Every credit on the dearest task", utilization: 1, dearest: true },
] as const;
export type LoadId = (typeof LOADS)[number]["id"];

export const basisOf = (id: "today" | "optimized"): Basis => bases().find((row) => row.id === id)!;

/** What a company on an offer asks of AI in a month, or in a trial's days. Free and trial offers stop at their credits. */
export function demandOf(offerId: string, load: LoadId = "ordinary", basis: Basis = basisOf("optimized")): { task: Task; units: number; usd: number; credits: number }[] {
  const row = LOADS.find((candidate) => candidate.id === load)!;
  const days = offer(offerId).trialDays;
  const result = month({ offerId, basis, ...(days ? { days } : {}), ...("percentile" in row ? { percentile: row.percentile } : {}), ...("utilization" in row ? { utilization: row.utilization } : {}) });
  if (!("dearest" in row)) return result.tasks;
  // The mix stops mattering when someone spends it all on one thing: the task that costs the most per credit.
  const priced = result.tasks.filter((task) => task.credits > 0 && !BLOCKED_TASKS.has(task.task)).sort((a, b) => b.usd / b.credits - a.usd / a.credits);
  const top = priced[0];
  if (!top) return result.tasks;
  const times = (offer(offerId).credits ?? 0) / top.credits;
  return [{ task: top.task, units: top.units * times, usd: top.usd * times, credits: top.credits * times }];
}

// ── A cohort ────────────────────────────────────────────────────────────────────────────────────

export type CohortLine = { offerId: string; count: number; priceUsd?: number; aiUsd?: number; limitUsd?: number };
export type Cohort = { companies: number; revenue: number; ai: number; nonAi: number; cost: number; margin: number | null; contribution: number };

/** Several companies together, weighted by what they pay. Shared bills are split equally between them. */
export function cohort(lines: readonly CohortLine[], options: { fees?: Fees; supportTimes?: number; sharedUsd?: number; refundShare?: number; load?: LoadId } = {}): Cohort {
  const companies = lines.reduce((sum, line) => sum + line.count, 0);
  const shared = options.sharedUsd ?? sharedUsd(companies);
  let revenue = 0;
  let ai = 0;
  let nonAi = companies ? shared : 0;
  for (const line of lines) {
    const price = line.priceUsd ?? (offer(line.offerId).revenueCents ?? 0) / 100;
    const kept = price * (1 - (options.refundShare ?? 0));
    const spend = line.aiUsd ?? underLimit(demandOf(line.offerId, options.load), line.limitUsd ?? OPERATING_USD).spentUsd;
    revenue += kept * line.count;
    ai += spend * line.count;
    // A refunded payment's fee isn't given back.
    nonAi += line.count * (feesUsd(price, 1, options.fees) + supportUsd(line.offerId).value * (options.supportTimes ?? 1) + USAGE_USD);
  }
  const cost = ai + nonAi;
  return { companies, revenue, ai, nonAi, cost, margin: revenue > 0 ? (revenue - cost) / revenue : null, contribution: revenue - (cost - (companies ? shared : 0)) };
}

/** One offer at a scale: the most AI each margin allows, and the lowest price that carries the AI its work needs. */
export function offerAt(input: { offerId: string; companies: number; priceUsd?: number; aiUsd?: number; limitUsd?: number }) {
  const revenue = input.priceUsd ?? (offer(input.offerId).revenueCents ?? 0) / 100;
  const base = { revenue, support: supportUsd(input.offerId).value, usage: USAGE_USD, shared: sharedUsd(input.companies) / input.companies };
  const demand = underLimit(demandOf(input.offerId), input.limitUsd ?? OPERATING_USD);
  const ai = input.aiUsd ?? demand.spentUsd;
  return {
    revenue,
    ai,
    demand,
    margin: deliveryMargin({ ...base, ai }),
    rooms: MARGIN_LEVELS.map((level) => ({ level, room: aiRoomUsd(base, level), budget: planBudgetUsd(base, level).usd })),
    prices: MARGIN_LEVELS.map((level) => ({ level, price: minimumPriceUsd({ ...base, ai }, level) })),
  };
}

/** Months with no revenue: what each paying company that came out of them cost to win. */
export function trialSubsidy(input: { aiUsd: number; supportUsd: number; conversion: number }): { perTrial: number; perCustomer: number | null } {
  const perTrial = input.aiUsd + input.supportUsd + USAGE_USD;
  return { perTrial, perCustomer: input.conversion > 0 ? perTrial / input.conversion : null };
}
