/**
 * The Operate purchase a company would make right now: ONE calculation for every place that shows or sends it
 * (Plan & Usage's plan card and Recruiter's upgrade button via billing.planAndUsage, the purchase preview via
 * billing.startPlanChange, and the confirmation via billing.confirmIntent, which re-runs it and stops if anything
 * changed). The provider request is built from the confirmed intent, so it carries exactly these terms.
 *
 * Before December 12, 2026 the plan card read the trial on its own: a company that could have the early-user price
 * outside the holiday offer was shown "Start your 14-day free trial" while its purchase was the early-user price with no
 * trial (convex/billing.ts startPlanChange never combined the two). General eligibility (could this company have a
 * trial? the early price?) is kept apart from the offer actually selected.
 *
 * The rules:
 *   - the early-user price ($249 for 12 paid months, then $349) for a first Operate payment while a place is open
 *     (lib/billing/earlyOffer.ts);
 *   - the card-required 7-day trial for a company that never paid for a full plan and never had one
 *     (lib/billing/trial.ts), the same trial Launch has;
 *   - the two go together (the Owner's decision of December 25, 2026): 7 days free, then the early-user price. The place
 *     is held through the trial and claimed by the first payment.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, EARLY_OFFER, earlyPlanOf, PLANS } from "./catalog";
import { eligibility, type Eligibility } from "./earlyOffer";
import { freeTrial, type TrialVerdict } from "./trial";

export type OperateOffer = {
  /** The Autumn plan the purchase attaches. */
  autumnPlanId: string;
  /** The offer selected for this purchase: "early" for the early-user price, otherwise none. */
  offer: "early" | null;
  /** The Autumn plan the early-user price is bought on, kept with the purchase. Null without the offer. */
  offerPlanId: string | null;
  /** Free days before the first charge, or null when the first charge is today. */
  trialDays: number | null;
  /** The promotion it is bought under. Always null since the holiday offer was retired; older purchases carry one. */
  promo: string | null;
  /** The price of each of the first paid months. */
  firstMonthlyCents: number;
  /** How many paid months are at that price before the regular price, or null when there is no discount. */
  discountMonths: number | null;
  /** The regular price, charged after any discount ends. */
  regularMonthlyCents: number;
  /** Whether Selestial's team sets the company up (the retired holiday offer), so false. */
  teamSetup: boolean;
  /** What the company could have, before one offer is selected: kept apart from what is selected. */
  eligibility: { early: Eligibility | null; trial: TrialVerdict };
};

/** The terms that decide what is charged and when. Two purchases with the same key charge the same way. */
export type OfferKey = { offer: "early" | null; offerPlanId: string | null; trialDays: number | null; promo: string | null };

export function offerKey(row: { offer?: string | null; offerPlanId?: string | null; trialDays?: number | null; promo?: string | null }): OfferKey {
  return { offer: row.offer === "early" ? "early" : null, offerPlanId: row.offer === "early" ? earlyPlanOf(row) : null, trialDays: row.trialDays ?? null, promo: row.promo ?? null };
}

export function sameOffer(a: OfferKey, b: OfferKey): boolean {
  return a.offer === b.offer && a.offerPlanId === b.offerPlanId && a.trialDays === b.trialDays && a.promo === b.promo;
}

/** The Operate purchase this company would make now. */
export async function operateOffer(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; account: Doc<"billingAccounts"> | null; now: number }): Promise<OperateOffer> {
  const { account, now } = input;
  // The early-user price is for a first Operate payment: no plan yet, or Recruiter alone (the Owner's decision of December 1, 2026).
  const firstOperate = !account?.plan || account.plan === "recruiter";
  const early = firstOperate ? await eligibility(ctx, input.companyId, input.env, account, now) : null;
  const trial = await freeTrial(ctx, { companyId: input.companyId, env: input.env, account });
  const takesEarly = early?.eligible === true;
  const regular = PLANS.operate.monthlyCents;
  return {
    autumnPlanId: takesEarly ? AUTUMN.earlyPlan : AUTUMN.plans.operate,
    offer: takesEarly ? "early" : null,
    offerPlanId: takesEarly ? AUTUMN.earlyPlan : null,
    trialDays: trial.eligible ? trial.days : null,
    promo: null,
    firstMonthlyCents: takesEarly ? EARLY_OFFER.monthlyCents : regular,
    discountMonths: takesEarly ? EARLY_OFFER.months : null,
    regularMonthlyCents: regular,
    teamSetup: false,
    eligibility: { early, trial },
  };
}

/** Words for an Owner whose purchase changed between the preview and the confirmation. Nothing was charged. */
export function changedOfferWords(before: OfferKey, after: OperateOffer): string {
  const parts: string[] = [];
  if (before.offer === "early" && after.offer !== "early") parts.push(`${after.eligibility.early?.reason === "full" ? "the last early-user place was just taken" : "the early-user price is no longer available"}, so the price is ${PLANS.operate.name}'s full $${after.regularMonthlyCents / 100} a month`);
  if (before.offer !== "early" && after.offer === "early") parts.push(`the early-user price is now available: $${after.firstMonthlyCents / 100} a month for ${after.discountMonths} paid months, then $${after.regularMonthlyCents / 100}`);
  if (before.offer === "early" && after.offer === "early" && before.offerPlanId !== after.offerPlanId) parts.push(`the early-user price is now $${after.firstMonthlyCents / 100} a month for ${after.discountMonths} paid months, then $${after.regularMonthlyCents / 100}`);
  if (before.trialDays !== after.trialDays) parts.push(after.trialDays ? `the free trial is now ${after.trialDays} days` : before.trialDays ? "the free trial is no longer included, so the first payment is today" : "a free trial is now included");
  if (before.promo !== after.promo && !(before.trialDays !== after.trialDays)) parts.push(after.promo ? "the holiday offer now applies" : "the holiday offer has ended");
  const what = parts.length ? parts.join("; ") : "the terms changed";
  return `Your purchase changed before it was confirmed: ${what}. Nothing was charged. Check the new terms before you confirm.`;
}
