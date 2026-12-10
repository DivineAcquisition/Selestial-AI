/** Autumn's customer record, reduced to what Selestial shows and checks. Read-only: nothing here grants anything Autumn did not. */
import type { RawCustomer } from "./autumn";
import { AUTUMN, CREDIT_PURCHASE_PLANS, planIdFromAutumn, type PlanId } from "./catalog";

export type Projection = {
  plan: PlanId | null;
  /** Autumn's own id for the active plan (operate_early for the early-user price, which `plan` reads as Operate). */
  autumnPlanId: string | null;
  subscription: { pastDue: boolean; startedAt: number | null; periodEnd: number | null; endsAt: number | null; scheduledPlan: PlanId | null; scheduledAt: number | null; scheduledAutumnPlanId?: string | null; trialEndsAt?: number | null };
  credits: {
    remaining: number;
    granted: number;
    used: number;
    included: { granted: number; remaining: number };
    purchased: { granted: number; remaining: number; expiresAt: number | null };
    nextResetAt: number | null;
  } | null;
  /** The messaging balance in units of $0.0001. Promotional funds (granted, with their own expiry) are kept apart from purchased funds. */
  messaging: { remaining: number; purchased: number; promotional: { remaining: number; expiresAt: number | null } } | null;
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const when = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function projectCustomer(customer: RawCustomer, now: number): Projection {
  const subscriptions = (customer.subscriptions ?? []).filter((row) => planIdFromAutumn(row.plan_id) !== null);
  // A plan in its free trial is the plan, with everything it includes, until the trial ends.
  const active = subscriptions.find((row) => (row.status === "active" || row.status === "trialing") && (row.expires_at === null || row.expires_at === undefined || row.expires_at > now)) ?? null;
  const scheduled = subscriptions.find((row) => row.status === "scheduled") ?? null;
  const balance = customer.balances?.[AUTUMN.credits] ?? null;
  let credits: Projection["credits"] = null;
  if (balance) {
    const rows = balance.breakdown ?? [];
    const isPurchased = (row: (typeof rows)[number]) => CREDIT_PURCHASE_PLANS.has(row.plan_id ?? "") || row.reset === null || row.reset?.interval === "one_off" || (num(row.prepaid_grant) > 0 && num(row.included_grant) === 0);
    const purchased = rows.filter(isPurchased);
    const included = rows.filter((row) => !isPurchased(row));
    const expiries = purchased.map((row) => when(row.expires_at)).filter((value): value is number => value !== null);
    credits = {
      remaining: num(balance.remaining),
      granted: num(balance.granted),
      used: num(balance.usage),
      included: { granted: included.reduce((sum, row) => sum + num(row.included_grant), 0), remaining: included.reduce((sum, row) => sum + num(row.remaining), 0) },
      purchased: { granted: purchased.reduce((sum, row) => sum + num(row.prepaid_grant) + num(row.included_grant), 0), remaining: purchased.reduce((sum, row) => sum + num(row.remaining), 0), expiresAt: expiries.length ? Math.min(...expiries) : null },
      nextResetAt: when(balance.next_reset_at),
    };
  }
  const money = customer.balances?.[AUTUMN.messaging] ?? null;
  let messaging: Projection["messaging"] = null;
  if (money) {
    const rows = money.breakdown ?? [];
    // Purchased funds come from the messaging top-up plan; funds granted directly (no plan) are promotional.
    const promo = rows.filter((row) => row.plan_id === null);
    const promoExpiries = promo.map((row) => when(row.expires_at)).filter((value): value is number => value !== null);
    const promoRemaining = promo.reduce((sum, row) => sum + num(row.remaining), 0);
    messaging = { remaining: Math.round(num(money.remaining)), purchased: Math.round(num(money.remaining) - promoRemaining), promotional: { remaining: Math.round(promoRemaining), expiresAt: promoExpiries.length ? Math.min(...promoExpiries) : null } };
  }
  return {
    messaging,
    plan: active ? planIdFromAutumn(active.plan_id) : null,
    autumnPlanId: active ? active.plan_id : null,
    subscription: {
      pastDue: active?.past_due === true,
      startedAt: when(active?.started_at),
      periodEnd: when(active?.current_period_end),
      endsAt: active && active.canceled_at !== null && active.canceled_at !== undefined ? (when(active.expires_at) ?? when(active.current_period_end)) : null,
      scheduledPlan: scheduled ? planIdFromAutumn(scheduled.plan_id) : null,
      scheduledAt: scheduled ? (when(scheduled.started_at) ?? when(active?.current_period_end)) : null,
      scheduledAutumnPlanId: scheduled ? scheduled.plan_id : null,
      trialEndsAt: active && typeof active.trial_ends_at === "number" && active.trial_ends_at > now ? active.trial_ends_at : null,
    },
    credits,
  };
}
