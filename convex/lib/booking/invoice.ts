/**
 * A booking's one invoice (docs/finance/00-plan.md): the engine's lines, the company's tax rate, the deposit its policy asks
 * for, and the customer's own credit when they used some. Made when the customer starts to pay, or as the booking is
 * confirmed when nothing is due today and there is something to bill on it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { userError } from "../errors";
import { recordEvent } from "../events";
import { amountRequested } from "../finance/invoiceState";
import { emptyTotals, recompute } from "../finance/ledger";
import { cleanLines } from "../finance/money";
import { newPublicId } from "../finance/payLinks";
import type { InvoiceLine } from "../finance/schema";
import { invoiceNumber, settingsOf, settingsRow } from "../finance/settings";
import { closeUnpaidCheckout } from "./checkout";
import type { SessionQuote } from "./schema";
import { quotedRow, type Loaded } from "./session";

/**
 * The engine's lines as invoice lines. A line that takes money off is a discount line, as Finance requires. Two visits are
 * billed on one invoice, each line saying which visit it is for and taxed as that visit's service is.
 */
export function invoiceLines(quote: NonNullable<Doc<"bookingSessions">["quote"]>, first: { name: string; taxable: boolean }, second?: { name: string; taxable: boolean }): InvoiceLine[] {
  const lines: InvoiceLine[] = [];
  let i = 0;
  for (const line of quote.lines) {
    if (line.kind === "billed_later" || line.amountCents === 0) continue;
    i += 1;
    const other = line.visit === 2 && second ? second : null;
    const { name: serviceName, taxable } = other ?? first;
    const which = second ? `${other ? "Second" : "First"} visit: ` : "";
    const discount = line.amountCents < 0;
    // More than one of an extra says how many on the invoice too ("2 × $25.00 per oven"), as the customer's review does.
    const many = line.kind === "add_on" && line.detail && !line.detail.startsWith("1 × ") ? ` (${line.detail})` : "";
    const label = which + (line.key.startsWith("space:") ? `${serviceName}: ${line.label} (${line.detail})` : line.kind === "base" ? `${serviceName}${line.detail ? ` — ${line.detail}` : ""}` : `${line.label}${many}`);
    lines.push({ id: other ? `bk2-${i}` : `bk${i}`, kind: discount ? "discount" : line.kind === "add_on" ? "item" : "service", description: label.slice(0, 190), quantity: 1, unitCents: line.amountCents, amountCents: line.amountCents, taxable, ...(line.kind === "base" ? { serviceId: other ? quote.pair!.second.serviceKey : quote.serviceKey } : {}) });
  }
  return cleanLines(lines);
}

/** The invoice for exactly this quote: reused while it still says the same, otherwise a new one, the old one voided with a reason. */
export async function bookingInvoice(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote, made: { customerId: Id<"customers">; propertyId: Id<"properties"> | null }): Promise<Doc<"invoices">> {
  const company = L.company;
  const now = Date.now();
  const total = quote.grandTotalCents!;
  const credit = quote.creditCents ?? 0;
  const deposit = quote.dueNowCents > 0 && quote.dueNowCents < total - credit ? quote.dueNowCents : undefined;
  const before = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  if (before && before.status === "open" && before.propertyId === (made.propertyId ?? undefined) && before.totals.totalCents === total && before.depositCents === deposit && before.totals.creditedCents === credit) return before;
  if (before) await closeUnpaidCheckout(ctx, session, "The booking's price changed before payment.");
  const row = await settingsRow(ctx, company._id);
  const fin = settingsOf(row);
  const billed = async (part: Pick<SessionQuote, "serviceKey" | "versionId" | "serviceId">) => ({ name: (await quotedRow(ctx, L, part))!.spec.name, taxable: fin.taxableServiceIds.includes(part.serviceKey) && (fin.taxRateBps ?? 0) > 0 });
  const lines = invoiceLines(quote, await billed(quote), quote.pair ? await billed(quote.pair.second) : undefined);
  const taxable = lines.some((line) => line.taxable);
  const number = invoiceNumber(fin);
  if (row) await ctx.db.patch(row._id, { nextInvoiceNumber: fin.nextInvoiceNumber + 1 });
  else await ctx.db.insert("financeSettings", { companyId: company._id, taxableServiceIds: [], paymentTermsDays: fin.paymentTermsDays, allowPartialPayments: fin.allowPartialPayments, nextInvoiceNumber: fin.nextInvoiceNumber + 1, invoicePrefix: fin.invoicePrefix, revision: 0, updatedAt: now });
  const times = [session.schedule, ...(quote.pair && session.followUp ? [session.followUp] : [])].filter((time) => time !== undefined);
  const days = times.map((time) => new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(time.startsAt))).join(" and ");
  const invoiceId = await ctx.db.insert("invoices", {
    companyId: company._id,
    customerId: made.customerId,
    ...(made.propertyId ? { propertyId: made.propertyId } : {}),
    number,
    status: "open",
    lines,
    taxRateBps: taxable ? (fin.taxRateBps ?? 0) : 0,
    ...(taxable ? { taxLabel: fin.taxLabel } : {}),
    totals: emptyTotals(),
    ...(deposit !== undefined ? { depositCents: deposit } : {}),
    // The rest of one purchase falls due once, with its last visit.
    dueAt: times.at(-1)?.startsAt ?? now,
    memo: `Online booking${days ? ` for ${days}` : ""}.${quote.policy?.balanceTerms && deposit !== undefined ? ` ${quote.policy.balanceTerms}` : ""}`.slice(0, 500),
    revision: 1,
    publicId: newPublicId(),
    issuedAt: now,
    bookingSessionId: session._id,
    createdAt: now,
    updatedAt: now,
  });
  if (credit > 0) await ctx.db.insert("invoiceCredits", { companyId: company._id, invoiceId, customerId: made.customerId, amountCents: credit, reason: "Your credit", customerCredit: true, at: now });
  const invoice = await recompute(ctx, invoiceId);
  // Never charge a different amount than the customer accepted.
  if (invoice.totals.totalCents !== total || (quote.dueNowCents > 0 && amountRequested(invoice) !== quote.dueNowCents)) {
    await ctx.db.patch(invoiceId, { status: "void", voided: { at: now, reason: "The invoice didn't match the booking's accepted price." }, updatedAt: now });
    throw userError("The price couldn't be confirmed. Nothing was charged. Please reload and try again.");
  }
  await recordEvent(ctx, { companyId: company._id, type: "invoice.issued", actor: { kind: "system" }, subject: { table: "invoices", id: invoiceId }, data: { amountCents: invoice.totals.totalCents, number, depositCents: deposit ?? null, source: "booking", ...(credit ? { creditCents: credit } : {}) } });
  await ctx.db.patch(session._id, { invoiceId });
  return invoice;
}
