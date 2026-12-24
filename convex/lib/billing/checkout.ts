/**
 * What the Owner sees about a purchase, decided from evidence and never from a request having been sent.
 *
 * A purchase is a billing intent (convex/billing.ts). Its `stage` is the internal step: "done" there means only
 * that Autumn accepted the attach without asking for a payment page. It does not mean the money arrived or the
 * credits were granted. The customer-visible state below needs independent evidence for each claim:
 *
 *   paid       Autumn's own paid invoice for this purchase (matched by `matchInvoices`), read back during sync.
 *   fulfilled  for a credit pack, the purchased-credit grant on Autumn's balance (`allocateGrants`); for messaging
 *              funds, the messaging top-up ledger row; for a plan, the plan on Autumn's record.
 *
 * Pure functions only: convex/billing.ts calls them with what it read, and the tests call them directly.
 */
import { CREDIT_PACKS } from "./catalog";

/** The metadata key Selestial puts on every attach. Autumn copies attach metadata onto the invoice it creates. */
export const ORDER_METADATA_KEY = "selestial_order";

export type InvoiceEvidence = {
  id: string;
  stripe_id?: string | null;
  plan_ids?: string[] | null;
  status: string;
  total: number;
  currency: string;
  created_at: number;
  hosted_invoice_url: string | null;
  metadata?: Record<string, unknown> | null;
};

export type OpenPurchase = {
  id: string;
  kind: "top_up" | "messaging_top_up";
  planId: string | null;
  quantity: number | null;
  createdAt: number;
  /** Autumn charged it directly (attach answered without a payment page). Such a purchase claims its invoice first. */
  chargedDirectly: boolean;
  /** Its payment page is no longer offered (lib/billing/hosted.ts). A late payment is still its own, but it is looked at last. */
  closed?: boolean;
  /** Stripe's invoice id from the attach answer, when Autumn named it. */
  stripeInvoiceId: string | null;
  /** What the Owner confirmed, in cents, when known. */
  confirmedCents: number | null;
};

/** The least a matching invoice can total, in major units: a messaging top-up is exactly its funds, a pack its approved price. */
export function leastCharge(purchase: Pick<OpenPurchase, "kind" | "planId" | "quantity">): number {
  if (purchase.kind === "messaging_top_up") return (purchase.quantity ?? 0) / 10_000;
  return (CREDIT_PACKS.find((pack) => pack.planId === purchase.planId)?.priceCents ?? 0) / 100;
}

/** The order an invoice was tagged with at attach, or null for an untagged (older or provider-made) invoice. */
export function orderOf(invoice: InvoiceEvidence): string | null {
  const value = invoice.metadata?.[ORDER_METADATA_KEY];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export type InvoiceMatch = { matches: Map<string, InvoiceEvidence>; ambiguous: Set<string>; how: Map<string, "order" | "stripe_id" | "unique" | "amount"> };

/**
 * Which paid invoice belongs to which open purchase. Stable identifiers first: the order id Selestial put on the
 * attach (echoed on Autumn's invoice) or Stripe's invoice id from the attach answer. An invoice tagged with one
 * purchase is never handed to another. Only untagged invoices are matched by product, time and amount, and only
 * when exactly one purchase could own exactly one invoice. Two identical purchases that both could own the same
 * invoices are left unmatched ("ambiguous") for support: no guess, and nothing granted twice.
 */
export function matchInvoices(purchases: OpenPurchase[], invoices: InvoiceEvidence[], alreadyClaimed: ReadonlySet<string>): InvoiceMatch {
  const matches = new Map<string, InvoiceEvidence>();
  const how = new Map<string, "order" | "stripe_id" | "unique" | "amount">();
  const ambiguous = new Set<string>();
  const claimed = new Set(alreadyClaimed);
  const paid = invoices.filter((row) => row.status === "paid");
  // Pass 1: exact evidence.
  for (const purchase of purchases) {
    const found = paid.find((row) => !claimed.has(row.id) && (orderOf(row) === purchase.id || (purchase.stripeInvoiceId !== null && row.stripe_id === purchase.stripeInvoiceId)));
    if (!found) continue;
    claimed.add(found.id);
    matches.set(purchase.id, found);
    how.set(purchase.id, orderOf(found) === purchase.id ? "order" : "stripe_id");
  }
  // An invoice tagged with any order (one of these, or one outside this window) is that order's alone.
  const untagged = paid.filter((row) => !claimed.has(row.id) && orderOf(row) === null);
  const candidates = (purchase: OpenPurchase) =>
    untagged.filter((row) => !claimed.has(row.id) && (row.plan_ids ?? []).includes(purchase.planId ?? "") && row.created_at >= purchase.createdAt && Number(row.total) >= leastCharge(purchase)).sort((a, b) => a.created_at - b.created_at);
  // Pass 2: purchases Autumn charged directly, then those paid on a page, then those whose page was closed; each tier
  // settles before the next looks.
  const tierOf = (row: OpenPurchase) => (row.closed ? 2 : row.chargedDirectly ? 0 : 1);
  for (const tier of [0, 1, 2]) {
    const open = purchases.filter((row) => tierOf(row) === tier && !matches.has(row.id));
    const sets = new Map(open.map((row) => [row.id, candidates(row)]));
    for (const purchase of open) {
      let mine = sets.get(purchase.id)!.filter((row) => !claimed.has(row.id));
      if (!mine.length) continue;
      // Another open purchase of the same thing that could own one of the same invoices: nobody can say whose it is.
      const rival = open.some((other) => other.id !== purchase.id && !matches.has(other.id) && sets.get(other.id)!.some((row) => !claimed.has(row.id) && mine.includes(row)));
      if (rival) {
        ambiguous.add(purchase.id);
        continue;
      }
      let rule: "unique" | "amount" = "unique";
      if (mine.length > 1 && purchase.confirmedCents !== null) {
        mine = mine.filter((row) => Math.round(Number(row.total) * 100) === purchase.confirmedCents);
        rule = "amount";
      }
      if (mine.length !== 1) {
        ambiguous.add(purchase.id);
        continue;
      }
      claimed.add(mine[0].id);
      matches.set(purchase.id, mine[0]);
      how.set(purchase.id, rule);
    }
  }
  for (const id of matches.keys()) ambiguous.delete(id);
  return { matches, ambiguous, how };
}

export type GrantClaim = { id: string; quantity: number; createdAt: number; /** Purchased credits granted when the Owner confirmed. */ baseline: number | null; fulfilled: boolean; paid: boolean };

/**
 * Which paid credit packs Autumn's balance shows granted. A pack counts as granted once the purchased-credit grant
 * has grown by its quantity since its baseline, after the grants of other packs that landed after that baseline.
 * So two packs paid at once with only one grant visible show one granted and one still updating, never both.
 */
export function allocateGrants(claims: GrantClaim[], grantedNow: number): Set<string> {
  const done = new Set(claims.filter((row) => row.fulfilled).map((row) => row.id));
  const ordered = [...claims].sort((a, b) => a.createdAt - b.createdAt);
  for (const claim of ordered) {
    if (done.has(claim.id) || !claim.paid || claim.baseline === null) continue;
    const others = ordered.filter((other) => other.id !== claim.id && done.has(other.id) && other.baseline !== null && claim.baseline! < other.baseline + other.quantity);
    const available = grantedNow - claim.baseline - others.reduce((sum, other) => sum + other.quantity, 0);
    if (available >= claim.quantity) done.add(claim.id);
  }
  return done;
}

/** "page_open": the provider's payment page is open for it and nothing is paid yet (lib/billing/hosted.ts). */
export type CheckoutState = "preparing" | "ready" | "card_needed" | "submitting" | "pay_form" | "page_open" | "bank_action" | "checking" | "paid_pending" | "fulfilled" | "failed" | "refunded";

export type StateInput = {
  kind: string;
  stage: "previewing" | "awaiting_confirmation" | "card_needed" | "checking_card" | "submitting" | "done" | "payment_needed" | "failed";
  attempts?: number;
  unconfirmed?: boolean;
  reconcile?: "ambiguous" | "stuck";
  paidAt?: number;
  fulfilledAt?: number;
  url?: string | null;
  /** An open Stripe invoice this purchase can be paid with inside Selestial. */
  payInvoice?: boolean;
  /** The plan (or scheduled plan) on Autumn's record is the one bought. Plans only. */
  planObserved?: boolean;
  refunded?: boolean;
  /** Stripe's embedded form for Autumn's Checkout Session is open for this purchase (lib/billing/checkoutForm.ts). */
  payForm?: boolean;
  /** The provider's own payment page is offered for this purchase now. */
  pageOpen?: boolean;
  /** A plan paid on the provider's page: whether anything was due today, so the plan alone isn't taken as proof of payment. */
  hostedPlan?: { due: boolean };
  /** A move to a smaller plan at renewal: nothing is paid, so once billing accepted it there is no payment to check. */
  atRenewal?: boolean;
};

/**
 * The one customer-visible state of a purchase. Legacy `stage` values are kept for the code that needs them;
 * this decides what the Owner is told. "fulfilled" needs payment and grant evidence for packs and funds, and the
 * plan on Autumn's record for plans. Changes that charge nothing (cancel, keep, portal) keep their legacy meaning.
 */
export function checkoutState(input: StateInput): CheckoutState {
  const purchase = input.kind === "top_up" || input.kind === "messaging_top_up";
  if (input.refunded) return "refunded";
  if (purchase && input.fulfilledAt !== undefined) return "fulfilled";
  if (purchase && input.paidAt !== undefined) return "paid_pending";
  // Once a plan was paid for and seen, that purchase is over: a later change of plan says nothing about it.
  if (input.hostedPlan && input.fulfilledAt !== undefined) return "fulfilled";
  if (input.hostedPlan && (input.stage === "done" || input.stage === "payment_needed")) {
    // Both halves: Autumn's paid invoice (when something was due) and the plan itself on Autumn's record.
    if (input.planObserved && (input.paidAt !== undefined || !input.hostedPlan.due)) return "fulfilled";
    if (input.paidAt !== undefined) return "paid_pending";
    if (input.planObserved) return "checking";
  }
  if (input.reconcile !== undefined) return "checking";
  switch (input.stage) {
    case "previewing":
      return "preparing";
    case "awaiting_confirmation":
      return "ready";
    case "card_needed":
    case "checking_card":
      return "card_needed";
    case "submitting":
      return (input.attempts ?? 0) > 0 ? "checking" : "submitting";
    case "payment_needed":
      if (input.payForm) return "pay_form";
      if (input.pageOpen) return "page_open";
      return input.url || input.payInvoice ? "bank_action" : "checking";
    case "failed":
      return input.unconfirmed ? "checking" : "failed";
    case "done":
      if (purchase) return "checking";
      if (input.kind === "plan_change" && !input.atRenewal) return input.planObserved ? "fulfilled" : "checking";
      return "fulfilled";
  }
}

/** States where money may be moving: the purchase is listed in Billing and nothing new should be bought on top of it. */
export const UNRESOLVED_STATES: ReadonlySet<CheckoutState> = new Set(["submitting", "pay_form", "page_open", "bank_action", "checking", "paid_pending"]);

/** A short, readable reference for support. Not a secret: it only names the purchase inside the company's own account. */
export function purchaseReference(id: string): string {
  return `SEL-${id.slice(-8).toUpperCase()}`;
}
