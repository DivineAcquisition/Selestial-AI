/**
 * Every way a company can pay Selestial (or not pay), as a financial profile the economics layer can evaluate on its own
 * (docs/economics/08-pricing-recommendations.md). Read from the live catalog so the two can't drift; nothing here sells, grants or
 * changes anything. A row with no revenue is an acquisition cost, never a margin.
 */
import { APPROVED_INCLUDED_CREDITS, AUTUMN, CREDIT_PACKS, EARLY_OFFER, earlyCentsOf, FOUNDING_PARTNER, FREE_TRIAL, HOLIDAY_OFFER, PLANS, PLANS_ON_SALE, RECRUITER_FREE, RECRUITER_INTRO, type PlanId } from "../billing/catalog";
import { RULES_V1 } from "../partners/rules";

export type OfferKind = "paid" | "discount" | "acquisition" | "pack" | "enterprise";

export type Offer = {
  id: string;
  name: string;
  kind: OfferKind;
  /** The plan whose agents and work the offer delivers. Null for a credit pack. */
  plan: PlanId | null;
  /** What the company pays for one month (or for the pack). Null: set per contract, unknown here. */
  revenueCents: number | null;
  /** Credits the month (or pack) includes. */
  credits: number | null;
  /** How long the price lasts; null while the company stays. */
  months: number | null;
  /** For a trial: days of free use. */
  trialDays?: number;
  onSale: boolean;
  /** Whether a referral commission can apply (the partner program's eligible products, its first paid invoices). */
  referralEligible: boolean;
  source: string;
};

const onSale = (plan: PlanId) => (PLANS_ON_SALE as readonly string[]).includes(plan);

export const OFFERS: readonly Offer[] = [
  { id: "recruiter", name: "Recruiter", kind: "paid", plan: "recruiter", revenueCents: PLANS.recruiter.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.recruiter, months: null, onSale: onSale("recruiter"), referralEligible: true, source: "catalog PLANS.recruiter" },
  { id: "recruiter_intro", name: "Recruiter, first month", kind: "discount", plan: "recruiter", revenueCents: RECRUITER_INTRO.firstMonthCents, credits: APPROVED_INCLUDED_CREDITS.recruiter, months: 1, onSale: true, referralEligible: true, source: `catalog RECRUITER_INTRO ${RECRUITER_INTRO.version}` },
  { id: "recruiter_free", name: "Recruiter, free", kind: "acquisition", plan: "recruiter", revenueCents: 0, credits: RECRUITER_FREE.credits, months: null, onSale: true, referralEligible: false, source: `catalog RECRUITER_FREE ${RECRUITER_FREE.version}` },
  { id: "launch", name: "Launch", kind: "paid", plan: "essentials", revenueCents: PLANS.essentials.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.essentials, months: null, onSale: onSale("essentials"), referralEligible: true, source: "catalog PLANS.essentials (shown as Launch)" },
  { id: "operate", name: "Operate", kind: "paid", plan: "operate", revenueCents: PLANS.operate.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.operate, months: null, onSale: onSale("operate"), referralEligible: true, source: "catalog PLANS.operate" },
  { id: "operate_early", name: "Operate, early-user price", kind: "discount", plan: "operate", revenueCents: EARLY_OFFER.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.operate, months: EARLY_OFFER.months, onSale: true, referralEligible: true, source: `catalog EARLY_OFFER (${EARLY_OFFER.places} places)` },
  { id: "operate_early_199", name: "Operate, early-user price before December 30, 2026", kind: "discount", plan: "operate", revenueCents: earlyCentsOf(AUTUMN.earlyPlan199), credits: APPROVED_INCLUDED_CREDITS.operate, months: EARLY_OFFER.months, onSale: false, referralEligible: true, source: "catalog AUTUMN.earlyPlan199: not sold any more, kept by the companies that bought it" },
  { id: "operate_trial", name: "Operate trial", kind: "acquisition", plan: "operate", revenueCents: 0, credits: APPROVED_INCLUDED_CREDITS.operate, months: null, trialDays: FREE_TRIAL.days, onSale: true, referralEligible: false, source: `catalog FREE_TRIAL ${FREE_TRIAL.version}` },
  { id: "launch_trial", name: "Launch trial", kind: "acquisition", plan: "essentials", revenueCents: 0, credits: APPROVED_INCLUDED_CREDITS.essentials, months: null, trialDays: FREE_TRIAL.days, onSale: onSale("essentials"), referralEligible: false, source: `catalog FREE_TRIAL ${FREE_TRIAL.version}` },
  { id: "holiday_trial", name: "Holiday trial", kind: "acquisition", plan: "operate", revenueCents: 0, credits: APPROVED_INCLUDED_CREDITS.operate, months: null, trialDays: HOLIDAY_OFFER.trialDays, onSale: false, referralEligible: false, source: `catalog HOLIDAY_OFFER ${HOLIDAY_OFFER.version}` },
  { id: "founding_partner", name: "Founding Partner", kind: "acquisition", plan: FOUNDING_PARTNER.plan, revenueCents: 0, credits: APPROVED_INCLUDED_CREDITS.operate, months: FOUNDING_PARTNER.months, onSale: true, referralEligible: false, source: `catalog FOUNDING_PARTNER ${FOUNDING_PARTNER.version}: Operate at no charge for ${FOUNDING_PARTNER.minMonths}–${FOUNDING_PARTNER.maxMonths} months (default ${FOUNDING_PARTNER.months})` },
  { id: "expand", name: "Expand", kind: "paid", plan: "expand", revenueCents: PLANS.expand.monthlyCents, credits: APPROVED_INCLUDED_CREDITS.expand, months: null, onSale: onSale("expand"), referralEligible: true, source: "catalog PLANS.expand (internal; credits provisional)" },
  { id: "enterprise", name: "Enterprise", kind: "enterprise", plan: "expand", revenueCents: null, credits: null, months: null, onSale: false, referralEligible: false, source: "Custom contracts (enterprise_ plans): priced per contract, so its margin is evaluated per contract." },
  ...CREDIT_PACKS.map((pack) => ({ id: pack.planId, name: `Credit pack $${pack.priceCents / 100}`, kind: "pack" as const, plan: null, revenueCents: pack.priceCents, credits: pack.credits, months: null, onSale: true, referralEligible: false, source: "catalog CREDIT_PACKS (approved December 8, 2026)" })),
];

/** The partner program's commission: its rate on a referred company's first paid invoices. */
export const REFERRAL = { rateBps: RULES_V1.rateBps, paidInvoices: RULES_V1.paidInvoices, status: RULES_V1.status } as const;

/**
 * Annual prepayment is not sold today. These discounts are a sensitivity for the owner, applied to the monthly price; none
 * of them exists in the catalog.
 */
export const ANNUAL_DISCOUNTS_BPS = [1_000, 1_500, 2_000] as const;

export const offer = (id: string): Offer => {
  const row = OFFERS.find((candidate) => candidate.id === id);
  if (!row) throw new Error(`No offer ${id}`);
  return row;
};
