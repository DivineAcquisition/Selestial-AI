/**
 * What an invoice is, in words a person reads, worked out from the stored invoice and the clock. The
 * stored status is only draft, open, paid or void; everything else here is derived so it can never
 * disagree with the money.
 *
 *  draft            not issued; the customer has seen nothing
 *  deposit_requested  issued with a deposit, and less than the deposit has been paid
 *  deposit_paid     the deposit is in, the rest has not been asked for yet
 *  requested        issued and nothing has been paid
 *  partially_paid   some paid, some still owed
 *  processing       a payment is on its way and has not cleared; never counted as paid
 *  overdue          what was asked for is past its due date
 *  paid             nothing is owed
 *  overpaid         the customer paid more than they owe; the difference can be refunded
 *  void             cancelled, with the reason kept
 */
import type { Doc } from "../../_generated/dataModel";

export type InvoiceState =
  | "draft"
  | "deposit_requested"
  | "deposit_paid"
  | "requested"
  | "partially_paid"
  | "processing"
  | "overdue"
  | "paid"
  | "overpaid"
  | "void";

export const STATE_WORDS: Record<InvoiceState, string> = {
  draft: "Draft",
  deposit_requested: "Deposit requested",
  deposit_paid: "Deposit paid",
  requested: "Requested",
  partially_paid: "Partially paid",
  processing: "Processing",
  overdue: "Overdue",
  paid: "Paid",
  overpaid: "Overpaid",
  void: "Void",
};

/** Stripe's dispute outcomes: nothing after one of these changes the result. */
export const FINAL_DISPUTES: ReadonlySet<string> = new Set(["won", "lost", "warning_closed", "prevented"]);

/**
 * Where a payment's dispute stands: still to be answered, over with the money kept, or lost and the money taken back. Stripe
 * calls a dispute "prevented" both when the bank blocked it and when it was settled by refunding the customer
 * (docs.stripe.com/disputes/get-started/prevention), so where that money is, only Stripe's Dashboard says.
 */
export function disputeState(payment: Pick<Doc<"payments">, "dispute">): "none" | "open" | "kept" | "lost" | "prevented" {
  const status = payment.dispute?.status;
  return status === undefined ? "none" : status === "lost" || status === "prevented" ? status : FINAL_DISPUTES.has(status) ? "kept" : "open";
}

/**
 * What is left of a received payment once a lost dispute is taken off: the bank gave that money back to the customer. Every
 * sum of money received counts this, never `amountCents`. A dispute can cover less than the payment, or a tip on top of it,
 * and money already refunded is taken off as a refund, not twice.
 */
export function keptCents(payment: Pick<Doc<"payments">, "amountCents" | "refundedCents" | "dispute">): number {
  if (disputeState(payment) !== "lost") return payment.amountCents;
  return payment.amountCents - Math.max(0, Math.min(payment.dispute!.amountCents, payment.amountCents - payment.refundedCents));
}

/** Why a dispute stops a refund, in words. Null when it doesn't: there was none, or it closed and the company kept the money. */
export function disputeStopsRefund(payment: Pick<Doc<"payments">, "dispute">): string | null {
  const state = disputeState(payment);
  if (state === "open") return "This payment is disputed. Handle it in your Stripe Dashboard instead.";
  if (state === "prevented") return "Stripe stopped a dispute on this payment, and may have refunded the customer to do it. Check it in your Stripe Dashboard, and refund it there if it is still owed.";
  return state === "lost" ? "The customer's bank already took this payment back in a dispute, so there is nothing to refund." : null;
}

type InvoiceLike = Pick<Doc<"invoices">, "status" | "totals" | "depositCents" | "balanceRequestedAt" | "dueAt" | "protection">;

/** The deposit still to come in, while the invoice is asking for the deposit only. Zero otherwise. */
export function depositOutstanding(invoice: InvoiceLike): number {
  if (!invoice.depositCents || invoice.balanceRequestedAt !== undefined) return 0;
  const net = invoice.totals.paidCents - invoice.totals.refundedCents;
  return Math.max(0, Math.min(invoice.depositCents, invoice.totals.totalCents - invoice.totals.creditedCents) - net);
}

/** Whether the invoice is still asking for its deposit only. */
export function inDepositStage(invoice: InvoiceLike): boolean {
  return invoice.depositCents !== undefined && invoice.depositCents > 0 && invoice.balanceRequestedAt === undefined;
}

/** What the pay page asks for right now: the deposit while in the deposit stage, then the balance. */
export function amountRequested(invoice: InvoiceLike): number {
  if (invoice.status !== "open") return 0;
  // A hold on the customer's card owns the rest: nobody is asked to pay it a second way (holds.ts).
  if (invoice.protection) return 0;
  const owed = Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents);
  return inDepositStage(invoice) ? Math.min(owed, Math.max(0, depositOutstanding(invoice) - invoice.totals.processingCents)) : owed;
}

export function invoiceState(invoice: InvoiceLike, now: number): InvoiceState {
  if (invoice.status === "draft") return "draft";
  if (invoice.status === "void") return "void";
  const { balanceCents, processingCents, paidCents, refundedCents } = invoice.totals;
  if (balanceCents < 0) return "overpaid";
  if (invoice.status === "paid" || balanceCents === 0) return "paid";
  // Everything still owed is already on its way: nothing is late, it just has not cleared.
  if (processingCents > 0 && balanceCents - processingCents <= 0) return "processing";
  // What a hold will collect was never asked of the customer, so it can't be late.
  const late = !invoice.protection && invoice.dueAt !== undefined && invoice.dueAt < now;
  if (inDepositStage(invoice)) {
    const deposit = depositOutstanding(invoice);
    if (deposit <= 0) return "deposit_paid";
    if (processingCents > 0 && deposit - processingCents <= 0) return "processing";
    return late ? "overdue" : "deposit_requested";
  }
  if (late) return "overdue";
  if (processingCents > 0) return "processing";
  return paidCents - refundedCents > 0 ? "partially_paid" : "requested";
}

/** Tone for the badge: the same word always gets the same color, and the word is always shown. */
export const STATE_TONE: Record<InvoiceState, "neutral" | "info" | "warning" | "danger" | "success" | "muted"> = {
  draft: "muted",
  deposit_requested: "info",
  deposit_paid: "info",
  requested: "info",
  partially_paid: "warning",
  processing: "neutral",
  overdue: "danger",
  paid: "success",
  overpaid: "warning",
  void: "muted",
};
