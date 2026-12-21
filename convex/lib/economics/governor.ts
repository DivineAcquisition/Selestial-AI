/**
 * The cost governor (docs/economics/07-cost-governor.md): watches each company's AI provider cost against the budget its
 * plan leaves at the target margin, and says what it would do. Pure: the decision is here, the record keeping in
 * governorStore.ts.
 *
 * Three rules hold in every mode:
 *  1. Work a person asked for, and work the company paid credits for, is never refused or degraded by the governor.
 *     Credits and plan limits (lib/billing) are the customer's entitlement; the governor is Selestial's internal margin
 *     control and never stands in for them.
 *  2. Only discretionary work Selestial starts on its own (daily sweeps, background checks) can be deferred, and only in
 *     "enforce" mode. Deferred work waits for the next day; nothing is dropped silently, and every deferral is recorded.
 *  3. The setting COST_GOVERNOR is "observe" (the default, also when unset or unrecognised: record what it would do,
 *     change nothing for anyone), "off" (nothing is recorded) or "enforce". Enforce needs the owner's decision and the
 *     exact word; observing changes no work, credit or price, so it is the safe default.
 */
import { maxProviderBudgetCents, type PaymentFees } from "./margin";

export const GOVERNOR_VERSION = "governor-2026-12-16";

export type GovernorMode = "off" | "observe" | "enforce";

export function governorMode(env: Record<string, string | undefined> = process.env): GovernorMode {
  const value = env.COST_GOVERNOR?.trim().toLowerCase();
  return value === "off" || value === "enforce" ? value : "observe";
}

/** Shares of the month's provider budget, in basis points, at which the governor acts. */
export const THRESHOLDS_BPS = [5_000, 7_000, 8_500, 9_500, 10_000] as const;
export type Threshold = (typeof THRESHOLDS_BPS)[number];

export type WorkKind = "requested" | "paid" | "discretionary";

export type GovernorAction = "allow" | "notify" | "prefer_economical" | "defer_discretionary";

export const REASONS = {
  under_budget: "Under half of the month's provider budget.",
  half_budget: "Half of the month's provider budget is used.",
  seventy_budget: "70% of the month's provider budget is used: watch this company.",
  economical_first: "85% used: discretionary work should start on the economical model.",
  defer_discretionary: "95% used: discretionary work waits for the next day.",
  budget_reached: "The month's provider budget is used up: discretionary work waits, and staff should review the account.",
  no_revenue: "No paid plan, so there is no margin budget; cost is tracked as an acquisition subsidy.",
  protected_work: "Requested or paid work is never refused or degraded by the governor.",
} as const;
export type ReasonCode = keyof typeof REASONS;

export type Decision = {
  mode: GovernorMode;
  /** The highest threshold reached, or null under the first. */
  threshold: Threshold | null;
  usedBps: number | null;
  action: GovernorAction;
  reason: ReasonCode;
  /** Whether the action changes anything now: only in enforce mode, and only for discretionary work. */
  applied: boolean;
};

/** The provider budget a month leaves at the target margin: revenue × (1 − target) − card fees − other delivery cost. */
export function monthlyBudgetCents(revenueCents: number | null, targetBps: number, fees: PaymentFees, otherDeliveryCents = 0): number | null {
  if (revenueCents === null || revenueCents <= 0) return null;
  return maxProviderBudgetCents(revenueCents, targetBps, fees, otherDeliveryCents);
}

export function thresholdOf(usedBps: number): Threshold | null {
  let reached: Threshold | null = null;
  for (const threshold of THRESHOLDS_BPS) if (usedBps >= threshold) reached = threshold;
  return reached;
}

export function decide(input: { mode: GovernorMode; spentCents: number; budgetCents: number | null; work: WorkKind }): Decision {
  const { mode, work } = input;
  if (input.budgetCents === null) return { mode, threshold: null, usedBps: null, action: "allow", reason: "no_revenue", applied: false };
  const usedBps = input.budgetCents > 0 ? Math.floor((input.spentCents * 10_000) / input.budgetCents) : 10_000;
  const threshold = thresholdOf(usedBps);
  const base = { mode, threshold, usedBps };
  if (work !== "discretionary") return { ...base, action: "allow", reason: threshold === null ? "under_budget" : "protected_work", applied: false };
  const enforce = mode === "enforce";
  switch (threshold) {
    case null:
      return { ...base, action: "allow", reason: "under_budget", applied: false };
    case 5_000:
      return { ...base, action: "notify", reason: "half_budget", applied: false };
    case 7_000:
      return { ...base, action: "notify", reason: "seventy_budget", applied: false };
    case 8_500:
      return { ...base, action: "prefer_economical", reason: "economical_first", applied: enforce };
    case 9_500:
      return { ...base, action: "defer_discretionary", reason: "defer_discretionary", applied: enforce };
    default:
      return { ...base, action: "defer_discretionary", reason: "budget_reached", applied: enforce };
  }
}
