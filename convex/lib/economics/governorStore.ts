/**
 * Keeping the cost governor's month (lib/economics/governor.ts). Called from the cost record (lib/ai/usage.ts) after each
 * model call and from the daily sweeps before discretionary work. Does nothing while COST_GOVERNOR=off.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { PLANS } from "../billing/catalog";
import { decide, GOVERNOR_VERSION, governorMode, monthlyBudgetCents, thresholdOf, type Decision, type GovernorMode } from "./governor";
import { microsToCents, TARGETS } from "./margin";
import { PAYMENT_FEES } from "./providerPrices";
import { companyRevenue } from "./revenue";

const REVENUE_CHECK_MS = 60 * 60_000;

export const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);

/** The plan's list price. Only a fallback, always ESTIMATED: what a company really pays is companyRevenue (./revenue.ts). */
export function planRevenueCents(company: Pick<Doc<"companies">, "plan"> | null): number | null {
  const plan = company?.plan;
  if (!plan || !(plan in PLANS)) return null;
  return PLANS[plan as keyof typeof PLANS].monthlyCents;
}

async function monthRow(ctx: MutationCtx, companyId: Id<"companies">, month: string, now: number) {
  const row = await ctx.db
    .query("costGovernorMonths")
    .withIndex("by_company_month", (q) => q.eq("companyId", companyId).eq("month", month))
    .unique();
  // This month's budget is read again now and then until an invoice settles it. A month that is over keeps what it had.
  if (row && (row.revenueLabel === "MEASURED" || now - (row.revenueCheckedAt ?? 0) < REVENUE_CHECK_MS || month !== monthOf(now))) return row;
  const revenue = await companyRevenue(ctx, companyId, month, now);
  // Nothing paid is not a budget of nothing: it is tracked as a subsidy, as before.
  const revenueCents = revenue.cents || null;
  const budgetCents = monthlyBudgetCents(revenueCents, TARGETS.targetLowBps, PAYMENT_FEES);
  const facts = { revenueCents, budgetCents, ...(revenue.label === "UNKNOWN" ? {} : { revenueLabel: revenue.label }), revenueBasis: revenue.basis, revenueCheckedAt: now };
  if (row) {
    await ctx.db.patch(row._id, facts);
    return { ...row, ...facts };
  }
  const id = await ctx.db.insert("costGovernorMonths", { companyId, month, knownMicros: 0, unknownCalls: 0, ...facts, highestThresholdBps: null, updatedAt: now });
  return (await ctx.db.get(id))!;
}

/** Adds one call's cost to the company's month and records a newly crossed threshold. Never throws into the caller's work. */
export async function observeCost(ctx: MutationCtx, companyId: Id<"companies">, estimatedMicros: number | null, now = Date.now(), env: Record<string, string | undefined> = process.env, /** The cost of a call already counted as unknown is now known. */ wasUnknown = false): Promise<void> {
  const mode = governorMode(env);
  if (mode === "off") return;
  try {
    const month = monthOf(now);
    const row = await monthRow(ctx, companyId, month, now);
    const knownMicros = row.knownMicros + (estimatedMicros ?? 0);
    const unknownCalls = Math.max(0, row.unknownCalls + (estimatedMicros === null ? 1 : 0) - (wasUnknown ? 1 : 0));
    const used = row.budgetCents === null ? null : row.budgetCents > 0 ? Math.floor((microsToCents(knownMicros) * 10_000) / row.budgetCents) : 10_000;
    const threshold = used === null ? null : thresholdOf(used);
    await ctx.db.patch(row._id, { knownMicros, unknownCalls, updatedAt: now, ...(threshold !== null && threshold !== row.highestThresholdBps ? { highestThresholdBps: threshold } : {}) });
    if (threshold !== null && (row.highestThresholdBps === null || threshold > row.highestThresholdBps)) {
      const decision = decide({ mode, spentCents: microsToCents(knownMicros), budgetCents: row.budgetCents, work: "discretionary" });
      await ctx.db.insert("costGovernorEvents", { companyId, month, kind: "threshold", thresholdBps: threshold, reason: decision.reason, mode, version: GOVERNOR_VERSION, at: now });
    }
  } catch (error) {
    console.error("cost governor: could not record a cost", error);
  }
}

/**
 * Whether discretionary work (a daily sweep) may start now. Always true unless the governor is enforcing and the month is
 * at 95% of its budget or beyond; a deferral is recorded once per company, month and work.
 */
export async function discretionaryAllowed(ctx: MutationCtx, companyId: Id<"companies">, work: string, now = Date.now(), env: Record<string, string | undefined> = process.env): Promise<{ allowed: boolean; decision: Decision | null; mode: GovernorMode }> {
  const mode = governorMode(env);
  if (mode === "off") return { allowed: true, decision: null, mode };
  const month = monthOf(now);
  const row = await ctx.db
    .query("costGovernorMonths")
    .withIndex("by_company_month", (q) => q.eq("companyId", companyId).eq("month", month))
    .unique();
  if (!row) return { allowed: true, decision: null, mode };
  const decision = decide({ mode, spentCents: microsToCents(row.knownMicros), budgetCents: row.budgetCents, work: "discretionary" });
  const defer = decision.action === "defer_discretionary";
  if (defer) {
    const events = await ctx.db
      .query("costGovernorEvents")
      .withIndex("by_company_month", (q) => q.eq("companyId", companyId).eq("month", month))
      .take(200);
    if (!events.some((event) => event.kind === "deferred" && event.work === work && event.mode === mode && event.thresholdBps === decision.threshold)) {
      await ctx.db.insert("costGovernorEvents", { companyId, month, kind: "deferred", thresholdBps: decision.threshold, reason: decision.reason, mode, work, version: GOVERNOR_VERSION, at: now });
    }
  }
  return { allowed: !(defer && decision.applied), decision, mode };
}
