/**
 * Whether one recurring invoice's money agrees with itself (docs/recurring/05-money.md). It does its own arithmetic from the rows
 * and doesn't call the code that wrote the totals, so a mistake there shows here. One invoice at a time, and never added to
 * another: two wrong invoices that cancel out are two differences, not none.
 */
import type { Doc } from "../../_generated/dataModel";

export type Rows = { payments: Doc<"payments">[]; refunds: Doc<"refunds">[]; credits: Doc<"invoiceCredits">[] };
export type Difference = { kind: Doc<"moneyDifferences">["kind"]; about: string; expectedCents: number; foundCents: number; evidence: string };
export type Around = {
  now: number;
  /** Other invoices, not void, for the same visit, month of the plan, or contract month. */
  sameWork: { id: string; number: string | null }[];
  /** An included visit already pays for this invoice's visit. */
  byBenefit: boolean;
};

const DAY = 86_400_000;
const back = (refund: Doc<"refunds">) => refund.status === "succeeded" || refund.status === "recorded";

export function checkInvoice(invoice: Doc<"invoices">, rows: Rows, around: Around): Difference[] {
  const out: Difference[] = [];
  // ── The totals, from the lines and the rows up ──
  let services = 0;
  let discounts = 0;
  let taxable = 0;
  for (const line of invoice.lines) {
    if (line.kind === "discount") discounts += -line.amountCents;
    else services += line.amountCents;
    if (line.taxable && line.kind !== "discount") taxable += line.amountCents;
  }
  // A discount comes off what is taxed in the same share as off everything.
  const base = services > 0 ? Math.round((taxable * (services - discounts)) / services) : 0;
  const tax = Math.round((base * invoice.taxRateBps) / 10_000);
  const total = services - discounts + tax;
  let paid = 0;
  for (const payment of rows.payments) {
    if (payment.status !== "succeeded") continue;
    const lost = payment.dispute?.status === "lost" ? Math.max(0, Math.min(payment.dispute.amountCents, payment.amountCents - payment.refundedCents)) : 0;
    paid += payment.amountCents - lost;
  }
  const refunded = rows.refunds.filter(back).reduce((sum, row) => sum + row.amountCents, 0);
  const credited = rows.credits.filter((row) => !row.reversed).reduce((sum, row) => sum + row.amountCents, 0);
  const balance = total - credited - paid + refunded;
  if (invoice.status !== "void" && invoice.totals.balanceCents !== balance) out.push({ kind: "totals", about: "balance", expectedCents: balance, foundCents: invoice.totals.balanceCents, evidence: `Lines and tax ${total}, credits ${credited}, paid ${paid}, refunded ${refunded}.` });
  else if (invoice.status === "paid" && balance > 0) out.push({ kind: "totals", about: "paid", expectedCents: balance, foundCents: 0, evidence: "It says it is paid, and something is still owed." });

  // ── The same work, twice ──
  if (invoice.status !== "void" && around.sameWork.length) out.push({ kind: "billed_twice", about: [invoice._id as string, ...around.sameWork.map((row) => row.id)].sort().join("+"), expectedCents: 0, foundCents: total, evidence: `Also billed on ${around.sameWork.map((row) => row.number ?? "a draft").join(", ")}.` });
  if (invoice.status !== "void" && around.byBenefit) out.push({ kind: "benefit_and_invoice", about: "benefit", expectedCents: 0, foundCents: total, evidence: "An included visit already pays for this." });
  const charges = rows.payments.filter((row) => row.automatic && row.status === "succeeded");
  if (charges.length > 1) out.push({ kind: "collected_twice", about: "automatic", expectedCents: charges[0]!.amountCents, foundCents: charges.reduce((sum, row) => sum + row.amountCents, 0), evidence: `${charges.length} charges to the saved card went through.` });
  else if (invoice.status !== "void" && paid - refunded > total - credited) out.push({ kind: "collected_twice", about: "over", expectedCents: total - credited, foundCents: paid - refunded, evidence: "More was paid than is owed." });
  for (const payment of rows.payments) {
    const given = rows.refunds.filter((row) => row.paymentId === payment._id && back(row)).reduce((sum, row) => sum + row.amountCents, 0);
    if (given > payment.amountCents + (payment.tipCents ?? 0)) out.push({ kind: "over_refunded", about: payment._id, expectedCents: payment.amountCents, foundCents: given, evidence: "More was given back than was paid." });
    // A bank debit takes days. A card that hasn't settled in one was asked about, and nobody has the answer.
    if (["processing", "checking"].includes(payment.status) && around.now - payment.createdAt > (payment.method === "bank_debit" ? 10 * DAY : DAY)) out.push({ kind: "unsettled", about: payment._id, expectedCents: 0, foundCents: payment.amountCents, evidence: "The bank's answer isn't known." });
  }
  return out;
}
