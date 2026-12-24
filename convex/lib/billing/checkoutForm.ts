/**
 * Paying for a credit pack in Stripe's embedded form, when there is no card on file (docs/billing/15-in-app-checkout.md §8).
 *
 * Autumn stays the billing authority: Autumn's own attach creates the Stripe Checkout Session for the purchase
 * (`redirect_mode: "elements"`), and hands back its client secret instead of a hosted payment link. Selestial never
 * creates a Checkout Session or PaymentIntent of its own, so there is one session, one invoice and one charge.
 * The browser shows Stripe's Payment Element for that session with the publishable key; the card number never
 * reaches Selestial. Whether it was paid is read back from Stripe (the session) and from Autumn (the paid invoice).
 *
 * Off unless BILLING_CHECKOUT_FORM is "sandbox", and only ever with Autumn's sandbox: Autumn documents this mode for
 * a newer API version than the 2.6.0 pinned here, so it has to be proven in the sandbox before anything else.
 * Every requirement below is checked again when the form is handed out, not only when the purchase starts.
 */
import { stripeConfig, type RawCheckoutSession } from "../finance/stripe";
import type { AutumnEnv } from "./autumn";
import { cardReadable } from "./card";

export const CHECKOUT_FORM_FLAG = "BILLING_CHECKOUT_FORM";
/** Stripe's Checkout Sessions stay open 24 hours unless told otherwise. The form is handed out a little less than that. */
export const FORM_TTL_MS = 23 * 60 * 60 * 1000;
/** After the Owner presses Pay: how often, and how many times, Stripe is asked whether the session completed. */
export const FORM_CHECK_EVERY_MS = 15_000;
export const FORM_CHECKS = 40;

/**
 * Whether a credit pack can be paid in Stripe's embedded form here. Every key has to be the same mode: Autumn's
 * sandbox, Stripe test keys, and a test publishable key (stripeConfig refuses a publishable key of the other mode,
 * and cardReadable refuses a Stripe secret key whose mode isn't Autumn's).
 */
export function checkoutFormAvailable(env: AutumnEnv): boolean {
  if (process.env[CHECKOUT_FORM_FLAG]?.trim() !== "sandbox") return false;
  if (env !== "sandbox") return false;
  const config = stripeConfig();
  return !!config && !config.livemode && cardReadable(env) && !!config.publishableKey && config.publishableKey.startsWith("pk_test_");
}

/** Whether the Owner's checkout may be handed the form's client secret now: Stripe's session is open, and not yet paid from here. */
export function formOpen(row: { stage: string; form?: { clientSecret?: string; openedAt: number } }, now: number): boolean {
  return row.stage === "payment_needed" && !!row.form?.clientSecret && now - row.form.openedAt < FORM_TTL_MS;
}

/** The Checkout Session a client secret belongs to: `cs_test_…_secret_…` is the session id, then the secret. */
export function sessionIdOf(clientSecret: string): string | null {
  const match = /^(cs_(?:test|live)_[A-Za-z0-9]+)_secret_[A-Za-z0-9]+$/.exec(clientSecret.trim());
  return match ? match[1] : null;
}

export type FormOutcome =
  /** Stripe took the payment. Credits are still only "added" once Autumn's paid invoice and the grant are read back. */
  | { kind: "complete"; stripeInvoiceId: string | null }
  /** Still open: not paid yet, or Stripe is still processing. `expiresAt` in ms when Stripe says. */
  | { kind: "open"; expiresAt: number | null }
  /** Stripe closed the session unpaid: nothing was charged for it. */
  | { kind: "expired" }
  /** The session isn't this purchase's: another customer, or the other mode. Never used, never guessed. */
  | { kind: "mismatch" };

/**
 * What Stripe's own record of the session says. A session that is complete but not yet paid (a bank debit still
 * settling) stays "open": only Stripe's "paid", then Autumn's paid invoice, counts as paid.
 */
export function formOutcome(session: RawCheckoutSession, expected: { sessionId: string; customerIds: string[]; livemode: boolean }): FormOutcome {
  if (session.id !== expected.sessionId) return { kind: "mismatch" };
  if (session.livemode !== undefined && session.livemode !== expected.livemode) return { kind: "mismatch" };
  const customer = typeof session.customer === "string" ? session.customer : (session.customer?.id ?? null);
  if (customer && expected.customerIds.length && !expected.customerIds.includes(customer)) return { kind: "mismatch" };
  if (session.status === "expired") return { kind: "expired" };
  if (session.status === "complete" && session.payment_status === "paid") {
    const invoice = typeof session.invoice === "string" ? session.invoice : (session.invoice?.id ?? null);
    return { kind: "complete", stripeInvoiceId: invoice && /^in_\w+$/.test(invoice) ? invoice : null };
  }
  return { kind: "open", expiresAt: typeof session.expires_at === "number" ? session.expires_at * 1000 : null };
}
