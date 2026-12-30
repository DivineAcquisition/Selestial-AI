/**
 * The free trial of Launch and Operate (publicCatalog.ts FREE_TRIAL; the Owner's decision of December 25, 2026): 7 days,
 * a card first, with the $1.00 hold every plan start makes (convex/billingCardCheck.ts). Autumn bills the plan when the
 * trial ends unless it is cancelled before then. The trial is sent with the purchase itself (Autumn's attach
 * `free_trial`), so nothing in Autumn's catalog changes. Once per company, across both plans, and only for a company
 * that never paid for a full plan and isn't paying for Recruiter. It goes together with the early-user price on Operate (lib/billing/operateOffer.ts).
 *
 * FREE_TRIAL=off stops offering it; a trial already running is untouched. Earlier trials (Operate only, 14 days, or 7
 * in the holiday offer) ran December 10 to 18, 2026. Their switch, OPERATE_TRIAL, does nothing. The holiday offer
 * stays retired whatever HOLIDAY_OFFER says.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, FREE_TRIAL, isFreeAutumnPlan, isFullPlan, type PlanId } from "./catalog";

/** The holiday offer ended on December 18, 2026, with the trial it was built on. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept so every caller and test still reads the same.
export function holidayOfferOn(_now: number, _env?: Record<string, string | undefined>): boolean {
  return false;
}

/** Whether new companies are offered the free trial: on unless FREE_TRIAL=off. */
export function freeTrialOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.FREE_TRIAL?.trim().toLowerCase() !== "off";
}

/** The trial's days for a plan on public pages, or null when the plan has none or it is off. */
export function publicTrialDays(plan: PlanId): number | null {
  return freeTrialOn() && FREE_TRIAL.plans.includes(plan) ? FREE_TRIAL.days : null;
}

const FULL_AUTUMN_PLANS: readonly string[] = [AUTUMN.plans.essentials, AUTUMN.plans.operate, AUTUMN.plans.expand, AUTUMN.earlyPlan, AUTUMN.earlyPlan199];

export type TrialVerdict = { eligible: true; days: number } | { eligible: false; why: "off" | "on_full_plan" | "paying_recruiter" | "paid_before" | "used" };

/** Whether this company could start Launch or Operate with the free trial now. The same answer for both plans. */
export async function freeTrial(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; account: Doc<"billingAccounts"> | null }): Promise<TrialVerdict> {
  if (!freeTrialOn()) return { eligible: false, why: "off" };
  if (isFullPlan((input.account?.plan ?? null) as PlanId | null)) return { eligible: false, why: "on_full_plan" };
  // A company paying for Recruiter is a customer, not a new company: it upgrades prorated, as before. Recruiter Free can try a plan.
  if (input.account?.plan === "recruiter" && !isFreeAutumnPlan(input.account.autumnPlanId)) return { eligible: false, why: "paying_recruiter" };
  if (input.account?.invoices.some((invoice) => invoice.status === "paid" && invoice.cents > 0 && (invoice.planIds ?? []).some((id) => FULL_AUTUMN_PLANS.includes(id)))) return { eligible: false, why: "paid_before" };
  // A trial Autumn accepted before is the company's one trial. One abandoned on the payment page can be tried again;
  // Autumn also keeps each customer to one trial of a plan.
  const earlier = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId))
    .order("desc")
    .take(200);
  if (earlier.some((row) => row.env === input.env && row.trialDays !== undefined && (row.stage === "done" || row.stage === "submitting"))) return { eligible: false, why: "used" };
  return { eligible: true, days: FREE_TRIAL.days };
}
