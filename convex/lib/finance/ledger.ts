/**
 * The one place an invoice's totals are written. Every change to a payment, refund or credit calls
 * `recompute`, which adds the invoice up again from its rows, so the totals can never drift from the
 * records they summarize.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { totalsFor } from "./money";
import type { InvoiceTotals } from "./schema";

/** Refunds that took money back out: done by Stripe, or recorded by the Owner. */
export const REFUND_COUNTS: readonly Doc<"refunds">["status"][] = ["succeeded", "recorded"];
/** Refunds that may still take money back out. Shown, never counted. */
export const REFUND_IN_FLIGHT: readonly Doc<"refunds">["status"][] = ["sending", "pending", "checking"];

export async function invoiceRows(ctx: QueryCtx | MutationCtx, invoice: Pick<Doc<"invoices">, "_id" | "companyId">) {
  const [payments, refunds, credits] = await Promise.all([
    ctx.db
      .query("payments")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
      .take(200),
    ctx.db
      .query("refunds")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
      .take(200),
    ctx.db
      .query("invoiceCredits")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
      .take(200),
  ]);
  return { payments, refunds, credits };
}

/**
 * The invoice that bills a visit, if one is live (not void): the visit's own invoice, or a monthly plan
 * invoice that lists it among the visits it covers. A visit with one is never invoiced again.
 */
export async function liveInvoiceForJob(ctx: QueryCtx | MutationCtx, job: Pick<Doc<"jobs">, "_id" | "_creationTime" | "companyId" | "customerId" | "purchase">): Promise<Doc<"invoices"> | null> {
  const own = await ctx.db
    .query("invoices")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(10);
  const live = own.find((invoice) => invoice.status !== "void");
  if (live) return live;
  return (await invoicesCovering(ctx, job)).find((invoice) => invoice.status !== "void") ?? null;
}

/**
 * Whether a contract's fixed monthly fee already pays for this visit. Its price is then only what the crew's pay is worked
 * out from, and it is never invoiced, before or after the month's invoice exists.
 */
export async function paidByFee(ctx: QueryCtx | MutationCtx, job: Pick<Doc<"jobs">, "_id" | "companyId" | "planId" | "planDate">): Promise<boolean> {
  // A visit of a service plan charged by the month, on a day of its series. Extra work on another day is billed as any visit.
  if (job.planId && job.planDate && (await ctx.db.get(job.planId))?.billing?.kind === "monthly") return true;
  const visit = await ctx.db
    .query("planVisits")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();
  return visit ? (await ctx.db.get(visit.planId))?.billing === "fixed_monthly" : false;
}

/** Invoices that list this visit among others, void ones included: a month's, made after the visit, or the one it was bought on. */
export async function invoicesCovering(ctx: QueryCtx | MutationCtx, job: Pick<Doc<"jobs">, "_id" | "_creationTime" | "companyId" | "customerId" | "purchase">): Promise<Doc<"invoices">[]> {
  // One of two visits sold together: its invoice was made at checkout, before the visit was, so it is named on the visit.
  const bought = job.purchase?.invoiceId ? await ctx.db.get(job.purchase.invoiceId) : null;
  const since = await ctx.db
    .query("invoices")
    .withIndex("by_company_customer", (q) => q.eq("companyId", job.companyId).eq("customerId", job.customerId).gte("createdAt", Math.floor(job._creationTime)))
    .take(300);
  const covering = since.filter((invoice) => invoice.coveredJobIds?.includes(job._id));
  return bought && bought.coveredJobIds?.includes(job._id) && !covering.some((invoice) => invoice._id === bought._id) ? [bought, ...covering] : covering;
}

export function sums(rows: { payments: Doc<"payments">[]; refunds: Doc<"refunds">[]; credits: Doc<"invoiceCredits">[] }) {
  const paidCents = rows.payments.filter((p) => p.status === "succeeded").reduce((sum, p) => sum + p.amountCents, 0);
  // A card payment in flight. A started payment the customer has not finished is not money on its way.
  const processingCents = rows.payments.filter((p) => p.status === "processing").reduce((sum, p) => sum + p.amountCents, 0);
  const refundedCents = rows.refunds.filter((r) => REFUND_COUNTS.includes(r.status)).reduce((sum, r) => sum + r.amountCents, 0);
  const creditedCents = rows.credits.filter((c) => !c.reversed).reduce((sum, c) => sum + c.amountCents, 0);
  return { paidCents, processingCents, refundedCents, creditedCents };
}

/** Adds the invoice up again from its rows and moves it between open and paid. Drafts and voids keep their status. */
export async function recompute(ctx: MutationCtx, invoiceId: Id<"invoices">): Promise<Doc<"invoices">> {
  const invoice = (await ctx.db.get(invoiceId))!;
  const totals: InvoiceTotals = totalsFor({ lines: invoice.lines, taxRateBps: invoice.taxRateBps, ...sums(await invoiceRows(ctx, invoice)) });
  const now = Date.now();
  let status = invoice.status;
  let paidAt = invoice.paidAt;
  if (invoice.status === "open" && totals.balanceCents <= 0) {
    status = "paid";
    paidAt = now;
  } else if (invoice.status === "paid" && totals.balanceCents > 0) {
    // A refund or a reversed credit means money is owed again.
    status = "open";
    paidAt = undefined;
  }
  await ctx.db.patch(invoiceId, { totals, status, paidAt, updatedAt: now });
  // A booking waiting on this invoice looks again (convex/bookings.ts). Money alone never confirms a time.
  if (totals.paidCents !== invoice.totals.paidCents || status !== invoice.status) {
    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoiceId))
      .first();
    if (booking && booking.status !== "confirmed" && booking.status !== "cancelled") await ctx.scheduler.runAfter(0, internal.bookings.invoiceChanged, { invoiceId });
  }
  // What is owed changed under a hold on the customer's card: it is looked at again (holds.ts).
  if (invoice.protection && (totals.balanceCents !== invoice.totals.balanceCents || status !== invoice.status)) await ctx.scheduler.runAfter(0, internal.paymentHolds.lookAt, { holdId: invoice.protection.holdId });
  // Everything a customer paid for an online booking went back before there was a visit: the booking is over.
  if (invoice.bookingSessionId && !invoice.jobId && totals.refundedCents > invoice.totals.refundedCents && totals.paidCents - totals.refundedCents <= 0)
    await ctx.scheduler.runAfter(0, internal.bookingOps.refunded, { sessionId: invoice.bookingSessionId });
  return (await ctx.db.get(invoiceId))!;
}

export function emptyTotals(): InvoiceTotals {
  return { subtotalCents: 0, discountCents: 0, taxCents: 0, totalCents: 0, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 };
}
