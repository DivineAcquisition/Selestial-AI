/**
 * A plan payment that is processing (a bank debit Stripe is still settling) while the account is locked or about
 * to lock. The Owner decided on December 12, 2026: the account opens provisionally while it processes, and locks
 * again if the bank fails it. Nothing here calls a payment paid: the invoice stays unpaid on its billingDunning
 * row until Stripe's paid event (or Stripe's own record, billingLock.recheck) resolves it.
 *
 *  markPaymentProcessing   a payment for an unpaid invoice is processing: provisional unlock, countdowns wait
 *  paymentProcessingFailed the bank failed it: the lock comes back (with a short grace before the stop)
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent } from "../events";
import { notifyMembers } from "../notify/route";
import { holdsLock } from "./lock";

const RETURNED = "Your bank didn’t complete this payment, so nothing was taken for it. Pay the invoice again, or use a different payment method.";

/** Other unpaid invoices of this company that hold the lock now. */
async function otherHolders(ctx: MutationCtx, companyId: Id<"companies">, except: Id<"billingDunning">) {
  const rows = await ctx.db
    .query("billingDunning")
    .withIndex("by_company_resolved", (q) => q.eq("companyId", companyId).eq("resolvedAt", undefined))
    .take(20);
  return rows.filter((row) => row._id !== except && holdsLock(row));
}

/**
 * A payment for this company's unpaid plan invoice is processing. Returns whether an unpaid invoice was found.
 * Repeated calls change nothing after the first.
 */
export async function markPaymentProcessing(ctx: MutationCtx, args: { companyId: Id<"companies">; invoiceId: string; intentId?: string | null; now: number }): Promise<boolean> {
  const row = await ctx.db
    .query("billingDunning")
    .withIndex("by_invoice", (q) => q.eq("invoiceId", args.invoiceId))
    .first();
  if (!row || row.companyId !== args.companyId || row.resolvedAt !== undefined) return false;
  if (row.processingSince !== undefined) {
    await ctx.db.patch(row._id, { processingCheckedAt: args.now });
    return true;
  }
  await ctx.db.patch(row._id, { processingSince: args.now, processingCheckedAt: args.now, ...(args.intentId ? { processingIntentId: args.intentId.slice(0, 80) } : {}), updatedAt: args.now });
  await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_payment_processing", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
  const company = await ctx.db.get(row.companyId);
  if (company?.billingLockedAt !== undefined && (await otherHolders(ctx, row.companyId, row._id)).length === 0) {
    await ctx.db.patch(company._id, { billingLockedAt: undefined });
    await recordEvent(ctx, { companyId: company._id, type: "billing.account_unlocked_provisionally", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
  }
  return true;
}

/**
 * The processing payment failed (Stripe's failure event, or Stripe's record read again shows nothing under way).
 * The row stops counting as processing; a row that was locked locks the company again and the Owner is told
 * once. Pay requests that showed it as processing now say it didn't go through, so paying again is offered.
 */
export async function paymentProcessingFailed(ctx: MutationCtx, row: Doc<"billingDunning">, now: number): Promise<void> {
  if (row.processingSince === undefined || row.resolvedAt !== undefined) return;
  await ctx.db.patch(row._id, { processingSince: undefined, processingIntentId: undefined, processingCheckedAt: undefined, processingFailedAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_payment_returned", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
  const requests = await ctx.db
    .query("billingRequests")
    .withIndex("by_company_created", (q) => q.eq("companyId", row.companyId))
    .order("desc")
    .take(50);
  for (const request of requests) {
    if (request.kind === "pay_invoice" && request.target === row.invoiceId && (request.status === "processing" || request.status === "unconfirmed")) {
      await ctx.db.patch(request._id, { status: "failed", problem: RETURNED, updatedAt: now });
    }
  }
  if (row.lockedAt === undefined) return;
  const company = await ctx.db.get(row.companyId);
  if (!company) return;
  if (company.billingLockedAt === undefined) {
    await ctx.db.patch(company._id, { billingLockedAt: now });
    await recordEvent(ctx, { companyId: company._id, type: "billing.account_relocked", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
  }
  await notifyMembers(ctx, { companyId: company._id, event: "plan_access", ref: row._id, key: `payment_returned:${now}`, facts: { kind: "payment_returned" } });
}
