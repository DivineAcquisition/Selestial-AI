/**
 * Selestial Partners: the program rules and the money arithmetic. Pure, so the backend, the portal and the tests
 * read one set of rules and compute every figure the same way. AI never computes or changes any of this.
 *
 * Rules are versioned. A commission keeps the version it was earned under (partnerCommissions.rulesVersion), so a
 * later version never rewrites what was already earned. A version is "draft" until staff publish it after legal
 * review; while it is a draft, nothing public quotes its numbers as a promise.
 *
 * Confirmed with Selestial (December 2026), version 1:
 *   Commission     25% of what was collected on a plan invoice, after discounts, without tax.
 *   Eligible       Recruiter and full-platform plan payments. Never credit or messaging top-ups.
 *   Duration       the referred company's first 3 paid plan invoices, whenever they are paid. A fully refunded
 *                  invoice does not use up one of the three.
 *   Attribution    the last partner link clicked within 60 days; locked when the company is created. Existing
 *                  customers never qualify; existing leads only with staff approval.
 *   Activation     paying Selestial customers get a link at once; external promoters after staff approval. Every
 *                  partner's first payout needs staff review.
 *   Status         only an active partner earns: an invoice paid while staff have the partner suspended books no
 *                  commission, and reinstating resumes earning from the next invoice, nothing back-filled. What was
 *                  already earned is kept and still reverses on a refund or lost dispute.
 *   Hold           30 days after the payment, then available.
 *   Payouts        monthly on the 15th, USD only, US partners only, via Stripe Connect Express, minimum $50;
 *                  smaller balances roll over. Staff release every batch.
 *   Reversals      a refund or lost dispute reverses the matching share; after payout it is netted from future
 *                  earnings (a negative balance). A balance negative for 90 days goes to staff review. A partner's
 *                  bank account is never debited. A won dispute reinstates.
 *   Discount       none for referred customers.
 */

export type ProgramRules = {
  version: number;
  status: "draft" | "published";
  /** Commission in basis points of the eligible amount (2500 = 25%). */
  rateBps: number;
  /** How many of the referred company's paid plan invoices earn commission. */
  paidInvoices: number;
  eligibleProducts: readonly ("recruiter" | "platform")[];
  attributionDays: number;
  precedence: "last_click" | "first_click";
  holdDays: number;
  payoutDayOfMonth: number;
  minimumPayoutCents: number;
  currency: "usd";
  countries: readonly string[];
  staffReleasesBatches: boolean;
  negativeReviewDays: number;
  customerDiscountBps: number;
};

export const RULES_V1: ProgramRules = {
  version: 1,
  status: "draft",
  rateBps: 2500,
  paidInvoices: 3,
  eligibleProducts: ["recruiter", "platform"],
  attributionDays: 60,
  precedence: "last_click",
  holdDays: 30,
  payoutDayOfMonth: 15,
  minimumPayoutCents: 5000,
  currency: "usd",
  countries: ["US"],
  staffReleasesBatches: true,
  negativeReviewDays: 90,
  customerDiscountBps: 0,
};

export const DAY_MS = 86_400_000;

/** Commission on an eligible amount, in whole cents. Rounded down: a partner is never paid a fraction Selestial did not compute. */
export function commissionCents(eligibleCents: number, rateBps: number): number {
  if (!Number.isFinite(eligibleCents) || eligibleCents <= 0) return 0;
  return Math.floor((Math.round(eligibleCents) * rateBps) / 10_000);
}

/**
 * The share of a commission a refund reverses: proportional to the refunded part of the eligible amount, rounded
 * up so a full refund always reverses everything, and never more than what is still unreversed.
 */
export function reversalCents(args: { commissionCents: number; eligibleCents: number; refundedCents: number; alreadyReversedCents: number }): number {
  const remaining = Math.max(0, args.commissionCents - args.alreadyReversedCents);
  if (remaining === 0 || args.eligibleCents <= 0 || args.refundedCents <= 0) return 0;
  if (args.refundedCents >= args.eligibleCents) return remaining;
  return Math.min(remaining, Math.ceil((args.commissionCents * args.refundedCents) / args.eligibleCents));
}

export type Decision = { earn: true; cents: number; ordinal: number } | { earn: false; reason: string };

/**
 * Whether a verified plan payment earns commission. `countedBefore` is how many of the company's earlier invoices
 * still count (not fully refunded). Taxes are already excluded from `valueCents`.
 */
export function decideCommission(rules: ProgramRules, payment: { product: string; valueCents: number; currency: string; kind: string }, countedBefore: number): Decision {
  if (payment.kind === "credit_purchase" || payment.kind === "messaging_purchase" || payment.kind === "refund" || payment.kind === "cancellation") return { earn: false, reason: "not a plan payment" };
  if (!(rules.eligibleProducts as readonly string[]).includes(payment.product)) return { earn: false, reason: "product not eligible" };
  if (payment.currency.toLowerCase() !== rules.currency) return { earn: false, reason: "currency not supported" };
  if (payment.valueCents <= 0) return { earn: false, reason: "nothing collected" };
  if (countedBefore >= rules.paidInvoices) return { earn: false, reason: "earning window complete" };
  const cents = commissionCents(payment.valueCents, rules.rateBps);
  if (cents <= 0) return { earn: false, reason: "rounds to zero" };
  return { earn: true, cents, ordinal: countedBefore + 1 };
}

export type Click = { partnerId: string; at: number; linkId?: string };

/** Which partner owns a referral at the locking moment: the chosen click within the window, or nobody. */
export function chooseAttribution(rules: Pick<ProgramRules, "attributionDays" | "precedence">, clicks: readonly Click[], lockAt: number): Click | null {
  const window = rules.attributionDays * DAY_MS;
  const inWindow = clicks.filter((c) => c.at <= lockAt && lockAt - c.at <= window);
  if (inWindow.length === 0) return null;
  const sorted = [...inWindow].sort((a, b) => a.at - b.at);
  return rules.precedence === "last_click" ? sorted[sorted.length - 1] : sorted[0];
}

/** The next payout date (the 15th, UTC) on or after `now`. */
export function nextPayoutDate(rules: Pick<ProgramRules, "payoutDayOfMonth">, now: number): number {
  const d = new Date(now);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), rules.payoutDayOfMonth);
  if (at < Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, rules.payoutDayOfMonth);
  return at;
}

export type PayoutStatus = "reserved" | "processing" | "transferred" | "paid" | "failed" | "returned";
/** A commission as the ledger holds it. `reversedCents` is what was reversed before it entered a payout. */
export type LedgerCommission = { cents: number; reversedCents: number; availableAt: number; payoutStatus?: PayoutStatus };
/** Any other ledger line: a reversal after payout (negative), a reinstatement, a staff adjustment or write-off. */
export type LedgerAdjustment = { cents: number; /** A reversal, or the reinstatement that undoes one. */ reversal?: boolean; payoutStatus?: PayoutStatus };

export type Balances = {
  /** Earned but still in the hold period. */
  pendingCents: number;
  /** Matured and not in any payout. Negative after a reversal of money already paid: netted from future earnings. */
  availableCents: number;
  /** In a payout being prepared or sent. */
  processingCents: number;
  /** Sent to the partner's Stripe account (transferred) or on to their bank (paid). */
  paidCents: number;
  /** Still reversed by refunds and lost disputes (a won one gives its share back), shown for transparency; already reflected in the figures above. */
  reversedCents: number;
};

const IN_FLIGHT = new Set<PayoutStatus | undefined>(["reserved", "processing"]);
const SENT = new Set<PayoutStatus | undefined>(["transferred", "paid"]);

/**
 * The partner's figures, each cent in exactly one bucket. A failed or returned payout releases its lines (the
 * ledger clears their payout), so they count as available again; they are never in two buckets.
 */
export function balances(commissions: readonly LedgerCommission[], adjustments: readonly LedgerAdjustment[], now: number): Balances {
  const out: Balances = { pendingCents: 0, availableCents: 0, processingCents: 0, paidCents: 0, reversedCents: 0 };
  const place = (cents: number, status: PayoutStatus | undefined, matured: boolean) => {
    if (SENT.has(status)) out.paidCents += cents;
    else if (IN_FLIGHT.has(status)) out.processingCents += cents;
    else if (matured) out.availableCents += cents;
    else out.pendingCents += cents;
  };
  for (const c of commissions) {
    out.reversedCents += c.reversedCents;
    place(c.cents - c.reversedCents, c.payoutStatus, c.availableAt <= now);
  }
  for (const a of adjustments) {
    if (a.reversal) out.reversedCents += -a.cents;
    place(a.cents, a.payoutStatus, true);
  }
  return out;
}

export type PayoutCheck = { ok: true; cents: number } | { ok: false; reason: string };

/** Every check before a payout is reserved. All must pass; the first failure is the reason shown to staff and partner. */
export function payoutCheck(rules: ProgramRules, p: { availableCents: number; status: string; approvedForPayout: boolean; country: string; payoutsEnabled: boolean; held: boolean; globalHold: boolean }): PayoutCheck {
  if (rules.status !== "published") return { ok: false, reason: "Program terms are not published yet." };
  if (p.globalHold) return { ok: false, reason: "Payouts are paused for the program." };
  if (p.status !== "active") return { ok: false, reason: "Partner is not active." };
  if (p.held) return { ok: false, reason: "Payouts are on hold for this partner." };
  if (!p.approvedForPayout) return { ok: false, reason: "Waiting for Selestial's first-payout review." };
  if (!rules.countries.includes(p.country)) return { ok: false, reason: "Payouts are only available to partners in the United States." };
  if (!p.payoutsEnabled) return { ok: false, reason: "Payout setup with Stripe is not complete." };
  if (p.availableCents < rules.minimumPayoutCents) return { ok: false, reason: `Available balance is below the $${(rules.minimumPayoutCents / 100).toFixed(0)} minimum.` };
  return { ok: true, cents: p.availableCents };
}

/** Destinations a partner link may send people to. Only these paths; never a URL from the link itself. */
export const DESTINATIONS = {
  // The default (December 8, 2026): a referred owner lands on account creation, not a page that leads to a call.
  signup: { label: "Create an account", path: "/signup" },
  home: { label: "Selestial home", path: "/" },
  recruiter: { label: "Recruiter offer", path: "/recruiter" },
  platform: { label: "Full platform", path: "/ai-team" },
  call: { label: "Book a call", path: "/book-a-call" },
} as const;
export type Destination = keyof typeof DESTINATIONS;
export function destinationPath(key: string | null | undefined): string {
  return key && Object.hasOwn(DESTINATIONS, key) ? DESTINATIONS[key as Destination].path : "/";
}

/** Referral codes: 6–20 of a–z, 0–9 and single hyphens. Case-insensitive, stored lowercase. */
export function normalizeCode(raw: string): string | null {
  const code = raw.trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){5,19}$/.test(code) ? code : null;
}

/** Campaign labels a partner may put on a link: short, plain. */
export function normalizeCampaign(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const label = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return label || undefined;
}
