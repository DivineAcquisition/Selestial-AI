/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-023 to P3-030): finance. Money paid on a voided invoice, statements and the deposit message
 * net of credits, the client Billing tab, monthly drafts, statement imports and expense records. Each test failed
 * before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { company, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ReceiptReading } from "./lib/ai/anthropic";
import { payToken } from "./lib/finance/payLinks";
import { setReceiptReaderForTests } from "./lib/finance/receiptReader";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const key = (n: number | string) => `client-key-${n}-0000`;
const JPEG = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n + 1, n + 2, 7, 7, 7, 7, 7, 7, 7, 7, 7]);
const clear = <V,>(value: V) => ({ value, clear: true });
let readings: ReceiptReading[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  readings = [];
  setReceiptReaderForTests(async () => {
    const reading = readings.shift();
    if (!reading) return { ok: false, state: "not_available", note: "Not available." };
    return { ok: true, reading, usage: { inputTokens: 1, outputTokens: 1 }, model: { provider: "anthropic", model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } } };
  });
});
afterEach(() => {
  vi.useRealTimers();
  setReceiptReaderForTests(null);
  delete process.env.ACTION_LINK_SECRET;
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const place = await dispatchPlace(as, companyId);
  return { t, as, companyId, place };
}
type S = Awaited<ReturnType<typeof setup>>;

async function completedJob(s: S, priceCents: number) {
  const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents });
  await s.t.run(async (ctx) => ctx.db.patch(jobId, { status: "completed" }));
  return jobId;
}

async function issueFor(s: S, jobId: Id<"jobs">) {
  const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
  const draft = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
  await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: draft.revision, dueDate: null });
  return invoiceId;
}

async function voidIt(s: S, invoiceId: Id<"invoices">, reason = "Wrong amount") {
  const preview = await s.as.query(api.finance.voidPreview, { companyId: s.companyId, invoiceId });
  expect(preview.blocked).toBeNull();
  await s.as.mutation(api.finance.voidInvoice, { companyId: s.companyId, invoiceId, reason, bindsTo: preview.bindsTo });
}

describe("customer statement", () => {
  it("a voided invoice that carried a credit leaves the customer owing nothing (not owed money)", async () => {
    const s = await setup();
    const invoiceId = await issueFor(s, await completedJob(s, 24000));
    const preview = await s.as.query(api.finance.creditPreview, { companyId: s.companyId, invoiceId, amountCents: 4000 });
    await s.as.mutation(api.finance.addCredit, { companyId: s.companyId, invoiceId, amountCents: 4000, reason: "Late arrival", bindsTo: preview.bindsTo });
    // The visit is then cancelled for good: the Owner voids the invoice (allowed: nothing was paid).
    await voidIt(s, invoiceId, "Customer disputes the visit; writing it off");
    const statement = await s.as.query(api.finance.statement, { companyId: s.companyId, customerId: s.place.customerId });
    // Nothing is owed either way: the customer neither owes $240 nor is owed $40.
    expect(statement.balanceCents).toBe(0);
  });

  it("a paid invoice refunded in full with a credit and then voided nets to zero", async () => {
    const s = await setup();
    const invoiceId = await issueFor(s, await completedJob(s, 24000));
    const { paymentId } = await s.as.mutation(api.finance.recordPayment, { companyId: s.companyId, invoiceId, amountCents: 24000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: key(1) });
    const refund = await s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents: 24000, alsoCredit: true });
    await s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 24000, reason: "Service not delivered", alsoCredit: true, bindsTo: refund.bindsTo, clientKey: key(2), confirmedReturned: true });
    await voidIt(s, invoiceId, "Service not delivered");
    const statement = await s.as.query(api.finance.statement, { companyId: s.companyId, customerId: s.place.customerId });
    expect(statement.balanceCents).toBe(0);
  });
});

describe("the invoice message Selestial prepares", () => {
  it("states the rest after a deposit as what will still be owed, net of a credit", async () => {
    const s = await setup();
    const jobId = await completedJob(s, 24000);
    const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
    const draft = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: draft.revision, lines: draft.lines, depositCents: 8000, memo: null });
    const saved = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: saved.revision, dueDate: null });
    const preview = await s.as.query(api.finance.creditPreview, { companyId: s.companyId, invoiceId, amountCents: 4000 });
    await s.as.mutation(api.finance.addCredit, { companyId: s.companyId, invoiceId, amountCents: 4000, reason: "Returning-customer discount", bindsTo: preview.bindsTo });
    const { draftId } = await s.as.mutation(api.financeMessages.prepare, { companyId: s.companyId, invoiceId, kind: "invoice", channel: "email" });
    const message = (await s.t.run(async (ctx) => ctx.db.get(draftId)))!;
    // $240 less the $40 credit is $200: $80 now, so $120 after the service.
    expect(message.body).toContain("deposit of $80.00");
    expect(message.body).toContain("The rest ($120.00)");
  });
});

describe("client billing tab", () => {
  it("a visit voided and re-invoiced is not shown as 'not invoiced'", async () => {
    const s = await setup();
    const jobId = await completedJob(s, 24000);
    const first = await issueFor(s, jobId);
    await voidIt(s, first);
    // The corrected invoice for the same visit.
    const second = await issueFor(s, jobId);
    expect(second).not.toBe(first);
    // Finance agrees the visit is billed.
    const sources = await s.as.query(api.finance.invoiceSources, { companyId: s.companyId });
    expect(sources.jobs.map((j) => j.id)).not.toContain(jobId);
    const billing = await s.as.query(api.clientBilling.summary, { companyId: s.companyId, customerId: s.place.customerId });
    expect(billing.amounts).toMatchObject({ notInvoicedCents: 0, notInvoicedVisits: 0 });
  });

  it("a visit billed on a monthly plan invoice is not shown as 'not invoiced'", async () => {
    const s = await setup();
    const jobId = await completedJob(s, 16000);
    // The monthly consolidated invoice for the plan lists the visit (as lib/sales/plans.ts records it).
    await s.t.run(async (ctx) => {
      const now = Date.now();
      const line = { id: "visit-line-1", kind: "service" as const, description: "Standard clean · 2027-03-02", quantity: 1, unitCents: 16000, amountCents: 16000, taxable: false };
      const totals = { subtotalCents: 16000, discountCents: 0, taxCents: 0, totalCents: 16000, paidCents: 0, refundedCents: 0, creditedCents: 0, processingCents: 0, balanceCents: 16000 };
      await ctx.db.insert("invoices", { companyId: s.companyId, customerId: s.place.customerId, propertyId: s.place.propertyId, status: "open", number: "INV-1001", lines: [line], taxRateBps: 0, totals, revision: 1, issuedAt: now, dueAt: now + 7 * 86_400_000, coveredJobIds: [jobId], createdAt: now, updatedAt: now });
    });
    const sources = await s.as.query(api.finance.invoiceSources, { companyId: s.companyId });
    expect(sources.jobs.map((j) => j.id)).not.toContain(jobId);
    const billing = await s.as.query(api.clientBilling.summary, { companyId: s.companyId, customerId: s.place.customerId });
    expect(billing.amounts).toMatchObject({ notInvoicedCents: 0, notInvoicedVisits: 0 });
  });
});

describe("monthly plan draft", () => {
  it("a visit taken off a monthly draft can still be invoiced on its own", async () => {
    const s = await setup();
    const a = await completedJob(s, 16000);
    const b = await completedJob(s, 9000);
    const invoiceId = await s.t.run(async (ctx) => {
      const now = Date.now();
      const lines = [
        { id: "line-a", kind: "service" as const, description: "Standard clean · 2027-03-02", quantity: 1, unitCents: 16000, amountCents: 16000, taxable: false },
        { id: "line-b", kind: "service" as const, description: "Standard clean · 2027-03-02 (2)", quantity: 1, unitCents: 9000, amountCents: 9000, taxable: false },
      ];
      const totals = { subtotalCents: 25000, discountCents: 0, taxCents: 0, totalCents: 25000, paidCents: 0, refundedCents: 0, creditedCents: 0, processingCents: 0, balanceCents: 25000 };
      // As lib/sales/plans.ts records it: the visits it bills, and which line bills each.
      return ctx.db.insert("invoices", { companyId: s.companyId, customerId: s.place.customerId, propertyId: s.place.propertyId, status: "draft", lines, taxRateBps: 0, totals, revision: 0, coveredJobIds: [a, b], coveredLines: [{ lineId: "line-a", jobId: a }, { lineId: "line-b", jobId: b }], memo: "Visits in 2027-03 under the recurring plan.", createdAt: now, updatedAt: now });
    });
    // The Owner reviews the monthly draft and takes visit B off it (to bill it separately), then issues it.
    const draft = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: draft.revision, lines: draft.lines.filter((l) => l.id !== "line-b"), depositCents: null, memo: null });
    const saved = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: saved.revision, dueDate: null });
    expect((await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId })).totals.totalCents).toBe(16000);
    // Visit B is billed nowhere, so Finance must still offer it and let it be invoiced.
    const sources = await s.as.query(api.finance.invoiceSources, { companyId: s.companyId });
    expect(sources.jobs.map((j) => j.id)).toContain(b);
    const made = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: b });
    expect(made.existing).toBe(false);
  });
});

describe("a card payment that completes as the invoice is voided", () => {
  let stripe = fakeStripe();
  beforeEach(() => {
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_fake";
    process.env.APP_ORIGIN = "https://app.selestial.test";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "APP_ORIGIN", "LINK_ORIGIN"]) delete process.env[name];
  });

  async function paidWhileVoided() {
    const s = await setup();
    await s.as.mutation(api.financeStripe.connect, { companyId: s.companyId });
    await settle(s.t);
    stripe.activate([...stripe.state.accounts.keys()][0]);
    await s.as.mutation(api.financeStripe.refreshAccount, { companyId: s.companyId });
    await settle(s.t);
    const invoiceId = await issueFor(s, await completedJob(s, 24000));
    const token = (await payToken((await s.t.run(async (ctx) => ctx.db.get(invoiceId)))!))!;
    const { paymentId } = await s.t.mutation(api.pay.start, { token, amountCents: 24000, clientKey: key("card1") });
    await settle(s.t);
    // The customer completes the card form; Stripe's notification hasn't arrived yet.
    const intent = [...stripe.state.intents.values()].find((pi) => pi.metadata.selestial_payment === paymentId)!;
    stripe.settle(intent.id, "succeeded");
    // Meanwhile the Owner voids the invoice: Selestial still sees an unfinished checkout, so nothing blocks it.
    await voidIt(s, invoiceId, "Duplicate invoice");
    await settle(s.t);
    const payment = (await s.t.run(async (ctx) => ctx.db.get(paymentId!)))!;
    const invoice = (await s.t.run(async (ctx) => ctx.db.get(invoiceId)))!;
    // The money really arrived, on an invoice that is void.
    expect(payment.status).toBe("succeeded");
    expect(invoice.status).toBe("void");
    return { ...s, invoiceId, paymentId: paymentId! };
  }

  it("is brought to the Owner's attention so it can be refunded", async () => {
    const s = await paidWhileVoided();
    const overview = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    const flagged = overview.findings.some((f) => f.records.some((r) => r.id === s.invoiceId || r.id === s.paymentId));
    expect(flagged).toBe(true);
  });

  it("counts on the customer's billing tab as money collected from them", async () => {
    const s = await paidWhileVoided();
    const overview = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    expect(overview.metrics.collected.cents).toBe(24000);
    const billing = await s.as.query(api.clientBilling.summary, { companyId: s.companyId, customerId: s.place.customerId });
    expect(billing.amounts.collectedCents).toBe(24000);
  });
});

type Fields = { vendor: string | null; spentOn: string | null; amountCents: number | null; taxCents: number | null; description: string | null; categoryId: string | null; link: null; paidWith: "business_card" | "bank" | "cash" | "personal" | "other" | null; paidWithNote: string | null };
const blank: Fields = { vendor: null, spentOn: null, amountCents: null, taxCents: null, description: null, categoryId: null, link: null, paidWith: null, paidWithNote: null };
const expensesOverview = (s: S) => s.as.query(api.expenses.overview, { companyId: s.companyId, period: "last_90_days", filter: "all" });

describe("statement import", () => {
  it("two identical charges on the statement are not both tied to the one receipt already added", async () => {
    const s = await setup();
    // One $50 Home Depot purchase already added from a receipt.
    await s.as.mutation(api.expenses.addExpense, { companyId: s.companyId, ...blank, vendor: "Home Depot", spentOn: "2027-02-26", amountCents: 5000, categoryId: "supplies", paidWith: "business_card", record: true, clientKey: key("r1") });
    // The card statement shows two separate $50 charges at Home Depot that day.
    const rows = [
      { on: "2027-02-26", description: "HOME DEPOT #4521 AUSTIN TX", amountCents: 5000, moneyIn: false },
      { on: "2027-02-26", description: "HOME DEPOT #4521 AUSTIN TX", amountCents: 5000, moneyIn: false },
    ];
    const result = await s.as.mutation(api.expenses.importStatement, { companyId: s.companyId, name: "Chase Feb.csv", paidWith: "business_card", paidWithNote: null, rows, clientKey: key("imp1") });
    // One row ties to the receipt; the other is a second purchase and must be added (to review), not lost.
    expect(result).toMatchObject({ matched: 1, added: 1 });
    const all = await s.t.run(async (ctx) => (await ctx.db.query("expenses").collect()).filter((e) => e.status !== "void" && e.amountCents === 5000));
    expect(all).toHaveLength(2);
  });
});

describe("expenses", () => {
  it("a recorded expense can't be stripped of its amount or date by a save", async () => {
    const s = await setup();
    const added = await s.as.mutation(api.expenses.addExpense, { companyId: s.companyId, ...blank, vendor: "Uline", spentOn: "2027-02-20", amountCents: 8900, categoryId: "supplies", paidWith: "business_card", record: true, clientKey: key("e1") });
    expect(added.recorded).toBe(true);
    expect((await expensesOverview(s)).totals.spentCents).toBe(8900);
    const e = await s.as.query(api.expenses.expense, { companyId: s.companyId, expenseId: added.expenseId });
    const saved = await s.as.mutation(api.expenses.saveExpense, { companyId: s.companyId, expenseId: e.id, revision: e.revision, ...blank, vendor: "Uline", spentOn: null, amountCents: null, categoryId: "supplies", paidWith: "business_card", record: false }).catch((error: unknown) => ({ ok: false as const, error }));
    const after = await s.t.run(async (ctx) => ctx.db.get(added.expenseId));
    // Either refused, or the expense no longer claims to be recorded: a "Recorded" expense with no amount or date
    // silently drops out of every total.
    const consistent = saved.ok === false || after!.status !== "recorded" || (after!.amountCents !== undefined && after!.spentOn !== undefined);
    expect(consistent).toBe(true);
  });

  it("a receipt read with a date in the future is not filed by a rule without review", async () => {
    const s = await setup();
    await s.as.mutation(api.expenses.saveRule, { companyId: s.companyId, ruleId: null, vendorContains: "Home Depot", categoryId: "supplies", paidWith: "business_card", autoFile: true, active: true });
    // The model reads the year wrong ("2072" for "2027") and says it read it clearly.
    readings = [{ isReceipt: true, vendor: clear("The Home Depot #4521"), date: clear("2072-02-27"), total: clear(48.37), tax: clear(3.99), paidWith: clear("Visa ending 4242"), items: "Microfiber cloths", category: { name: "Supplies", why: "Supplies." } }];
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([JPEG(1) as BlobPart], { type: "image/jpeg" })));
    const { results } = await s.as.mutation(api.expenses.addReceipts, { companyId: s.companyId, files: [{ storageId, name: "receipt.jpg" }] });
    await settle(s.t);
    const e = await s.as.query(api.expenses.expense, { companyId: s.companyId, expenseId: results[0].expenseId! });
    // A person can't enter a future date ("The date can't be in the future."); a misread one must wait for review.
    expect(e.status).toBe("to_review");
  });
});
