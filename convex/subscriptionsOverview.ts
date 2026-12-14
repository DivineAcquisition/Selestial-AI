/**
 * Staff › Subscriptions › Overview (the Owner's brief, section 10): subscriptions by plan, recurring revenue, one-time
 * purchases kept apart, plan changes and the waitlists, from Selestial's copy of Autumn's records (billingAccounts) and
 * billing's own plan-change events. Selestial's own test companies (companies.excludeFromCounts) are left out.
 *
 * Recurring revenue counts what each subscription bills a month at its Autumn plan id (the early-user price at $199, the
 * Recruiter introductory month at $29), and nothing for a trial still running or a free plan. Credit packs and messaging
 * funds are one-time purchases: shown as cash, never as recurring revenue.
 */
import { billingState } from "./lib/billing/access";
import { AUTUMN, CREDIT_PURCHASE_PLANS, monthlyCentsOf, type PlanId } from "./lib/billing/catalog";
import { staffQuery } from "./lib/builders";
import { PLAN_RANK } from "./lib/subscriptions/plans";

const DAY = 86_400_000;

type Row = "recruiter_free" | "recruiter" | "essentials" | "operate" | "operate_early" | "expand";
const ROWS: { id: Row; label: string }[] = [
  { id: "recruiter_free", label: "Recruiter Free" },
  { id: "recruiter", label: "Recruiter (paid)" },
  { id: "essentials", label: "Essentials" },
  { id: "operate", label: "Operate" },
  { id: "operate_early", label: "Operate, early-user price" },
  { id: "expand", label: "Expand (existing)" },
];

function rowOf(autumnPlanId: string | null | undefined, plan: PlanId): Row {
  if (autumnPlanId === AUTUMN.recruiterFreePlan) return "recruiter_free";
  if (autumnPlanId === AUTUMN.earlyPlan) return "operate_early";
  if (plan === "recruiter") return "recruiter";
  return plan;
}

export const overview = staffQuery({
  args: {},
  capability: "growth.finance",
  handler: async (ctx) => {
    const state = billingState();
    const now = Date.now();
    const since = now - 30 * DAY;
    const byPlan: Record<Row, number> = { recruiter_free: 0, recruiter: 0, essentials: 0, operate: 0, operate_early: 0, expand: 0 };
    const cents: Record<Row, number | null> = { recruiter_free: null, recruiter: null, essentials: null, operate: null, operate_early: null, expand: null };
    let mrrCents = 0;
    let paying = 0;
    let active = 0;
    const cash = { creditsCents: 0, messagingCents: 0 };
    const changes = { upgrades: 0, downgrades: 0, cancellations: 0, starts: 0 };
    if (state.connected) {
      const accounts = await ctx.db
        .query("billingAccounts")
        .withIndex("by_env_customer", (q) => q.eq("env", state.env))
        .take(5000);
      for (const account of accounts) {
        const company = await ctx.db.get(account.companyId);
        if (!company || company.excludeFromCounts === true || company.deletedAt !== undefined) continue;
        for (const invoice of account.invoices) {
          if (invoice.status !== "paid" || invoice.createdAt < since) continue;
          const ids = invoice.planIds ?? [];
          if (ids.some((id) => CREDIT_PURCHASE_PLANS.has(id))) cash.creditsCents += invoice.cents;
          else if (ids.includes(AUTUMN.messagingTopUpPlan)) cash.messagingCents += invoice.cents;
        }
        const events = await ctx.db
          .query("events")
          .withIndex("by_company_at", (q) => q.eq("companyId", account.companyId).gt("at", since))
          .take(200);
        for (const event of events) {
          if (event.type !== "company.plan_changed") continue;
          const data = (event.data ?? {}) as { from?: string | null; to?: string | null };
          const from = data.from && data.from in PLAN_RANK ? (data.from as PlanId) : null;
          const to = data.to && data.to in PLAN_RANK ? (data.to as PlanId) : null;
          if (!from && to) changes.starts += 1;
          else if (from && !to) changes.cancellations += 1;
          else if (from && to) changes[PLAN_RANK[to] > PLAN_RANK[from] ? "upgrades" : "downgrades"] += 1;
        }
        if (!account.plan) continue;
        active += 1;
        const row = rowOf(account.autumnPlanId, account.plan);
        byPlan[row] += 1;
        const monthly = monthlyCentsOf(account.autumnPlanId ?? account.plan);
        cents[row] = monthly && monthly > 0 ? monthly : null;
        const trialing = (account.subscription.trialEndsAt ?? 0) > now;
        if (monthly && monthly > 0 && !trialing) {
          mrrCents += monthly;
          paying += 1;
        }
      }
    }
    const waitlist = await ctx.db.query("waitlistEntries").withIndex("by_created").take(5000);
    return {
      connected: state.connected,
      active,
      paying,
      mrrCents,
      byPlan,
      rows: ROWS.map((row) => ({ ...row, count: byPlan[row.id], cents: cents[row.id] })),
      changes,
      cash,
      waitlists: {
        expand: waitlist.filter((row) => row.plan === "expand").length,
        enterprise: waitlist.filter((row) => row.plan === "enterprise").length,
        customers: waitlist.filter((row) => row.companyId).length,
        converted: waitlist.filter((row) => row.conversion).length,
      },
      basis: "Counted from Selestial's copy of each company's billing record, refreshed by billing webhooks. Trials count as active but add no recurring revenue until their first payment. Selestial's own test companies are left out.",
    };
  },
});
