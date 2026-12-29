/**
 * What a company pays for a run over Stripe Connect, so that Selestial's own costs are covered and contractor pay never is
 * what covers them. Whole US cents. Stripe's prices, read on December 29, 2026 (stripe.com/pricing/local-payment-methods and
 * stripe.com/connect/pricing):
 *  - charging a bank: 0.8%, at most $5.00. Stripe keeps it even when all of the money goes back;
 *  - a charge the bank refuses: $4.00; one it takes back: $15.00; confirming a bank when it is connected: $1.50;
 *  - paying contractors: nothing, because their accounts are made with Stripe handling pricing (stripeConnectPay.ts).
 *
 * The fee is 1% of the contractor pay, from $2.00 to $6.00. It is always more than the charge costs, and what is over pays
 * for confirming the bank. What a refused or taken back charge costs is added to that company's next run, never spread over others.
 */
export const FEE_RATE_WORDS = "1% of the run, from $2 to $6";
const [LEAST, MOST] = [200, 600];
export const REFUSED_CENTS = 400;
export const TAKEN_BACK_CENTS = 1500;

export const transferFee = (payCents: number): number => (payCents <= 0 ? 0 : Math.min(MOST, Math.max(LEAST, Math.ceil(payCents / 100))));

/** What Stripe takes for one charge of `cents`: only used to check that the fee covers it. */
export const stripeTakes = (cents: number): number => Math.min(500, Math.ceil(cents * 0.008));
