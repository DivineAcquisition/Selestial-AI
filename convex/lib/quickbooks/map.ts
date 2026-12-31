/**
 * Selestial's money records as QuickBooks writes them. Pure: records in, request bodies out, so every rule here is tested
 * without a provider.
 *
 *   Invoice   One line for each of its lines, on one product that posts to the income account the Owner chose. Sales tax is a
 *             line of its own, on a product that posts to the account chosen for tax: QuickBooks is told each line is not
 *             taxable, so it never works out a second tax and its total is the customer's total. A credit is a line below zero.
 *   Payment   Against its invoice, into the account the Owner chose for money received.
 *   Refund    A refund receipt, when the customer also owes less. When they still owe it, QuickBooks has no record that says so,
 *             and the bookkeeper is told instead.
 *
 * Not written: tips (the cleaners'), card fees, expenses, pay.
 */
import type { Doc } from "../../_generated/dataModel";
import { stableHash } from "../chat/fields";

export const ITEM = "Cleaning services (Selestial)";
export const TAX_ITEM = "Sales tax collected (Selestial)";
/** Written on each record, so one whose answer was lost can be known again. */
export const marker = (kind: string, id: string) => `Selestial ${kind} ${id}`;

const dollars = (cents: number) => Number((cents / 100).toFixed(2));
const words = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const centsOf = (amount: unknown) => (typeof amount === "number" ? Math.round(amount * 100) : null);

export type Refs = { customer: string; item: string; taxItem?: string };
type Line = Record<string, unknown>;

const sale = (cents: number, item: string, description: string, each?: { quantity: number; unitCents: number }): Line => ({
  DetailType: "SalesItemLineDetail",
  Amount: dollars(cents),
  Description: description.slice(0, 4000),
  SalesItemLineDetail: { ItemRef: { value: item }, TaxCodeRef: { value: "NON" }, ...(each ? { Qty: each.quantity, UnitPrice: dollars(each.unitCents) } : {}) },
});

/** Credits that made the invoice smaller by themselves. One that came with a refund is that refund's (refundBody). */
export const ownCredits = (credits: readonly Doc<"invoiceCredits">[]) => credits.filter((credit) => !credit.reversed && credit.refundId === undefined);

/** What QuickBooks should say the invoice comes to. */
export const invoiceCents = (invoice: Pick<Doc<"invoices">, "totals">, credits: readonly Doc<"invoiceCredits">[]) => invoice.totals.totalCents - ownCredits(credits).reduce((sum, credit) => sum + credit.amountCents, 0);

export type InvoiceFacts = { invoice: Doc<"invoices">; credits: readonly Doc<"invoiceCredits">[]; issuedOn: string; dueOn: string | null; refs: Refs };

export function invoiceBody({ invoice, credits, issuedOn, dueOn, refs }: InvoiceFacts): { ok: true; body: Record<string, unknown>; cents: number } | { ok: false; words: string } {
  const listed = invoice.lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (listed + invoice.totals.taxCents !== invoice.totals.totalCents) return { ok: false, words: "Its lines don't add up to its total, so it wasn't copied. Tell Selestial support." };
  if (invoice.totals.taxCents > 0 && !refs.taxItem) return { ok: false, words: "It has sales tax. Choose the account sales tax goes to, then try again." };
  const cents = invoiceCents(invoice, credits);
  if (cents < 0) return { ok: false, words: "Its credits come to more than the invoice, which QuickBooks doesn't take. Record it there by hand." };
  const lines: Line[] = invoice.lines.map((line) => {
    // QuickBooks refuses a line whose amount isn't exactly quantity times price, so a rounded one is said in words.
    const exact = line.quantity * line.unitCents === line.amountCents;
    return sale(line.amountCents, refs.item, exact ? line.description : `${line.description} (${line.quantity} × ${words(line.unitCents)})`, exact ? line : undefined);
  });
  if (invoice.totals.taxCents > 0) lines.push(sale(invoice.totals.taxCents, refs.taxItem!, invoice.taxLabel ?? "Sales tax"));
  for (const credit of ownCredits(credits)) lines.push(sale(-credit.amountCents, refs.item, `Credit: ${credit.reason}`));
  return {
    ok: true,
    cents,
    body: {
      CustomerRef: { value: refs.customer },
      ...(invoice.number ? { DocNumber: invoice.number.slice(0, 21) } : {}),
      TxnDate: issuedOn,
      ...(dueOn ? { DueDate: dueOn } : {}),
      Line: lines,
      ...(invoice.memo ? { CustomerMemo: { value: invoice.memo.slice(0, 1000) } } : {}),
      PrivateNote: marker("invoice", invoice._id),
    },
  };
}

/** `openCents`: what the invoice still has open before this payment. More than that stays as the customer's credit in QuickBooks. */
export function paymentBody(input: { payment: Doc<"payments">; on: string; openCents: number; invoiceRef: string; customerRef: string; depositRef: string }): Record<string, unknown> {
  const { payment } = input;
  const applied = Math.max(0, Math.min(payment.amountCents, input.openCents));
  return {
    CustomerRef: { value: input.customerRef },
    TotalAmt: dollars(payment.amountCents),
    TxnDate: input.on,
    DepositToAccountRef: { value: input.depositRef },
    ...(payment.manual?.reference ? { PaymentRefNum: payment.manual.reference.slice(0, 21) } : {}),
    PrivateNote: marker("payment", payment._id),
    Line: applied > 0 ? [{ Amount: dollars(applied), LinkedTxn: [{ TxnId: input.invoiceRef, TxnType: "Invoice" }] }] : [],
  };
}

export const refundBody = (input: { refund: Doc<"refunds">; on: string; number: string | null; customerRef: string; itemRef: string; depositRef: string }): Record<string, unknown> => ({
  CustomerRef: { value: input.customerRef },
  TxnDate: input.on,
  DepositToAccountRef: { value: input.depositRef },
  Line: [sale(input.refund.amountCents, input.itemRef, `Refund${input.number ? ` on ${input.number}` : ""}: ${input.refund.reason}`)],
  PrivateNote: marker("refund", input.refund._id),
});

/** A name QuickBooks takes: no colon, tab or line break, 100 characters, and unlike any other name there. */
export const displayName = (name: string, more = "") => `${name.replace(/[:\t\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100 - more.length)}${more}`;

export const customerBody = (customer: Pick<Doc<"customers">, "name" | "email" | "phone">, name: string) => ({
  DisplayName: name,
  ...(customer.email ? { PrimaryEmailAddr: { Address: customer.email.slice(0, 100) } } : {}),
  ...(customer.phone ? { PrimaryPhone: { FreeFormNumber: customer.phone.slice(0, 30) } } : {}),
});

export const fingerprint = (body: unknown) => stableHash(body);

/** Money that reached the company. A payment in the provider's test mode is only for a test QuickBooks company. */
export const isReal = (payment: Doc<"payments">, sandbox: boolean) => sandbox || !(payment.stripe?.livemode === false || payment.square?.environment === "sandbox");

const KNOWN: Record<string, string> = {
  "610": "It was deleted in QuickBooks. Selestial doesn't put back what your bookkeeper removed.",
  "6140": "Another transaction in QuickBooks already has this number.",
  "6200": "Its date is in a period your bookkeeper closed. Record it by hand, or reopen the period and try again.",
  "6210": "Its date is in a period your bookkeeper closed. Record it by hand, or reopen the period and try again.",
  "6240": "QuickBooks already has someone with this name.",
};
export const faultCode = (message: string) => /\[(\d+)\]/.exec(message)?.[1] ?? null;
/** What went wrong, for an Owner. Intuit's own words when it isn't one that is known. */
export const plainFault = (message: string) => KNOWN[faultCode(message) ?? ""] ?? message.slice(0, 400);
