/**
 * What a company pays for a run over Stripe Connect, so that Selestial's own costs are covered and contractor pay never is
 * what covers them. Whole US cents. Stripe's prices, read on December 29, 2026 (stripe.com/pricing/local-payment-methods and
 * stripe.com/connect/pricing, "You handle pricing"):
 *  - charging a bank: 0.8%, at most $5.00. Stripe keeps it even when all of the money goes back;
 *  - a charge the bank refuses: $4.00; one it takes back: $15.00; confirming a bank when it is connected: $1.50;
 *  - sending contractors' money to their banks: 0.25% and 25¢ each time, and $2.00 for each contractor paid in a month.
 *
 * The company pays two things on top of the pay. The transfer fee is 1% of it, from $2.00 to $6.00: always more than charging
 * the bank costs, and what is over pays for confirming the bank. What Stripe charges to pay the contractors is passed on as it
 * is. What a refused or taken back charge costs is added to that company's next run, never spread over others.
 */
export const FEE_RATE_WORDS = "1% of the pay, from $2 to $6";
export const PAYOUT_RATE_WORDS = "0.25% of the pay, 25¢ for each contractor, and $2 for each contractor the first time they're paid in a month";
const [LEAST, MOST] = [200, 600];
export const REFUSED_CENTS = 400;
export const TAKEN_BACK_CENTS = 1500;
/** What Stripe charges for a contractor in any month it sends money to their bank. */
export const MONTHLY_CENTS = 200;
const EACH_CENTS = 25;

/** What Stripe takes for one charge of `cents`. */
export const stripeTakes = (cents: number): number => Math.min(500, Math.ceil(cents * 0.008));

/** The two fees on a run. `first`: nobody has paid Stripe's monthly $2 for them yet. `dueCents` is charged with it, so it costs too. */
export function runFee(going: readonly { cents: number; first: boolean }[], dueCents = 0): { cents: number; payoutCents: number } {
  const pay = going.reduce((sum, g) => sum + g.cents, 0);
  if (pay <= 0) return { cents: 0, payoutCents: 0 };
  const payoutCents = Math.ceil(pay / 400) + going.length * EACH_CENTS + going.filter((g) => g.first).length * MONTHLY_CENTS;
  let cents = Math.min(MOST, Math.max(LEAST, Math.ceil(pay / 100)));
  // Many small payments: charging the bank for all of it can cost more than 1% of the pay alone.
  while (cents < stripeTakes(pay + payoutCents + dueCents + cents)) cents += 1;
  return { cents, payoutCents };
}
