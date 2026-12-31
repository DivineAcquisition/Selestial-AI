/**
 * What the owner pays next, for the bill at the top of Plan & usage. Read from what billing answered: the next payment
 * (convex/cancellation.ts status), the plan's own state, and a change already waiting for the renewal. An amount is given
 * only when it is known; otherwise the page says when the plan renews and what it costs a month.
 */
export type NextBill =
  | { kind: "none" }
  | { kind: "free" }
  | { kind: "overdue" }
  | { kind: "ending"; at: number }
  /** Billing's answer about the next payment is still on its way. */
  | { kind: "loading" }
  /** `first`: a free trial's first charge. */
  | { kind: "bill"; at: number; cents: number; planName: string; first: boolean; discounted: boolean }
  | { kind: "renews"; at: number | null };

type Plan = { id: string; name: string; monthlyCents: number };

export function nextBill(input: {
  plan: Plan | null;
  free: boolean;
  subscription: { endsAt?: number | null; pastDue?: boolean; trialEndsAt?: number | null; periodEnd?: number | null; scheduledPlan?: string | null; scheduledAt?: number | null } | null | undefined;
  /** The next payment as billing works it out. Undefined while it loads, null when it can't say. */
  next: { at: number; cents: number; discounted: boolean } | null | undefined;
  /** What a running trial's plan costs once it ends, when that is not the plan's own price. */
  trialCents: number | null;
  /** The move from the early-user price to the full price: the same plan, so not a change to another. */
  earlyMove: boolean;
  plans: readonly Plan[];
}): NextBill {
  const { plan, subscription: sub, next } = input;
  if (!plan) return { kind: "none" };
  if (input.free) return { kind: "free" };
  if (sub?.endsAt) return { kind: "ending", at: sub.endsAt };
  if (sub?.pastDue) return { kind: "overdue" };
  if (next === undefined) return { kind: "loading" };
  if (sub?.trialEndsAt) return { kind: "bill", at: sub.trialEndsAt, cents: next?.discounted ? next.cents : (input.trialCents ?? plan.monthlyCents), planName: plan.name, first: true, discounted: next?.discounted ?? false };
  if (sub?.scheduledPlan && !input.earlyMove) {
    const to = input.plans.find((row) => row.id === sub.scheduledPlan);
    const at = sub.scheduledAt ?? sub.periodEnd ?? null;
    // Whether a discount carries over to the new plan isn't known here, so no amount is claimed.
    if (to && at !== null && !next?.discounted) return { kind: "bill", at, cents: to.monthlyCents, planName: to.name, first: false, discounted: false };
    return { kind: "renews", at };
  }
  if (next) return { kind: "bill", at: next.at, cents: next.cents, planName: plan.name, first: false, discounted: next.discounted };
  return { kind: "renews", at: sub?.periodEnd ?? null };
}
