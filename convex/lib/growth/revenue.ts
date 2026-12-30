/**
 * Growth revenue (docs/growth/00-architecture.md, "Revenue"). Pure.
 *
 * MRR is not cash. It is the recurring monthly price of each subscription that is active now, from Selestial's
 * billing record (billingAccounts.autumnPlanId), at the plan's recurring price:
 *
 *   - Operate's early-user price is $249, or $199 for a company that bought it before December 30, 2026 (each its own Autumn plan); Operate $349; Expand $699; Recruiter $69.
 *   - Enterprise: the company's own contract price (enterpriseContracts), not a list price.
 *   - Recruiter's booked-demo introductory price ($39 for the first month) counts at Recruiter's recurring $69:
 *     the intro month is a one-off reduction, not the run rate.
 *   - Every plan on sale is billed monthly. There is no annual plan; if one is added, its price must be divided by 12
 *     here and the change recorded in this file.
 *   - Coupon discounts applied in Stripe are not on the billing record, so MRR is at plan price and says so.
 *   - A subscription set to end at period end still counts until it ends; a past-due one is counted and flagged.
 *   - Currency: every plan is priced in USD. Cash figures are kept per currency and never converted.
 *
 * Movements (new, expansion, contraction, churn, reactivation) come from Selestial's own MRR change ledger
 * (growthMrrChanges), written whenever a company's recurring price changes. The first observation of a company that
 * was already paying is a baseline, never "new". Movements exist only from the ledger's first entry onward; the
 * report says from when.
 */
import { earlyCentsOf, ENTERPRISE_PREFIX, isComplimentaryAutumnPlan, isEarlyAutumnPlan, PLANS, planIdFromAutumn, RECRUITER_INTRO } from "../billing/catalog";

export function recurringMonthlyCents(autumnPlanId: string | null | undefined): number | null {
  if (!autumnPlanId) return null;
  // Complimentary (Founding Partner): no recurring revenue while it runs.
  if (isComplimentaryAutumnPlan(autumnPlanId)) return 0;
  // Negotiated per company: its contract says what it pays (growthRevenue.ts reads it), never the list price of Expand.
  if (autumnPlanId.startsWith(ENTERPRISE_PREFIX)) return null;
  if (isEarlyAutumnPlan(autumnPlanId)) return earlyCentsOf(autumnPlanId);
  const plan = planIdFromAutumn(autumnPlanId);
  if (!plan) return null;
  if (autumnPlanId === "recruiter_intro" || plan === RECRUITER_INTRO.plan) return PLANS.recruiter.monthlyCents;
  return PLANS[plan].monthlyCents;
}

export type MrrKind = "baseline" | "new" | "expansion" | "contraction" | "churn" | "reactivation";

/**
 * What a change in one company's recurring price is. `paidBefore`: the ledger has an earlier non-zero entry for it.
 * `firstObservation`: the ledger has never seen it.
 */
export function classifyChange(fromCents: number, toCents: number, ctx: { paidBefore: boolean; firstObservation: boolean; acquiredInWindow: boolean }): MrrKind | null {
  if (fromCents === toCents) return null;
  if (fromCents === 0 && toCents > 0) {
    if (ctx.firstObservation && !ctx.acquiredInWindow) return "baseline";
    return ctx.paidBefore ? "reactivation" : "new";
  }
  if (toCents === 0) return "churn";
  return toCents > fromCents ? "expansion" : "contraction";
}

export type Movement = { kind: MrrKind; deltaCents: number };
export function summarizeMovements(rows: readonly Movement[]) {
  const out: Record<MrrKind, { count: number; cents: number }> = { baseline: { count: 0, cents: 0 }, new: { count: 0, cents: 0 }, expansion: { count: 0, cents: 0 }, contraction: { count: 0, cents: 0 }, churn: { count: 0, cents: 0 }, reactivation: { count: 0, cents: 0 } };
  for (const row of rows) {
    out[row.kind].count += 1;
    out[row.kind].cents += row.deltaCents;
  }
  return out;
}

/** Cash by kind from revenueEvents, kept per currency. Refunds are their own line, never netted silently. */
export type CashKind = "first_payment" | "renewal" | "upgrade" | "plan_change" | "credit_purchase" | "messaging_purchase" | "refund" | "cancellation";
export function summarizeCash(rows: readonly { kind: CashKind; valueCents: number; currency: string }[]) {
  const add = (bucket: Record<string, number>, currency: string, cents: number) => {
    bucket[currency.toUpperCase()] = (bucket[currency.toUpperCase()] ?? 0) + cents;
  };
  const subscription: Record<string, number> = {};
  const variable: Record<string, number> = {};
  const refunds: Record<string, number> = {};
  let cancellations = 0;
  for (const row of rows) {
    if (row.kind === "first_payment" || row.kind === "renewal" || row.kind === "upgrade" || row.kind === "plan_change") add(subscription, row.currency, row.valueCents);
    else if (row.kind === "credit_purchase" || row.kind === "messaging_purchase") add(variable, row.currency, row.valueCents);
    else if (row.kind === "refund") add(refunds, row.currency, row.valueCents);
    else if (row.kind === "cancellation") cancellations += 1;
  }
  const collected: Record<string, number> = {};
  for (const bucket of [subscription, variable]) for (const [currency, cents] of Object.entries(bucket)) add(collected, currency, cents);
  return { subscription, variable, oneTime: {} as Record<string, number>, collected, refunds, cancellations };
}

/** CAC only from recorded spend, and only when there is spend and at least one new customer in the same window. */
export function cac(spendCents: number | null, newCustomers: number): { cents: number | null; why: string | null } {
  if (spendCents === null || spendCents <= 0) return { cents: null, why: "No acquisition spend is recorded for this window." };
  if (newCustomers === 0) return { cents: null, why: "No new paying customers in this window." };
  return { cents: Math.round(spendCents / newCustomers), why: null };
}
