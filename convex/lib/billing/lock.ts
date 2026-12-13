/**
 * The rules for an unpaid Selestial plan, as the Owner set them on December 8, 2026 (convex/billingLock.ts
 * does the work; docs/billing/04-unpaid-plan.md explains it for people):
 *
 *   days 1-3          Stripe tries to collect once a day, 3 attempts in all (Stripe's retry schedule, set in
 *                     its dashboard: docs/billing/04-unpaid-plan.md). The Owner is told after the first failure,
 *                     and after the third that the account locks on day 7 unless paid. Nothing changes yet.
 *   day 7             the account locks: nobody on the team can open the workspace until the past-due amount
 *                     is paid. Agents, automations, booking pages, links and integrations keep running.
 *   7 days locked     the systems stop: every agent pauses and the developer API and knowledge upkeep stop.
 *                     Booking pages, quote and payment links, the cleaner portal and the records stay.
 *   paid (any time)   everything opens again at once, with the agents as the Owner left them.
 *
 * Selestial never cancels an unpaid plan by itself: staff decide (Stripe must be set to leave the subscription
 * past due when its retries end, not to cancel it). The attempt count is Stripe's own (`attempt_count` on the
 * invoice in its signed event); the lock follows the calendar from the first failure, so it happens on day 7
 * even if Stripe's schedule tries fewer times.
 */
const DAY = 86_400_000;

/** Collection attempts Stripe makes, once a day; after the last one the countdown to the lock is shown. */
export const COLLECTION_ATTEMPTS = 3;
/** From the first failed payment to the lock: 3 days of attempts, then 4 more days. */
export const LOCK_AFTER_FIRST_FAILURE_MS = 7 * DAY;
/** From the lock to the systems stopping. */
export const STOP_AFTER_LOCK_MS = 7 * DAY;

/** The Stripe invoice events that matter here. */
export const DUNNING_EVENTS = ["invoice.payment_failed", "invoice.paid", "invoice.voided", "invoice.marked_uncollectible", "invoice.payment_action_required"] as const;
export type DunningEventType = (typeof DUNNING_EVENTS)[number];

export type InvoiceEvent = {
  eventId: string;
  type: DunningEventType;
  invoiceId: string;
  stripeCustomerId: string | null;
  /** Only invoices for a subscription count: a one-off purchase is paid on the spot, never retried. */
  subscription: boolean;
  attempts: number;
  amountCents: number;
  currency: string;
  hostedUrl: string | null;
  nextAttemptAt: number | null;
  failure: string | null;
  /** An Autumn customer id found on the invoice itself (`company_<id>`), when Autumn put one there. */
  customerHint: string | null;
  at: number;
};

const str = (value: unknown, max = 200): string | null => (typeof value === "string" && value.length > 0 ? value.slice(0, max) : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Selestial's Autumn customer ids are `company_<convex id>` (lib/billing/access.ts customerIdFor). */
const CUSTOMER_ID = /^company_[a-z0-9]{10,64}$/;

/** Metadata keys Autumn is known to use for its own customer id. Read as hints only, then checked. */
const HINT_KEYS = ["autumn_customer_id", "autumn_id", "customer_id"];

function hintIn(metadata: unknown): string | null {
  const meta = obj(metadata);
  if (!meta) return null;
  for (const key of HINT_KEYS) {
    const value = str(meta[key]);
    if (value && CUSTOMER_ID.test(value)) return value;
  }
  return null;
}

/** An Autumn customer id anywhere Autumn might have put one on the invoice: its own metadata, the subscription's, or a line's. */
export function customerHintOf(invoice: Record<string, unknown>): string | null {
  const parent = obj(invoice.parent);
  const candidates: unknown[] = [invoice.metadata, obj(invoice.subscription_details)?.metadata, obj(parent?.subscription_details)?.metadata];
  const lines = obj(invoice.lines)?.data;
  if (Array.isArray(lines)) for (const line of lines.slice(0, 20)) candidates.push(obj(line)?.metadata);
  for (const metadata of candidates) {
    const hint = hintIn(metadata);
    if (hint) return hint;
  }
  return null;
}

/** The Autumn customer id on a Stripe customer's metadata, when Autumn put one there. */
export function customerHintOfCustomer(customer: unknown): string | null {
  return hintIn(obj(customer)?.metadata);
}

/**
 * A verified Stripe event body, read into the few facts used here. Anything that isn't an invoice event
 * this file handles, or lacks an id, is null and ignored.
 */
export function parseInvoiceEvent(body: string): InvoiceEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const event = obj(parsed);
  const type = str(event?.type);
  if (!event || !type || !(DUNNING_EVENTS as readonly string[]).includes(type)) return null;
  const eventId = str(event.id, 100);
  const invoice = obj(obj(event.data)?.object);
  const invoiceId = str(invoice?.id, 100);
  if (!eventId || !invoice || !invoiceId) return null;
  const parent = obj(invoice.parent);
  const subscription = Boolean(str(invoice.subscription) ?? obj(invoice.subscription) ?? str(obj(parent?.subscription_details)?.subscription) ?? (str(invoice.billing_reason)?.startsWith("subscription") ? "yes" : null));
  const customer = invoice.customer;
  const lastError = obj(obj(invoice.last_finalization_error) ?? obj(obj(invoice.payment_intent)?.last_payment_error));
  const nextAttempt = num(invoice.next_payment_attempt);
  const created = num(event.created);
  return {
    eventId,
    type: type as DunningEventType,
    invoiceId,
    stripeCustomerId: str(customer, 100) ?? str(obj(customer)?.id, 100),
    subscription,
    attempts: Math.max(0, Math.floor(num(invoice.attempt_count) ?? 0)),
    amountCents: Math.max(0, Math.round(num(invoice.amount_remaining) ?? num(invoice.amount_due) ?? 0)),
    currency: (str(invoice.currency, 10) ?? "usd").toLowerCase(),
    hostedUrl: str(invoice.hosted_invoice_url, 500),
    nextAttemptAt: nextAttempt ? nextAttempt * 1000 : null,
    failure: str(lastError?.message, 300),
    customerHint: customerHintOf(invoice),
    at: created ? created * 1000 : Date.now(),
  };
}

/** When an invoice that first failed at `firstFailedAt` locks the account, if still unpaid. */
export function lockDueAt(firstFailedAt: number): number {
  return firstFailedAt + LOCK_AFTER_FIRST_FAILURE_MS;
}

/** When a lock that began at `lockedAt` stops the company's systems, if still unpaid. */
export function stopDueAt(lockedAt: number): number {
  return lockedAt + STOP_AFTER_LOCK_MS;
}

/**
 * After a processing bank payment fails, the Owner gets at least this long before the stop: the days the bank
 * took to say no are not counted against them.
 */
export const GRACE_AFTER_RETURNED_PAYMENT_MS = 2 * DAY;
/** A payment still processing after this long is asked about again at Stripe (bank debits usually settle in 4 business days). */
export const PROCESSING_RECHECK_MS = 6 * 60 * 60 * 1000;

/** When the stop is due for a locked row, counting the grace after a payment that was processing and failed. */
export function stopDueFor(row: { lockedAt?: number; processingFailedAt?: number }): number | null {
  if (row.lockedAt === undefined) return null;
  const base = stopDueAt(row.lockedAt);
  return row.processingFailedAt !== undefined ? Math.max(base, row.processingFailedAt + GRACE_AFTER_RETURNED_PAYMENT_MS) : base;
}

/**
 * Whether this unpaid invoice holds the company's lock now. A locked invoice whose payment is processing does
 * not (the provisional unlock); one that is resolved never does.
 */
export function holdsLock(row: { lockedAt?: number; resolvedAt?: number; processingSince?: number }): boolean {
  return row.lockedAt !== undefined && row.resolvedAt === undefined && row.processingSince === undefined;
}

/** "$299.00", for screens and notices. */
export function moneyWords(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}
