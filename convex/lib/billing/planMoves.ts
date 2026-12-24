/**
 * The plans a company can move to from the one it is on, and when (Plan & Usage's plan cards, and the server's own check
 * of every plan change). A larger plan starts now; a smaller one waits for the renewal, charges nothing that day, and can
 * be undone until then (docs/billing/16-hosted-checkout.md §12).
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { isUpgrade } from "../subscriptions/plans";
import { maySubscribe } from "../subscriptions/release";
import { recruiterCheckoutOn } from "../demo/intro";
import { isNoChargeAutumnPlan, PLAN_IDS, PLANS, type PlanId } from "./catalog";
import { isEnterpriseAutumnPlan } from "./enterprise";

export type PlanMove = { plan: PlanId; when: "now" | "renewal" };

/** Why this company can't schedule a move to a smaller plan now, in words, or null when it can. */
export function moveDownProblem(account: Pick<Doc<"billingAccounts">, "plan" | "autumnPlanId" | "subscription"> | null): string | null {
  if (!account?.plan) return "There is no active plan to change. Choose a plan first.";
  if (isEnterpriseAutumnPlan(account.autumnPlanId)) return "Your plan is set by your Enterprise contract. Write to support@selestial.io to change it.";
  // A free or complimentary plan has no paid period to wait for: Autumn can't schedule a change at its renewal.
  if (isNoChargeAutumnPlan(account.autumnPlanId)) return "Your plan has no charge, so there is no smaller plan to move to.";
  const sub = account.subscription;
  if (sub.endsAt !== null) return "Your subscription is set to end. Reactivate it first, then choose a smaller plan.";
  if (sub.scheduledPlan !== null) return "A plan change is already scheduled. Keep your current plan first, then choose another.";
  if (sub.pastDue) return "Your last payment didn't go through. Pay it under Billing first, then choose a smaller plan.";
  if (typeof sub.trialEndsAt === "number") return "You can choose a smaller plan once your free trial ends.";
  return null;
}

/** Whether anyone on a larger plan may move down to this one: the same release switches that decide who may start it. */
async function openTo(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, plan: PlanId): Promise<boolean> {
  return plan === "recruiter" ? recruiterCheckoutOn() : (await maySubscribe(ctx, company, plan)).ok;
}

/** Every plan this company can move to, for the screen. `problem` says why the smaller ones can't be chosen right now. */
export async function planMoves(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, account: Doc<"billingAccounts"> | null): Promise<{ moves: PlanMove[]; problem: string | null }> {
  const current = account?.plan ?? null;
  // Enterprise is the contract's; a first plan is bought, not moved to.
  if (!account || !current || isEnterpriseAutumnPlan(account.autumnPlanId)) return { moves: [], problem: null };
  const moves: PlanMove[] = [];
  for (const plan of PLAN_IDS) {
    if (plan === current || !(await openTo(ctx, company, plan))) continue;
    if (isUpgrade(current, plan)) moves.push({ plan, when: "now" });
    else if (!isNoChargeAutumnPlan(account.autumnPlanId)) moves.push({ plan, when: "renewal" });
  }
  return { moves, problem: moves.some((move) => move.when === "renewal") ? moveDownProblem(account) : null };
}

/** The reason a move down to this plan is refused, or null: checked when it is asked for and again when it is confirmed. */
export async function moveDownRefusal(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, account: Doc<"billingAccounts"> | null, plan: PlanId): Promise<string | null> {
  const problem = moveDownProblem(account);
  if (problem) return problem;
  if (plan === account!.plan || isUpgrade(account!.plan, plan)) return `${PLANS[plan].name} isn't a smaller plan than the one you're on now. Nothing was changed.`;
  return (await openTo(ctx, company, plan)) ? null : `${PLANS[plan].name} isn't open right now. Nothing was changed.`;
}
