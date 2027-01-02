/**
 * Several visits bought at once, on one invoice: what each visit's share of the money is, and what a person has to do when
 * one of them is cancelled. The invoice stays the only bill; a visit's price is only its part of it, so revenue and
 * balances are never counted twice (docs/booking/00-architecture.md, section 12).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { dollars, taxOn } from "../finance/money";
import { liveTaskByKey, openTask } from "../taskState";

/** Which of two visits an invoice line bills, from its id. Every line of one visit is the first's. */
export const lineVisit = (lineId: string): 1 | 2 => (lineId.startsWith("bk2-") ? 2 : 1);

export type Share = { jobId: Id<"jobs">; subtotalCents: number; taxCents: number; totalCents: number };

/**
 * What each covered visit costs on this invoice, tax included. The shares add up to the invoice's total to the cent: tax is
 * rounded once on the invoice, and the last visit carries what the rounding leaves.
 */
export function sharesOf(invoice: Pick<Doc<"invoices">, "lines" | "taxRateBps" | "totals" | "coveredJobIds" | "coveredLines">): Share[] {
  const jobs = invoice.coveredJobIds ?? [];
  let taxLeft = invoice.totals.taxCents;
  return jobs.map((jobId, i) => {
    const lines = invoice.lines.filter((line) => invoice.coveredLines?.some((row) => row.lineId === line.id && row.jobId === jobId));
    const subtotalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
    const taxCents = i === jobs.length - 1 ? taxLeft : Math.min(taxLeft, taxOn(lines, invoice.taxRateBps));
    taxLeft -= taxCents;
    return { jobId, subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
  });
}

/**
 * What cancelling one visit means for the purchase's money: its share to credit, what the customer has then paid too much
 * of, and what is left to collect. Worked out from the invoice as it stands, and never applied by itself.
 */
export function afterCancelling(invoice: Parameters<typeof sharesOf>[0], jobId: Id<"jobs">): { creditCents: number; refundCents: number; leftCents: number } | null {
  const share = sharesOf(invoice).find((row) => row.jobId === jobId);
  if (!share) return null;
  // Already credited by hand: never suggested twice, and never more than is still charged.
  const charged = invoice.totals.totalCents - invoice.totals.creditedCents;
  const others = invoice.totals.totalCents - share.totalCents;
  const creditCents = Math.max(0, Math.min(share.totalCents, charged - others));
  const net = invoice.totals.paidCents - invoice.totals.refundedCents;
  const owed = charged - creditCents;
  return { creditCents, refundCents: Math.max(0, net - owed), leftCents: Math.max(0, owed - net) };
}

/**
 * A cancelled visit with an invoice of its own: one task says what the customer has paid and what the invoice still asks for.
 * Nothing is voided, credited or refunded by itself, because some companies keep a deposit or charge for a late cancellation.
 */
async function ownInvoiceLeft(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  const invoice = (await ctx.db
    .query("invoices")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(20)).find((row) => row.status !== "void" && row.status !== "draft");
  if (!invoice) return;
  const held = invoice.totals.paidCents - invoice.totals.refundedCents + invoice.totals.processingCents;
  const left = Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents);
  if (held <= 0 && left <= 0) return;
  const key = `visit-money:${job._id}`;
  if (await liveTaskByKey(ctx, job.companyId, key)) return;
  const name = (await ctx.db.get(job.customerId))?.name ?? "a customer";
  const number = invoice.number ?? "";
  await openTask(ctx, {
    companyId: job.companyId,
    agent: "sales",
    title: `${name}'s visit was cancelled and ${held > 0 ? "is paid for" : "its invoice is still open"}`.slice(0, 200),
    nextAction: held > 0
      ? `They have paid ${dollars(held)} on invoice ${number}${left > 0 ? `, and it still shows ${dollars(left)} left` : ""}. Check your cancellation terms, then refund what you owe them${left > 0 ? " and credit what they no longer owe" : ""}.`
      : `Invoice ${number} still asks for ${dollars(left)}. Void it, or leave it if your terms charge for this cancellation.`,
    dueAt: Date.now() + 24 * 60 * 60_000,
    completionCondition: "The invoice shows only what the customer still owes, and anything you don't keep was refunded.",
    about: { table: "jobs", id: job._id },
    key,
    actor: { kind: "system" },
  });
}

/**
 * One of several visits bought together was cancelled. Nothing is credited or refunded by itself: one task says exactly
 * what the visit's share is. The other visit keeps its own price, its time and its crew.
 */
export async function purchaseVisitCancelled(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  const purchase = job.purchase;
  if (!purchase) return ownInvoiceLeft(ctx, job);
  const invoice = purchase.invoiceId ? await ctx.db.get(purchase.invoiceId) : null;
  const money = invoice && invoice.status !== "void" ? afterCancelling(invoice, job._id) : null;
  if (!money || (money.creditCents === 0 && money.refundCents === 0)) return;
  const key = `purchase-cancelled:${job._id}`;
  if (await liveTaskByKey(ctx, job.companyId, key)) return;
  const steps = [
    money.creditCents > 0 ? `Credit ${dollars(money.creditCents)} on invoice ${invoice!.number ?? ""}, this visit's share of ${dollars(invoice!.totals.totalCents)}.` : null,
    money.refundCents > 0 ? `Then refund ${dollars(money.refundCents)}, which the customer has paid beyond what is left.` : money.leftCents > 0 ? `${dollars(money.leftCents)} is then left to collect for the rest of the purchase.` : "Nothing is then left to collect.",
  ];
  await openTask(ctx, {
    companyId: job.companyId,
    agent: "sales",
    title: `Visit ${purchase.visit} of ${purchase.of} was cancelled: ${purchase.name}`.slice(0, 200),
    nextAction: [...steps, "Check your cancellation terms first."].filter(Boolean).join(" ").slice(0, 500),
    dueAt: Date.now() + 24 * 60 * 60_000,
    completionCondition: "The invoice shows only what the customer still owes, and anything paid beyond it was refunded.",
    about: { table: "jobs", id: job._id },
    key,
    actor: { kind: "system" },
  });
}
