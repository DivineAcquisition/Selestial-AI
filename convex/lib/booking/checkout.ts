/**
 * Letting go of a checkout nobody should finish any more: the ZIP code left the service area, the customer
 * changed their booking, or they walked away. The provider is asked to cancel what was started, and the
 * unpaid invoice is voided with its reason, so Revenue never chases a customer for a booking they didn't make.
 *
 * Money is never touched here. An invoice with anything paid or on its way is left exactly as it is, and a
 * payment that completes after it was canceled is still recorded and handed to a person (bookingOps.finalize).
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { cancelStartedPayments } from "../../finance";

type Session = Pick<Doc<"bookingSessions">, "invoiceId" | "paymentState">;

/** Money arrived for this booking, or is on its way. Nothing about the booking may be dropped or re-priced. */
export function moneyMoving(session: Pick<Doc<"bookingSessions">, "paymentState">): boolean {
  return session.paymentState === "succeeded" || session.paymentState === "processing";
}

/** What the company has recorded toward a booking that isn't paid for yet. The rest is settled with them, not on the page. */
export async function partlyPaid(ctx: QueryCtx | MutationCtx, session: Session): Promise<boolean> {
  const invoice = session.invoiceId && !moneyMoving(session) ? await ctx.db.get(session.invoiceId) : null;
  return Boolean(invoice && invoice.status !== "void" && invoice.totals.paidCents - invoice.totals.refundedCents > 0);
}

export async function closeUnpaidCheckout(ctx: MutationCtx, session: Session, reason: string): Promise<void> {
  const invoice = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  if (!invoice || invoice.status !== "open" || invoice.jobId || invoice.totals.paidCents > 0 || invoice.totals.processingCents > 0) return;
  await cancelStartedPayments(ctx, invoice._id);
  const now = Date.now();
  await ctx.db.patch(invoice._id, { status: "void", voided: { at: now, reason }, updatedAt: now });
}
