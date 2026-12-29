/**
 * Automatic AI credit top-ups: the policy the Owner agrees to, in words, before Selestial buys anything for them.
 *
 * Off unless the Owner turns it on with the exact wording shown. Each top-up is one approved credit pack, bought
 * through Autumn exactly as a pack bought by hand is (convex/billing.ts runIntent), so Autumn's accounting sees it,
 * and at most `maxPerMonth` times a calendar month. Nothing is bought while packs are off sale, the plan is not
 * active, the account is locked or a payment is past due.
 */

/** At most this many automatic top-ups a calendar month, whatever the Owner sets. */
export const AUTO_TOP_UP_MAX_PER_MONTH = 5;
/** The lowest and highest balances a top-up can be set to start below. */
export const AUTO_TOP_UP_BELOW = { min: 10, max: 100_000 } as const;

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The authorization the Owner ticks. Saved word for word with who agreed and when. */
export function creditAutoTopUpWording(input: { pack: { credits: number; priceCents: number }; belowCredits: number; maxPerMonth: number }): string {
  const times = input.maxPerMonth;
  return `I authorize Selestial to charge my saved payment method ${usd(input.pack.priceCents)} (plus any applicable tax) for ${input.pack.credits.toLocaleString("en-US")} AI credits whenever available credits fall below ${input.belowCredits.toLocaleString("en-US")}, up to ${times} time${times === 1 ? "" : "s"} (${usd(times * input.pack.priceCents)}) per calendar month, until I turn automatic top-up off. Each top-up appears on its own receipt.`;
}

/** The calendar month (UTC) a moment falls in, as its first instant. */
export function monthStart(at: number): number {
  const date = new Date(at);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** After an automatic top-up is accepted, this long is left for the balance to show it. */
const SETTLING_MS = 15 * 60_000;
/** How long after an old invoice was seen paid its credits may still not show. */
const LATE_CREDITS_MS = 60 * 60_000;
/** A charge billing refused outright is tried again the same day once, for a passing trouble, and no more: never a card in a loop. */
const REFUSED_A_DAY = 2;
const DAY = 24 * 60 * 60_000;

/** Whether billing refused as many automatic top-ups in the last day as are tried in one. Nothing was charged for any of them. */
export const refusedEnough = (rows: readonly EarlierTopUp[], now: number): boolean => rows.filter((row) => row.stage === "failed" && !row.unconfirmed && now - row.updatedAt < DAY).length >= REFUSED_A_DAY;

/** An automatic top-up, as far as the next one is concerned. `stripeInvoiceId`: the invoice Autumn named for it. */
export type EarlierTopUp = { stage: string; unconfirmed?: boolean; fulfilledAt?: number; settledAt?: number; createdAt: number; updatedAt: number; stripeInvoiceId?: string };

/**
 * Whether an earlier automatic top-up holds back the next one, whatever month it was opened in:
 *
 *   busy   it is on its way, it was charged and its credits haven't shown yet, or billing never said whether it went
 *          through. It may have been paid for, so nothing is bought on top of it. Past `window` its invoice is no longer
 *          looked for, and it stops counting.
 *   owed   it couldn't be charged. It waits until its invoice is settled, paid or voided, so an old invoice paid late never
 *          comes on top of a new pack. One with no invoice to follow waits for the next month, at least `window`.
 *
 * Settled isn't free at once: a paid one's credits may show some time after its invoice, so it is "busy" for an hour, and
 * a voided one waits out `window`, so a card that fails is never tried in a loop. Then it is free for good. `settledAt` is
 * kept on the purchase, since billing keeps only the newest invoices.
 */
export function holdsBackNext(row: EarlierTopUp, input: { now: number; window: number; month: number }): "busy" | "owed" | null {
  if (row.stage === "payment_needed") {
    if (row.settledAt !== undefined) return input.now >= Math.max(row.createdAt + input.window, row.settledAt + LATE_CREDITS_MS) ? null : "busy";
    if (row.stripeInvoiceId !== undefined) return "owed";
    return row.createdAt < input.month && input.now - row.createdAt >= input.window ? null : "owed";
  }
  if (row.stage === "done" && input.now - row.updatedAt < SETTLING_MS) return "busy";
  if (input.now - row.createdAt >= input.window) return null;
  if (row.stage === "done") return row.fulfilledAt === undefined ? "busy" : null;
  if (row.stage === "failed") return row.unconfirmed ? "busy" : null;
  return "busy";
}
