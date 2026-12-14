/**
 * The card-required Operate trial (lib/billing/catalog.ts OPERATE_TRIAL; the Owner's decision of December 10, 2026).
 *
 * Fourteen days of Operate with a card collected first (seven during the holiday offer, catalog.ts HOLIDAY_OFFER). Autumn bills Operate when the trial ends unless the plan is
 * cancelled before then. The trial is sent with the purchase itself (Autumn's attach `free_trial`), so nothing in the
 * catalog changes. Once per company, and only for a company that never paid for a full plan.
 *
 * OPERATE_TRIAL=on turns it on. Off by default: it changes what a first Operate purchase charges today.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, HOLIDAY_OFFER, isFullPlan, OPERATE_TRIAL, type PlanId } from "./catalog";

/** Whether the holiday offer is running (catalog.ts HOLIDAY_OFFER): before its end, unless HOLIDAY_OFFER=off. */
export function holidayOfferOn(now: number, env: Record<string, string | undefined> = process.env): boolean {
  return env.HOLIDAY_OFFER?.trim().toLowerCase() !== "off" && now < HOLIDAY_OFFER.endsAt;
}

export function operateTrialOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.OPERATE_TRIAL?.trim().toLowerCase() === "on";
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
