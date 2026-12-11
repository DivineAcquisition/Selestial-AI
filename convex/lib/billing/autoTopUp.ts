/**
 * Automatic AI credit top-ups: the policy the Owner agrees to, in words, before Selestial buys anything for them.
 *
 * Off unless the Owner turns it on with the exact wording shown. Each top-up is one approved credit pack, bought
 * through Autumn exactly as a pack bought by hand is (convex/billing.ts runIntent), so Autumn's accounting sees it,
 * and at most `maxPerMonth` times a calendar month. Nothing is bought while packs are off sale, the plan is not
 * active, the account is locked or a payment is past due.
 */
import type { CreditPack } from "./catalog";

/** At most this many automatic top-ups a calendar month, whatever the Owner sets. */
export const AUTO_TOP_UP_MAX_PER_MONTH = 5;
/** The lowest and highest balances a top-up can be set to start below. */
export const AUTO_TOP_UP_BELOW = { min: 10, max: 100_000 } as const;

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The authorization the Owner ticks. Saved word for word with who agreed and when. */
export function creditAutoTopUpWording(input: { pack: Pick<CreditPack, "credits" | "priceCents">; belowCredits: number; maxPerMonth: number }): string {
  const times = input.maxPerMonth;
  return `I authorize Selestial to charge my saved payment method ${usd(input.pack.priceCents)} (plus any applicable tax) for ${input.pack.credits.toLocaleString("en-US")} AI credits whenever available credits fall below ${input.belowCredits.toLocaleString("en-US")}, up to ${times} time${times === 1 ? "" : "s"} (${usd(times * input.pack.priceCents)}) per calendar month, until I turn automatic top-up off. Each top-up appears on its own receipt.`;
}

/** The calendar month (UTC) a moment falls in, as its first instant. */
export function monthStart(at: number): number {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}
