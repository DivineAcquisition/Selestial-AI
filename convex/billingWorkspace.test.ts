/**
 * @vitest-environment edge-runtime
 *
 * The billing workspace (convex/billingWorkspace.ts): payment methods, billing details, the invoice center and paying an
 * open invoice in Selestial. Everything is checked against the company's own Stripe customer on Selestial's account, and
 * nothing creates a charge Autumn doesn't know about: only Autumn's own invoices are paid. Autumn and Stripe are
 * stand-ins (tests/fakeAutumn.ts, tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { invoiceRow, methodRows } from "./lib/billing/workspace";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
type As = Awaited<ReturnType<typeof company>>["as"];

async function setUp() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const customerId = stripe.platformCustomer(companyId);
  const visa = stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
  return { t, as, companyId, customerId, visa };
}

async function ask(t: T, as: As, companyId: Id<"companies">, call: Promise<Id<"billingRequests">>) {
  const requestId = await call;
  await settle(t);
  return (await as.query(api.billingWorkspace.request, { companyId, requestId }))!;
}

describe("the billing workspace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY"]) delete process.env[name];
  });

  it("reads the payment methods, billing details and invoices, the default method first", async () => {
    const { t, as, companyId, customerId } = await setUp();
    stripe.addCard(customerId, { brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2030 }, false);
    stripe.addPaymentMethod(customerId, "link", { email: "pat@alpha.example" });
    for (let i = 0; i < 25; i++) stripe.platformInvoice(customerId, { status: "paid", cents: 29_900, createdAt: NOW - (i + 1) * 86_400_000 });
    expect((await ask(t, as, companyId, as.mutation(api.billingWorkspace.refresh, { companyId }))).status).toBe("done");

    const view = (await as.query(api.billingWorkspace.overview, { companyId }))!;
    expect(view.available && view.methods.map((row) => [row.kind, row.last4, row.isDefault])).toEqual([
      ["card", "4242", true],
      ["link", "", false],
      ["card", "5555", false],
    ]);
    expect(JSON.stringify(view)).not.toMatch(/pat@alpha|fp_secret/);
    // A page at a time, newest first; more are read on request.
    expect(await as.query(api.billingWorkspace.invoices, { companyId, limit: 100 })).toHaveLength(20);
    expect(view.available && view.moreInvoices).toBe(true);
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.loadMoreInvoices, { companyId }));
    const all = await as.query(api.billingWorkspace.invoices, { companyId, limit: 100 });
    expect(all).toHaveLength(25);
    expect(all[0].createdAt).toBeGreaterThan(all[24].createdAt);
    const detail = (await as.query(api.billingWorkspace.invoice, { companyId, invoiceId: all[0].invoiceId }))!;
    expect(detail).toMatchObject({ totalCents: 29_900, status: "paid", lines: [{ label: "Operate plan", cents: 29_900 }] });
    expect(detail.pdfUrl).toMatch(/^https:\/\/pay\.stripe\.com\//);
  });

  it("reaches every invoice of a long history, past 200 rows, a page at a time and none twice", async () => {
    const { t, as, companyId, customerId } = await setUp();
    // 230 invoices, some sharing a timestamp: a cursor on the date alone would skip or repeat them.
    for (let i = 0; i < 230; i++) stripe.platformInvoice(customerId, { status: "paid", cents: 29_900, createdAt: NOW - Math.floor((i + 1) / 2) * 86_400_000 - 1 });
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.refresh, { companyId }));
    for (let i = 0; i < 20; i++) {
      const view = (await as.query(api.billingWorkspace.overview, { companyId }))!;
      if (!(view.available && view.moreInvoices)) break;
      await ask(t, as, companyId, as.mutation(api.billingWorkspace.loadMoreInvoices, { companyId }));
    }
    // The older call shape still answers, capped as before.
    expect(await as.query(api.billingWorkspace.invoices, { companyId, limit: 500 })).toHaveLength(200);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 40; pages++) {
      const page: { page: { invoiceId: string; createdAt: number }[]; isDone: boolean; continueCursor: string } = await as.query(api.billingWorkspace.invoicePage, { companyId, paginationOpts: { numItems: 25, cursor } });
      seen.push(...page.page.map((row) => row.invoiceId));
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(seen).toHaveLength(230);
    expect(new Set(seen).size).toBe(230);
    // Another company sees none of them.
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await other.as.query(api.billingWorkspace.invoicePage, { companyId: other.companyId, paginationOpts: { numItems: 25, cursor: null } })).page).toEqual([]);
  });

  it("makes another method the default, and moves a subscription that names its own card", async () => {
    const { t, as, companyId, customerId, visa } = await setUp();
    const mc = stripe.addCard(customerId, { brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2030 }, false);
    const sub = stripe.planSubscription(companyId, { cents: 29_900, periodEnd: NOW + 10 * 86_400_000 });
    stripe.state.platform.customers.delete(sub.customer);
    Object.assign(sub, { customer: customerId, defaultPaymentMethod: visa });
    expect((await ask(t, as, companyId, as.mutation(api.billingWorkspace.setDefault, { companyId, methodId: mc }))).status).toBe("done");
    expect(stripe.state.platform.customers.get(customerId)!.defaultPaymentMethod).toBe(mc);
    expect(sub.defaultPaymentMethod).toBe(mc);
    const view = (await as.query(api.billingWorkspace.overview, { companyId }))!;
    expect(view.available && view.methods[0]).toMatchObject({ last4: "5555", isDefault: true });
  });

  it("refuses a payment method or invoice that belongs to someone else", async () => {
    const { t, as, companyId } = await setUp();
    const other = stripe.platformCustomer("someone-else");
    const theirs = stripe.addCard(other, { last4: "1111", expMonth: 1, expYear: 2031 });
    const theirInvoice = stripe.platformInvoice(other, { cents: 5_000, createdAt: NOW });
    expect(await ask(t, as, companyId, as.mutation(api.billingWorkspace.setDefault, { companyId, methodId: theirs }))).toMatchObject({ status: "failed", problem: expect.stringMatching(/isn't on this account/) });
    expect(await ask(t, as, companyId, as.mutation(api.billingWorkspace.removeMethod, { companyId, methodId: theirs }))).toMatchObject({ status: "failed" });
    expect(stripe.state.platform.cards.has(theirs)).toBe(true);
    expect(await ask(t, as, companyId, as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId: theirInvoice }))).toMatchObject({ status: "failed", problem: expect.stringMatching(/isn't on this account/) });
    expect(stripe.state.invoices.get(theirInvoice)!.status).toBe("open");
  });

  it("removes an unused card, but never the one the plan is charged to", async () => {
    const { t, as, companyId, customerId, visa } = await setUp();
    const spare = stripe.addCard(customerId, { last4: "9999", expMonth: 1, expYear: 2031 }, false);
    const sub = stripe.planSubscription(companyId, { cents: 29_900, periodEnd: NOW + 10 * 86_400_000 });
    stripe.state.platform.customers.delete(sub.customer);
    sub.customer = customerId;
    expect(await ask(t, as, companyId, as.mutation(api.billingWorkspace.removeMethod, { companyId, methodId: visa }))).toMatchObject({ status: "failed", problem: expect.stringMatching(/Make another payment method the default/) });
    expect(stripe.state.platform.cards.has(visa)).toBe(true);
    expect((await ask(t, as, companyId, as.mutation(api.billingWorkspace.removeMethod, { companyId, methodId: spare }))).status).toBe("done");
    expect(stripe.state.platform.cards.has(spare)).toBe(false);
  });

  it("saves billing details and tax IDs on the Stripe customer, and checks them first", async () => {
    const { t, as, companyId, customerId } = await setUp();
    const address = { line1: "1 Main St", line2: "", city: "Austin", state: "TX", postalCode: "78701", country: "us" };
    expect(await refusal(as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "not-an-email", address, removeTaxIds: [] }))).toMatch(/email/);
    expect(await refusal(as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address: { ...address, postalCode: "" }, removeTaxIds: [] }))).toMatch(/postal code/);
    const saved = await ask(t, as, companyId, as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "Billing@Alpha.example", address, taxId: { type: "us_ein", value: "12-3456789" }, removeTaxIds: [] }));
    expect(saved.status).toBe("done");
    const customer = stripe.state.platform.customers.get(customerId)!;
    expect(customer).toMatchObject({ name: "Alpha Cleaning LLC", email: "billing@alpha.example", address: { line1: "1 Main St", city: "Austin", postal_code: "78701", country: "US" } });
    const view = (await as.query(api.billingWorkspace.overview, { companyId }))!;
    expect(view.available && view.details?.taxIds).toEqual([expect.objectContaining({ type: "us_ein", value: "12-3456789" })]);
    expect(view.available && view.taxStatus).toBe("supported");

    // A tax ID Stripe refuses: the details are kept and the Owner is told why.
    const bad = await ask(t, as, companyId, as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address, taxId: { type: "us_ein", value: "nope" }, removeTaxIds: [] }));
    expect(bad).toMatchObject({ status: "failed", problem: expect.stringMatching(/details were saved.*tax ID wasn't saved/) });
    const taxId = customer.taxIds![0].id;
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address, removeTaxIds: [taxId] }));
    expect(customer.taxIds).toEqual([]);
    // Receipt preferences: the language of invoices and receipts, and a reference printed on each.
    expect(await refusal(as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address, language: "xx", removeTaxIds: [] }))).toMatch(/language/);
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address, language: "es", reference: "PO-4471", removeTaxIds: [] }));
    expect(customer).toMatchObject({ preferredLocales: ["es"], customFields: [{ name: "Reference", value: "PO-4471" }] });
    const withReceipts = (await as.query(api.billingWorkspace.overview, { companyId }))!;
    expect(withReceipts.available && withReceipts.details).toMatchObject({ language: "es", reference: "PO-4471" });
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.saveDetails, { companyId, name: "Alpha Cleaning LLC", email: "billing@alpha.example", address, language: "", reference: "", removeTaxIds: [] }));
    expect(customer).toMatchObject({ preferredLocales: [], customFields: [] });
  });

  it("pays an open invoice with the card on file, once, however often it is clicked", async () => {
    const { t, as, companyId, customerId, visa } = await setUp();
    const invoiceId = stripe.platformInvoice(customerId, { cents: 29_900, createdAt: NOW });
    await ask(t, as, companyId, as.mutation(api.billingWorkspace.refresh, { companyId }));
    expect((await as.query(api.billingWorkspace.overview, { companyId }))!).toMatchObject({ outstanding: [{ invoiceId, dueCents: 29_900 }] });
    const first = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    const second = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    expect(second).toBe(first);
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId: first }))!.status).toBe("done");
    expect(stripe.state.invoices.get(invoiceId)).toMatchObject({ status: "paid", paidWith: visa });
    expect(stripe.state.calls.filter((call) => call.path === `/v1/invoices/${invoiceId}/pay`)).toHaveLength(1);
    expect((await as.query(api.billingWorkspace.overview, { companyId }))!).toMatchObject({ outstanding: [] });
  });

  it("shows a declined card in Stripe's words, and hands the bank's approval step to the browser", async () => {
    const { t, as, companyId, customerId } = await setUp();
    const declined = stripe.platformInvoice(customerId, { cents: 2_500, createdAt: NOW, payBehavior: "decline" });
    expect(await ask(t, as, companyId, as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId: declined }))).toMatchObject({ status: "failed", problem: "Your card was declined." });

    const bank = stripe.platformInvoice(customerId, { cents: 2_500, createdAt: NOW, payBehavior: "requires_action" });
    const requestId = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId: bank });
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!).toMatchObject({ status: "needs_action", clientSecret: "pi_secret_for_bank", publishableKey: "pk_test_only_key" });
    // The Owner approves it in the bank's window; the server reads the invoice again before saying it's paid.
    stripe.approveInvoice(bank);
    await as.mutation(api.billingWorkspace.authenticated, { companyId, requestId });
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!).toMatchObject({ status: "done", clientSecret: null });
    expect((await t.run((ctx) => ctx.db.get(requestId)))!.clientSecret).toBeUndefined();
  });

  it("never calls a processing payment paid, and never starts a second payment while it settles (Finding 01)", async () => {
    const { t, as, companyId, customerId } = await setUp();
    const invoiceId = stripe.platformInvoice(customerId, { cents: 29_900, createdAt: NOW, payBehavior: "processing" });
    const requestId = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    await settle(t);
    const processing = (await as.query(api.billingWorkspace.request, { companyId, requestId }))!;
    expect(processing).toMatchObject({ status: "processing", problem: expect.stringMatching(/still confirming this payment/) });
    expect(stripe.state.invoices.get(invoiceId)!.status).toBe("open");
    // Clicking pay again, even much later, returns the same payment: nothing new reaches Stripe.
    vi.setSystemTime(NOW + 3 * 86_400_000);
    expect(await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId })).toBe(requestId);
    // "Check payment status" only reads.
    await as.mutation(api.billingWorkspace.checkPayment, { companyId, requestId });
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!.status).toBe("processing");
    expect(stripe.state.calls.filter((call) => call.path === `/v1/invoices/${invoiceId}/pay`)).toHaveLength(1);
    // The bank settles it: the scheduled reconciliation reads it as paid.
    stripe.settleProcessing(invoiceId, "succeeded");
    vi.setSystemTime(NOW + 4 * 86_400_000);
    await t.mutation(internal.billingWorkspace.reconcilePayments, {});
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!.status).toBe("done");
    expect(stripe.state.calls.filter((call) => call.path === `/v1/invoices/${invoiceId}/pay`)).toHaveLength(1);
    const events = await t.run(async (ctx) => (await ctx.db.query("events").collect()).map((row) => row.type).filter((type) => type.startsWith("billing.invoice_payment")));
    expect(events).toEqual(["billing.invoice_payment_processing", "billing.invoice_payment_done"]);
  });

  it("offers to pay again only once a processing payment is known to have failed", async () => {
    const { t, as, companyId, customerId } = await setUp();
    const invoiceId = stripe.platformInvoice(customerId, { cents: 29_900, createdAt: NOW, payBehavior: "processing" });
    const requestId = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    await settle(t);
    stripe.settleProcessing(invoiceId, "failed");
    await as.mutation(api.billingWorkspace.checkPayment, { companyId, requestId });
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!).toMatchObject({ status: "failed", problem: expect.stringMatching(/didn't go through, so nothing was taken/) });
    const again = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    expect(again).not.toBe(requestId);
  });

  it("treats a lost answer as unconfirmed and settles it from Stripe's record, never by paying again", async () => {
    const { t, as, companyId, customerId } = await setUp();
    // Stripe took the payment and the answer was lost: reading the invoice shows it paid.
    const lost = stripe.platformInvoice(customerId, { cents: 4_000, createdAt: NOW, payBehavior: "lost_answer" });
    expect((await ask(t, as, companyId, as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId: lost }))).status).toBe("done");

    // Stripe can't be reached at all after the payment request: unconfirmed, then checked until it answers.
    const invoiceId = stripe.platformInvoice(customerId, { cents: 5_000, createdAt: NOW });
    let down = false;
    setStripeTransportForTests(async (input, init) => {
      if (down) throw new Error("connection reset");
      const response = await stripe.fetch(input, init);
      // Stripe took the payment; its answer, and every read after it, is lost.
      if (String(input).endsWith(`/v1/invoices/${invoiceId}/pay`)) {
        down = true;
        throw new Error("connection reset");
      }
      return response;
    });
    const requestId = await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId });
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!).toMatchObject({ status: "unconfirmed", problem: expect.stringMatching(/Don’t pay again/) });
    expect(await as.mutation(api.billingWorkspace.payInvoice, { companyId, invoiceId })).toBe(requestId);
    down = false;
    vi.setSystemTime(NOW + 60 * 60_000);
    await t.mutation(internal.billingWorkspace.reconcilePayments, {});
    await settle(t);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!.status).toBe("done");
    expect(stripe.state.calls.filter((call) => call.path === `/v1/invoices/${invoiceId}/pay`)).toHaveLength(1);
  });

  it("shows a payment whose work never finished as unconfirmed, not failed", async () => {
    const { t, as, companyId, customerId } = await setUp();
    const invoiceId = stripe.platformInvoice(customerId, { cents: 29_900, createdAt: NOW });
    const requestId = await t.run((ctx) => ctx.db.insert("billingRequests", { companyId, env: "sandbox", kind: "pay_invoice", target: invoiceId, status: "pending", createdAt: NOW, updatedAt: NOW }));
    vi.setSystemTime(NOW + 11 * 60_000);
    expect((await as.query(api.billingWorkspace.request, { companyId, requestId }))!.status).toBe("unconfirmed");
    await t.mutation(internal.billingWorkspace.reconcilePayments, {});
    expect((await t.run((ctx) => ctx.db.get(requestId)))!.status).toBe("unconfirmed");
  });

  it("is the Owner's alone", async () => {
    const { t, as, companyId } = await setUp();
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    expect(await refusal(manager.query(api.billingWorkspace.overview, { companyId }))).toBeTruthy();
    expect(await refusal(manager.mutation(api.billingWorkspace.refresh, { companyId }))).toBeTruthy();
  });

  it("says plainly when Stripe isn't set up for this billing mode", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const { as, companyId } = await setUp();
    expect(await as.query(api.billingWorkspace.overview, { companyId })).toMatchObject({ available: false });
    expect(await refusal(as.mutation(api.billingWorkspace.refresh, { companyId }))).toMatch(/isn't set up/);
  });
});

describe("reading Stripe objects", () => {
  it("keeps only what the workspace shows from an invoice, and only Stripe's own links", () => {
    const row = invoiceRow({
      id: "in_123",
      number: "SEL-0001",
      created: 1_800_000_000,
      status: "paid",
      currency: "usd",
      subtotal: 30_000,
      total_discount_amounts: [{ amount: 1_000 }],
      total_taxes: [{ amount: 250 }],
      total: 29_250,
      amount_paid: 29_250,
      amount_remaining: 0,
      post_payment_credit_notes_amount: 500,
      billing_reason: "subscription_cycle",
      lines: { data: [{ description: "Operate", amount: 30_000, quantity: 1, period: { start: 1_800_000_000, end: 1_802_592_000 } }] },
      invoice_pdf: "https://evil.example/pdf",
      hosted_invoice_url: "https://invoice.stripe.com/i/x",
      customer_email: "pat@alpha.example",
    })!;
    expect(row).toMatchObject({ label: "Monthly subscription", discountCents: 1_000, taxCents: 250, refundedCents: 500, pdfUrl: null, hostedUrl: "https://invoice.stripe.com/i/x" });
    expect(JSON.stringify(row)).not.toMatch(/pat@alpha/);
    expect(invoiceRow({ id: "ch_1" })).toBeNull();
  });

  it("puts the default first and skips methods it can't describe", () => {
    const rows = methodRows([{ id: "pm_1", type: "card", card: { brand: "visa", last4: "4242", exp_month: 1, exp_year: 2030 } }, { id: "pm_2", type: "klarna" }, { id: "pm_3", type: "us_bank_account", us_bank_account: { last4: "6789" } }], "pm_3");
    expect(rows.map((row) => [row.id, row.kind, row.isDefault])).toEqual([
      ["pm_3", "bank", true],
      ["pm_1", "card", false],
    ]);
  });
});
