/**
 * What Stripe says about paying one of Selestial's own invoices, read from the invoice with its PaymentIntent
 * filled in (lib/finance/stripe.ts getPlatformInvoiceForPayment). Pure, so every case is tested on its own.
 *
 * The rule this file exists for: a payment Stripe calls "processing" (a bank debit, or a card Stripe has not
 * finished settling) is never "paid". Only an invoice whose own status is "paid" is paid. Processing is its own
 * state, shown as "Your payment is processing", and nothing ever offers to pay again while it lasts.
 */

const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" ? (value as Record<string, unknown>) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export type InvoicePaymentState =
  /** Stripe's invoice says paid. The only state that is. */
  | "paid"
  /** A payment was made and Stripe is still settling it (bank debits take days). Not paid, not failed. */
  | "processing"
  /** The bank wants the cardholder to approve it (3-D Secure). */
  | "requires_action"
  /** Open with no payment under way: it can be paid. */
  | "open"
  /** Voided: nothing is owed. */
  | "void"
  /** Stripe stopped trying; still owed, and still payable. */
  | "uncollectible"
  /** A draft or anything else: not payable from here. */
  | "other";

export type PaymentReading = { state: InvoicePaymentState; paymentIntentId: string | null; clientSecret: string | null; amountPaidCents: number };

/** The PaymentIntents on an invoice, under either API version's field (`payment_intent`, or `payments.data[].payment.payment_intent`). */
function intentsOf(invoice: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const direct = obj(invoice.payment_intent);
  if (direct) out.push(direct);
  const listed = obj(invoice.payments)?.data;
  for (const row of Array.isArray(listed) ? listed : []) {
    const intent = obj(obj(obj(row)?.payment)?.payment_intent);
    if (intent) out.push(intent);
  }
  return out;
}

export function invoicePaymentState(raw: unknown): PaymentReading {
  const invoice = obj(raw) ?? {};
  const status = str(invoice.status);
  const amountPaidCents = typeof invoice.amount_paid === "number" && Number.isFinite(invoice.amount_paid) ? invoice.amount_paid : 0;
  const intents = intentsOf(invoice);
  const pick = (wanted: string) => intents.find((row) => str(row.status) === wanted) ?? null;
  const reading = (state: InvoicePaymentState, intent: Record<string, unknown> | null): PaymentReading => ({
    state,
    paymentIntentId: str(intent?.id),
    clientSecret: state === "requires_action" ? str(intent?.client_secret) : null,
    amountPaidCents,
  });
  if (status === "paid") return reading("paid", pick("succeeded"));
  if (status === "void") return reading("void", null);
  if (status !== "open" && status !== "uncollectible") return reading("other", null);
  // An open invoice whose payment succeeded a moment ago is settling: Stripe marks the invoice paid next. It is
  // still not called paid here; it is processing until the invoice itself says paid.
  const settling = pick("processing") ?? pick("succeeded");
  if (settling) return reading("processing", settling);
  const action = pick("requires_action");
  if (action) return reading("requires_action", action);
  return reading(status === "uncollectible" ? "uncollectible" : "open", null);
}

/** Whether a reading means money may be moving: nobody is offered another way to pay while it is. */
export const paymentUnderWay = (state: InvoicePaymentState) => state === "processing" || state === "paid";
