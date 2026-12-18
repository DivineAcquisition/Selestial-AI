/**
 * The Operate trial, retired by the Owner on December 18, 2026: there is no free trial on any plan, and the holiday
 * offer (a 7-day trial) ended with it. Every plan starts with a card on file and a $1.00 hold that checks it
 * (convex/billingCardCheck.ts), then the first payment.
 *
 * It ran from December 10 (14 days, card required; 7 days during the holiday offer). Both switches are now fixed off
 * here, whatever OPERATE_TRIAL or HOLIDAY_OFFER say, so no purchase, plan card or public page can offer a trial again.
 * A trial Autumn already started keeps running to its end; nothing here touches it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, HOLIDAY_OFFER, isFullPlan, OPERATE_TRIAL, type PlanId } from "./catalog";

/** The holiday offer ended on December 18, 2026, with the trial it was built on. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept so every caller and test still reads the same.
export function holidayOfferOn(_now: number, _env?: Record<string, string | undefined>): boolean {
  return false;
}

/** The Operate trial is retired (December 18, 2026): no purchase carries one. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept so every caller and test still reads the same.
export function operateTrialOn(_env?: Record<string, string | undefined>): boolean {
  return false;
}

const FULL_AUTUMN_PLANS: readonly string[] = [AUTUMN.plans.essentials, AUTUMN.plans.operate, AUTUMN.plans.expand, AUTUMN.earlyPlan];

export type TrialVerdict = { eligible: true; days: number; holiday: boolean } | { eligible: false; why: "off" | "on_full_plan" | "paid_before" | "used" };

export async function operateTrial(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; account: Doc<"billingAccounts"> | null; now?: number }): Promise<TrialVerdict> {
  if (!operateTrialOn()) return { eligible: false, why: "off" };
  if (isFullPlan((input.account?.plan ?? null) as PlanId | null)) return { eligible: false, why: "on_full_plan" };
  if (input.account?.invoices.some((invoice) => invoice.status === "paid" && invoice.cents > 0 && (invoice.planIds ?? []).some((id) => FULL_AUTUMN_PLANS.includes(id)))) return { eligible: false, why: "paid_before" };
  // A trial Autumn accepted before is the company's one trial. One abandoned on the payment page can be tried again;
  // Autumn also keeps each customer to one trial of a plan.
  const earlier = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId))
    .order("desc")
    .take(200);
  if (earlier.some((row) => row.env === input.env && row.trialDays !== undefined && (row.stage === "done" || row.stage === "submitting"))) return { eligible: false, why: "used" };
  // During the holiday offer the trial is 7 days; after it, 14 again.
  const holiday = holidayOfferOn(input.now ?? Date.now());
  return { eligible: true, days: holiday ? HOLIDAY_OFFER.trialDays : OPERATE_TRIAL.days, holiday };
}
