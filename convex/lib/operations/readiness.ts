/**
 * Deployment settings staff must be able to see without reading the deployment's variables
 * (docs/billing/03-messaging-billing.md): whether messages are charged, and which AI rate card is in force.
 * Read from the environment only; nothing here returns a key or a secret's value.
 */
import { autumnConfig } from "../billing/autumn";
import { RECRUITER_SETUP_ALLOWANCE } from "../billing/allowance";
import { activeRateCard, TASK_IDS, TASKS } from "../billing/rateCards";
import { recruiterCheckoutOn, recruiterCredits } from "../demo/intro";
import { environment, type Environment } from "../environment";
import { meteringOn } from "../messagingBilling/ledger";

/** Why messaging is free on purpose, in a person's words: "Pilot: free messaging through 2027-01-31, approved by …". */
export function subsidyNote(env: Record<string, string | undefined> = process.env): string | null {
  const note = env.MESSAGING_BILLING_SUBSIDY_NOTE?.replace(/\s+/g, " ").trim().slice(0, 300);
  return note ? note : null;
}

export type MessagingCharges = {
  state: "on" | "subsidy" | "off";
  /** What staff read, for example "Off — pilot subsidy: …". */
  words: string;
  /** Set only when messages are free on the production backend and nobody has recorded why. */
  warning: string | null;
  note: string | null;
};

export const UNMETERED_WARNING = "Messages are not being charged. If this is a deliberate pilot subsidy, record it.";

export function messagingCharges(where: Environment = environment()): MessagingCharges {
  if (meteringOn()) return { state: "on", words: "On", warning: null, note: null };
  const note = subsidyNote();
  if (note) return { state: "subsidy", words: `Off — pilot subsidy: ${note}`, warning: null, note };
  return { state: "off", words: "Off", warning: where === "production" ? UNMETERED_WARNING : null, note: null };
}

/** True when the production backend sends for free and no subsidy is recorded: the one condition staff are alerted to. */
export function unmeteredWithoutReason(where: Environment = environment()): boolean {
  return where === "production" && messagingCharges(where).state === "off";
}

export type RateCardReadiness = {
  /** The card in force, or null when BILLING_RATE_CARD names none. */
  version: string | null;
  /** Tasks with no approved rate on it: each runs its rules-based path, or is not offered, until a rate is approved. */
  unapproved: { task: string; label: string }[];
};

export function rateCardReadiness(): RateCardReadiness {
  const card = activeRateCard();
  if (!card) return { version: null, unapproved: [] };
  return { version: card.version, unapproved: TASK_IDS.filter((task) => card.rates[task] === null).map((task) => ({ task, label: TASKS[task].label })) };
}

export type BillingCheck = { id: string; label: string; state: "ok" | "warning" | "blocking" | "off"; words: string };

/**
 * Selestial's own billing, check by check, for staff (Staff › Operations › Readiness). Names settings, never their
 * values. A customer is never shown any of this: their screens say only that billing isn't available yet.
 * The provider-side checks (catalog drift, webhooks) are in docs/billing/09-catalog-process.md and
 * scripts/billing-catalog-check.mjs, which read Autumn and Stripe and need keys this backend does not hold.
 */
export function billingReadiness(where: Environment = environment(), env: Record<string, string | undefined> = process.env): BillingCheck[] {
  const checks: BillingCheck[] = [];
  const key = env.AUTUMN_SECRET_KEY?.trim() ?? "";
  const config = autumnConfig();
  if (!config) {
    const ignoredLive = key.startsWith("am_sk_live_") && where !== "production";
    checks.push({ id: "autumn_connection", label: "Billing connection", state: where === "production" ? "blocking" : "off", words: ignoredLive ? "Live Autumn credentials are set on a backend that is not production, so they are ignored: nothing here can charge a real card." : "No Autumn connection is configured, so nobody can buy and AI work is paused." });
  } else checks.push({ id: "autumn_connection", label: "Billing connection", state: where === "production" && config.env !== "production" ? "warning" : "ok", words: `Connected to Autumn's ${config.env === "production" ? "live" : "sandbox"} environment.${where === "production" && config.env !== "production" ? " This is the production backend: customers can only pay with test cards." : ""}` });
  const card = activeRateCard();
  checks.push(card === null ? { id: "rate_card", label: "AI rate card", state: "blocking", words: "BILLING_RATE_CARD names no rate card, so AI work cannot be priced." } : card.fixture && config?.env === "production" ? { id: "rate_card", label: "AI rate card", state: "blocking", words: `${card.version} holds test values and is refused with live Autumn, so AI work and credit packs are paused.` } : { id: "rate_card", label: "AI rate card", state: "ok", words: `${card.version} is in force.` });
  checks.push(env.AUTUMN_WEBHOOK_SECRET?.trim() ? { id: "autumn_webhook", label: "Autumn webhook", state: "ok", words: "Signed Autumn webhooks are verified. Each one only triggers a re-read of Autumn's record." } : { id: "autumn_webhook", label: "Autumn webhook", state: "warning", words: "The Autumn webhook's signing value is not configured: purchases are confirmed only when the Owner returns or refreshes, not as soon as Autumn knows." });
  checks.push(env.STRIPE_BILLING_WEBHOOK_SECRET?.trim() ? { id: "stripe_billing_webhook", label: "Stripe billing webhook", state: "ok", words: "Failed plan payments, refunds and disputes on Selestial's own invoices are received." } : { id: "stripe_billing_webhook", label: "Stripe billing webhook", state: "warning", words: "The Stripe billing webhook's signing value is not configured: failed-payment recovery and refund reconciliation do not run." });
  checks.push(recruiterCheckoutOn(env) ? { id: "recruiter_checkout", label: "Recruiter checkout", state: "ok", words: `Open, with ${recruiterCredits(env).toLocaleString("en-US")} credits a month.` } : { id: "recruiter_checkout", label: "Recruiter checkout", state: "warning", words: `Closed: RECRUITER_CHECKOUT is not on. Turn it on after the Recruiter plans (${recruiterCredits(env).toLocaleString("en-US")} credits a month) are in Autumn's catalog.` });
  checks.push(env.BILLING_TOP_UP_PACKS?.trim() ? { id: "credit_packs", label: "AI credit packs", state: "ok", words: `On sale (${env.BILLING_TOP_UP_PACKS.trim()}): only the approved packs, $10, $25, $50 and $100.` } : { id: "credit_packs", label: "AI credit packs", state: "off", words: "Approved ($10, $25, $50 and $100) but not on sale: turn BILLING_TOP_UP_PACKS on once the pack plans are in Autumn's catalog." });
  checks.push(env.APP_ORIGIN?.trim() || env.SITE_ORIGIN?.trim() ? { id: "return_origin", label: "Return address after payment", state: "ok", words: "Payment pages return to the app's own origin." } : { id: "return_origin", label: "Return address after payment", state: "warning", words: "APP_ORIGIN is not set: payment pages return to https://app.selestial.io." });
  checks.push({ id: "recruiter_setup_allowance", label: "Free Recruiter setup", state: "ok", words: `Up to ${RECRUITER_SETUP_ALLOWANCE.answers} setup answers per company are free (terms ${RECRUITER_SETUP_ALLOWANCE.version}); each is recorded with what it would have cost.` });
  checks.push({ id: "unmetered_ai", label: "AI work without credits", state: "warning", words: "Known production AI paths that use no credits: Dispatch's reply reader (when DISPATCH_MODEL=claude), expense receipt reading, the onboarding website read and the knowledge index. Selestial pays for these (docs/billing/08-audit-2026-12.md)." });
  return checks;
}
