/**
 * What the Selestial Partners pages say. Numbers come from the program rules (convex/lib/partners/rules.ts), never
 * typed here. Until NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED=1 (set only after legal review of /partners/terms), public
 * pages describe how the program works without quoting rates, and the terms page is marked as a draft.
 */
import { hostMap, hrefFor } from "@/lib/hosts";

import { PLAN_WORDS, PUBLIC_MONTHLY_CENTS } from "../../../convex/lib/billing/publicCatalog";
import { DESTINATIONS, RULES_V1 } from "../../../convex/lib/partners/rules";

export const RULES = RULES_V1;

/** A partner page's address: on the partners host when it is set (PARTNERS_ORIGIN), otherwise under /partners. */
export function partnerHref(path: string, env: Record<string, string | undefined> = process.env): string {
  return hrefFor(`/partners${path === "/" ? "" : path}`, hostMap(env));
}

export function termsPublished(env: Record<string, string | undefined> = { NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED: process.env.NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED }): boolean {
  return env.NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED === "1";
}

export const money = (cents: number): string => {
  const abs = Math.abs(cents);
  const amount = abs % 100 === 0 ? `$${(abs / 100).toLocaleString("en-US")}` : `$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return cents < 0 ? `−${amount}` : amount;
};

/** A payout day. Payout dates are whole UTC days (convex/lib/partners/rules.ts nextPayoutDate), so they are shown in UTC: in local time the 15th would read as the 14th across the Americas. */
export const payoutDay = (ms: number): string => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const percent = (bps: number) => `${bps / 100}%`;

/** One plain sentence for the commission, or a neutral one while the terms are a draft. */
export function commissionSentence(published = termsPublished()): string {
  return published
    ? `Earn ${percent(RULES.rateBps)} of what each referred business pays for its first ${RULES.paidInvoices} paid Selestial plan invoices.`
    : "Earn a cash commission on the first plan payments of each business you refer. Rates are published with the program terms.";
}

/** The plans on sale today, from the billing catalog. Expand is not offered to new companies, so it isn't listed. */
export const PLAN_FACTS = [
  { name: PLAN_WORDS.operate.name, monthlyCents: PUBLIC_MONTHLY_CENTS.operate, note: PLAN_WORDS.operate.positioning },
  { name: PLAN_WORDS.recruiter.name, monthlyCents: PUBLIC_MONTHLY_CENTS.recruiter, note: "Recruiter on its own: applicants, screening, interviews, offers and onboarding." },
] as const;

export const DESTINATION_OPTIONS = Object.entries(DESTINATIONS).map(([key, value]) => ({ key: key as keyof typeof DESTINATIONS, label: value.label }));

export const FAQ = [
  { q: "Do I need to be a Selestial customer?", a: "No. Partners don't need a Selestial subscription. Customers can join with the account they already have." },
  { q: "How do I get paid?", a: "Through Stripe. You'll set up a free payout account with Stripe, which verifies your identity and bank details. Selestial never sees your bank details. Payouts are in US dollars to partners in the United States." },
  { q: "When does a referral count?", a: "When a business opens Selestial through your link (or enters your partner code) and creates its account. A click or a sign-up on its own doesn't earn anything: commission is earned only when the business pays for a plan." },
  { q: "What if a customer gets a refund?", a: "The matching commission is reversed. If it was already paid, the amount is taken from your future earnings. Selestial never takes money from your bank account." },
  { q: "Can I refer my own business?", a: "No. Self-referrals and existing Selestial customers don't earn commission." },
  { q: "Do I have to disclose that I'm a partner?", a: "Yes. When you share your link, say clearly that you may earn a commission. The Resources page has examples." },
] as const;

/** Approved facts the message composer may use. Nothing else is stated about Selestial. */
export const APPROVED_FACTS = [
  "Selestial is an AI operating platform built for cleaning companies.",
  "Selestial's AI team handles sales follow-up, booking, dispatch, client care, quality checks and hiring.",
  "Recruiter helps cleaning companies find, screen and onboard cleaners.",
  "Owners stay in control: agents follow the rules and approvals the owner sets.",
] as const;
