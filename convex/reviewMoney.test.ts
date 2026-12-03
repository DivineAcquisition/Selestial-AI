/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-040 to P3-042, P4-063 to P4-066): the money integrations and the expense side. A Square refund is
 * recorded once, a card payment whose start was unclear can't be paid twice, refunds follow a reconnected Square
 * account, each provider's sweep reads its own rows, and receipts and statements can't take another company's file,
 * duplicate a purchase or file a misread amount. Each test failed before its repair. Providers are the repository's
 * fakes (tests/fakeStripe.ts, tests/fakeSquare.ts); nothing reaches a real API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeSquare } from "../tests/fakeSquare";
import { fakeStripe } from "../tests/fakeStripe";
import { company, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ReceiptReading } from "./lib/ai/anthropic";
import { payToken } from "./lib/finance/payLinks";
import { setReceiptReaderForTests } from "./lib/finance/receiptReader";
import { setSquareTransportForTests, signForTests as signSquare } from "./lib/finance/square";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const SECRET = "test-only-secret-for-action-links-0123456789";
const SQUARE_KEY = "square-webhook-signature-key-for-tests";
const SITE = "https://test-backend.convex.site";
const HOUR = 3_600_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Runs only what is already due now, not the retries it schedules for later. */
const runDue = async (t: T) => {
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
};
const key = (n: number | string) => `client-key-${n}-0000`;
const clear = <V,>(value: V) => ({ value, clear: true });

let stripe = fakeStripe();
let square = fakeSquare();
let readings: ReceiptReading[] = [];

const ENV: Record<string, string> = {
  ACTION_LINK_SECRET: SECRET,
  APP_ORIGIN: "https://app.selestial.test",
  LINK_ORIGIN: "https://link.selestial.test",
  CONVEX_SITE_URL: SITE,
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_PUBLISHABLE_KEY: "pk_test_fake",
  SQUARE_APPLICATION_ID: "sandbox-sq0idb-TESTAPPLICATION0001",
  SQUARE_APPLICATION_SECRET: "sandbox-sq0csb-test-secret",
  SQUARE_WEBHOOK_SIGNATURE_KEY: SQUARE_KEY,
  MAILBOX_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1))),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  square = fakeSquare();
  setStripeTransportForTests(stripe.fetch);
  setSquareTransportForTests(square.fetch);
  for (const [name, value] of Object.entries(ENV)) process.env[name] = value;
  readings = [];
  setReceiptReaderForTests(async () => {
    const reading = readings.shift();
    if (!reading) return { ok: false, state: "not_available", note: "Not available." };
    return { ok: true, reading, usage: { inputTokens: 1, outputTokens: 1 }, model: { provider: "anthropic", model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } } };
  });
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  setSquareTransportForTests(null);
  setReceiptReaderForTests(null);
  for (const name of Object.keys(ENV)) delete process.env[name];
});

// ── Shared set-up ────────────────────────────────────────────────────────────────────────────────

async function withVisit(t: T, subject: string, name: string) {
  const { as, companyId } = await company(t, subject, name);
  const place = await dispatchPlace(as, companyId);
  const jobId = await dispatchJob(as, companyId, place, { priceCents: 24000 });
  await t.run(async (ctx) => ctx.db.patch(jobId, { status: "completed" }));
  return { t, as, companyId, place, jobId };
}
type S = Awaited<ReturnType<typeof withVisit>>;

async function issued(s: S) {
  const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: s.jobId });
  const detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
  await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: detail.revision, dueDate: null });
  const invoice = await s.t.run(async (ctx) => ctx.db.get(invoiceId));
  return { invoiceId, token: (await payToken(invoice!))! };
}

const row = <Tbl extends "payments" | "refunds" | "invoices">(t: T, id: Id<Tbl>) => t.run(async (ctx) => ctx.db.get(id));

async function connectStripe(s: S) {
  await s.as.mutation(api.financeStripe.connect, { companyId: s.companyId });
  await settle(s.t);
  const accountId = [...stripe.state.accounts.keys()][0];
  stripe.activate(accountId);
  await s.as.mutation(api.financeStripe.refreshAccount, { companyId: s.companyId });
  await settle(s.t);
  return accountId;
}

/** Square OAuth as financeSquare.test.ts does it: authorize, confirm the business, choose the eligible location. */
async function connectSquare(s: S, merchantId = "MERCHANT1") {
  if (!square.state.merchants.has(merchantId)) square.addMerchant(merchantId, "Sparkle Co");
  const { url } = await s.as.mutation(api.financeSquare.startConnect, { companyId: s.companyId });
  const state = new URL(url).searchParams.get("state")!;
  const back = await s.t.fetch(`/oauth/square/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(square.authorize(merchantId))}`);
  const confirm = new URL(back.headers.get("Location")!).searchParams.get("t")!;
  const result = await s.as.mutation(api.financeSquare.confirmConnect, { companyId: s.companyId, token: confirm });
  await settle(s.t);
  await s.as.mutation(api.financeSquare.chooseLocation, { companyId: s.companyId, locationId: `${merchantId}-LOC1` });
  return result;
}

async function squareWebhook(t: T, type: string, objectType: string, id: string, merchantId = "MERCHANT1") {
  const body = JSON.stringify({ merchant_id: merchantId, type, event_id: `evt-${Math.random().toString(36).slice(2)}`, created_at: new Date(Date.now()).toISOString(), data: { type: objectType, id, object: {} } });
  return t.fetch("/webhooks/square", { method: "POST", headers: { "x-square-hmacsha256-signature": await signSquare(SQUARE_KEY, `${SITE}/webhooks/square`, body), "content-type": "application/json" }, body });
}

/** A company on Square whose customer paid a $240 invoice through Square's checkout. */
async function paidThroughSquare() {
  const s = await withVisit(start(), "owner-a", "Alpha Cleaning");
  await connectSquare(s);
  const preview = await s.as.query(api.finance.providerPreview, { companyId: s.companyId, provider: "square" });
  await s.as.mutation(api.finance.setPaymentProvider, { companyId: s.companyId, provider: "square", bindsTo: preview.bindsTo });
  const { invoiceId, token } = await issued(s);
  const { paymentId } = await s.t.mutation(api.pay.start, { token, amountCents: 24000, clientKey: key("sq-pay") });
  await settle(s.t);
  const paid = square.pay((await row(s.t, paymentId!))!.square!.orderId!);
  await squareWebhook(s.t, "payment.updated", "payment", paid.id);
  await settle(s.t);
  expect((await row(s.t, paymentId!))!.status).toBe("succeeded");
  return { s, invoiceId, paymentId: paymentId!, squarePaymentId: paid.id };
}

async function refund(s: S, paymentId: Id<"payments">, amountCents: number, n: number | string) {
  const preview = await s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents, alsoCredit: false });
  expect(preview.blocked).toBeNull();
  return s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents, reason: "Missed a room.", alsoCredit: false, bindsTo: preview.bindsTo, clientKey: key(`refund-${n}`) });
}

type Fields = { vendor: string | null; spentOn: string | null; amountCents: number | null; taxCents: number | null; description: string | null; categoryId: string | null; link: null; paidWith: "business_card" | "bank" | "cash" | "personal" | "other" | null; paidWithNote: string | null };
const blank: Fields = { vendor: null, spentOn: null, amountCents: null, taxCents: null, description: null, categoryId: null, link: null, paidWith: null, paidWithNote: null };

// ── 1. Square refund counted twice ───────────────────────────────────────────────────────────────

describe("a Square refund whose answer was lost", () => {
  it("is recorded once, even when Square's refund.created notice arrives before Selestial asks again", async () => {
    // Scenario: the Owner refunds $50 of a $240 Square payment. Square makes the refund but the answer is lost, so
    // the refund is "checking" and is asked again with the same key 30 s later. Square's refund.created webhook (one
    // of the subscribed events, docs/finance/square.md) arrives first: Selestial doesn't know the refund id yet, so
    // matchRefund → syncDashboardRefunds records it as a "Refunded in Square" refund; then the retry is replayed by
    // Square and applySquareRefund writes the same Square refund onto the Owner's own record as well.
    // Expected: one refund row per Square refund, $50 refunded (financeSquarePay.ts:462 "written once, by Square's
    // refund id"; the Stripe path skips refunds Selestial sent, financeStripe.ts:573).
    // Before the repair: two rows carry the same Square refund id and the payment and invoice show $100 refunded.
    const { s, invoiceId, paymentId } = await paidThroughSquare();
    square.lose({ path: /POST \/v2\/refunds/, when: "after" });
    const { refundId } = await refund(s, paymentId, 5000, 1);
    await runDue(s.t);
    expect((await row(s.t, refundId))!.status).toBe("checking");
    const [made] = [...square.state.refunds.values()];
    expect(square.state.payments.get(made.payment_id)!.refunded).toBe(5000);

    // Square's notice is delivered within seconds; Selestial's own retry waits 30 s (BACKOFF[0]).
    expect((await squareWebhook(s.t, "refund.created", "refund", made.id)).status).toBe(200);
    vi.advanceTimersByTime(1_000);
    await s.t.finishInProgressScheduledFunctions();
    await settle(s.t);

    const sameSquareRefund = (await s.t.run(async (ctx) => ctx.db.query("refunds").collect())).filter((r) => r.squareRefundId === made.id);
    const payment = (await row(s.t, paymentId))!;
    const invoice = (await row(s.t, invoiceId))!;
    expect({ refundedAtSquare: square.state.payments.get(made.payment_id)!.refunded, rows: sameSquareRefund.length, paymentRefunded: payment.refundedCents, invoiceRefunded: invoice.totals.refundedCents }).toEqual({ refundedAtSquare: 5000, rows: 1, paymentRefunded: 5000, invoiceRefunded: 5000 });
  });
});

// ── 2. Expense receipts take any stored file ─────────────────────────────────────────────────────

describe("expense receipts", () => {
  it("never take another company's stored file by its id: not to read it, not to delete it", async () => {
    // Scenario: Mallory (Owner of another company) calls expenses.addReceipts with the storage ids of Alpha's
    // signed contract (a PDF) and of an Alpha agreement file in Markdown. addReceipts only checks that no
    // expense receipt already uses the id (expenses.ts:278), not the shared fresh-upload check every other
    // upload path uses (convex/lib/uploads.ts freshUpload; P3-022, P4-034, P4-062).
    // Expected: both refused; Alpha's files untouched and unreadable from Mallory's company.
    // Before the repair: the PDF becomes Mallory's receipt and expenses.expense returns a URL to Alpha's contract (and it is
    // sent to the receipt reader); the Markdown file, "not a receipt type", is deleted from Alpha's storage.
    const t = start();
    const alpha = await company(t, "owner-a", "Alpha Cleaning");
    const mallory = await company(t, "mallory", "Mallory Cleaning");
    const contract = await t.run((ctx) => ctx.storage.store(new Blob([new TextEncoder().encode("%PDF-1.4 Signed service agreement, Dana Whitfield")], { type: "application/pdf" })));
    const notes = await t.run((ctx) => ctx.storage.store(new Blob([new TextEncoder().encode("# Employment agreement for Rosa")], { type: "text/markdown" })));
    await t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === alpha.companyId)!;
      for (const [storageId, name, contentType] of [[contract, "signed-contract.pdf", "application/pdf"], [notes, "employment.md", "text/markdown"]] as const) {
        await ctx.db.insert("agreementFiles", { companyId: alpha.companyId, storageId, name, contentType, size: 40, classification: "agreement", access: "restricted", extraction: { state: "read" }, scan: "not_scanned", uploadedBy: owner._id, createdAt: Date.now() });
      }
    });

    const { results } = await mallory.as.mutation(api.expenses.addReceipts, {
      companyId: mallory.companyId,
      files: [
        { storageId: contract, name: "receipt.pdf" },
        { storageId: notes, name: "receipt.md" },
      ],
    });
    await settle(t);

    let leakedUrl: string | null = null;
    if (results[0].expenseId) leakedUrl = (await mallory.as.query(api.expenses.expense, { companyId: mallory.companyId, expenseId: results[0].expenseId })).receipt?.url ?? null;
    const notesStillThere = await t.run(async (ctx) => (await ctx.storage.get(notes)) !== null);
    expect({ leakedUrl, notesStillThere }).toEqual({ leakedUrl: null, notesStillThere: true });
  });
});

// ── 3. A Stripe payment being checked survives "one unfinished payment at a time" ────────────────

describe("a card payment whose start was unclear", () => {
  it("is closed when the customer starts again in a second tab, so the balance can't be paid twice", async () => {
    // Scenario: the customer presses Pay; Stripe creates the payment intent but the answer is lost, so the payment is
    // "checking". The customer presses Pay again in a second tab. pay.start calls cancelStartedPayments "so a second
    // tab can't take the same balance twice" (pay.ts:156), but that skips a Stripe payment in "checking"
    // (finance.ts:1061-1064; Square's "checking" attempts are closed). The retry then replays Stripe's answer and the
    // first payment becomes payable again, with its client secret.
    // Expected: one payable payment (the first is canceled, its intent canceled at Stripe).
    // Before the repair: two live payment intents for the same $240, both handed to the pay page.
    const s = await withVisit(start(), "owner-a", "Alpha Cleaning");
    await connectStripe(s);
    const { invoiceId, token } = await issued(s);
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    const first = (await s.t.mutation(api.pay.start, { token, amountCents: 24000, clientKey: key("tab-1") })).paymentId!;
    await runDue(s.t);
    expect((await row(s.t, first))!.status).toBe("checking");

    const second = (await s.t.mutation(api.pay.start, { token, amountCents: 24000, clientKey: key("tab-2") })).paymentId!;
    await settle(s.t);

    const payable = [];
    for (const paymentId of [first, second]) if ((await s.t.query(api.pay.attempt, { token, paymentId }))?.clientSecret) payable.push(paymentId);
    const openAtStripe = [...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method");
    // What that allows: both tabs complete, and the customer is charged $480 for a $240 invoice.
    for (const pi of openAtStripe) stripe.settle(pi.id, "succeeded");
    for (const paymentId of [first, second]) await s.t.mutation(api.pay.returned, { token, paymentId });
    await settle(s.t);
    const invoice = (await row(s.t, invoiceId))!;
    expect({ payable: payable.length, openAtStripe: openAtStripe.length, paidCents: invoice.totals.paidCents }).toEqual({ payable: 1, openAtStripe: 1, paidCents: 24000 });
  });
});

// ── 4. Square refunds of earlier payments after reconnecting ─────────────────────────────────────

describe("a Square payment taken before Square was disconnected and connected again", () => {
  it("can still be refunded once the same Square account is connected again", async () => {
    // Scenario: a $240 invoice was paid through Square. The Owner disconnects Square, later connects the same
    // Square account again (a new connection row) and refunds $40 of the earlier payment. The refund preview raises
    // no problem, but sendRefund asks for access with the payment's old, disconnected connection
    // (financeSquarePay.ts:359 squareAccess(found.square.connectionId)) and fails it.
    // Expected: "Refunds of earlier payments still go back through the provider that took them" (finance.ts:746),
    // so the refund goes to Square through the company's live connection to that same account.
    // Before the repair: the refund fails with "Square needs to be reconnected before this refund can be sent", though Square
    // shows as connected and ready.
    const { s, invoiceId, paymentId, squarePaymentId } = await paidThroughSquare();
    const preview = (await s.as.query(api.financeSquare.disconnectPreview, { companyId: s.companyId }))!;
    expect(preview.blocked).toBeNull();
    await s.as.mutation(api.financeSquare.disconnect, { companyId: s.companyId, bindsTo: preview.bindsTo });
    await settle(s.t);
    expect(await connectSquare(s)).toEqual({ result: "connected" });
    expect((await s.as.query(api.financeSquare.status, { companyId: s.companyId })).state).toBe("ready");

    const { refundId } = await refund(s, paymentId, 4000, 2);
    await settle(s.t);
    const after = (await row(s.t, refundId))!;
    expect({ status: after.status, problem: after.problem ?? null, refundedAtSquare: square.state.payments.get(squarePaymentId)!.refunded, invoiceRefunded: (await row(s.t, invoiceId))!.totals.refundedCents }).toEqual({ status: "succeeded", problem: null, refundedAtSquare: 4000, invoiceRefunded: 4000 });
  });
});

// ── 5. The Stripe sweep reads every provider's rows, then drops Square's ─────────────────────────

describe("the Stripe reconciliation sweep", () => {
  it("stops a customer's abandoned card payment after a day, whatever other companies' Square checkouts are stuck", async () => {
    // Scenario: another company lost access to Square and then disconnected; its unfinished checkouts can no longer
    // be closed (financeSquarePay.ts:316 and :747 leave them "awaiting_customer", their updatedAt never moves) and
    // stay at the head of the shared by_status_updated index. Fifty of them exist. Alpha's customer starts a card
    // payment through Stripe and abandons it. financeStripe.reconcile takes the 50 oldest "awaiting_customer"
    // payments of every provider and only then keeps Stripe's (financeStripe.ts:742-748).
    // Expected: "Every few minutes: … stop payments customers abandoned" (financeStripe.ts:737), so a day later
    // Alpha's payment is canceled at Stripe. The same take-then-filter starves processing/checking payments and
    // in-flight refunds.
    // Before the repair: the 50 Square rows fill the read, Alpha's payment is never seen and stays open.
    const t = start();
    const old = NOW - 10 * 24 * HOUR;
    const other = await withVisit(t, "owner-b", "Beta Cleaning");
    const { invoiceId: betaInvoice } = await issued(other);
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === other.companyId)!;
      const connectionId = await ctx.db.insert("squareConnections", { companyId: other.companyId, environment: "sandbox", status: "disconnected", merchantId: "MERCHANT-B", sealedAccessToken: "", sealedRefreshToken: "", accessExpiresAt: old, tokenVersion: 1, scopes: [], connectedBy: member._id, confirmedAt: old, disconnectedAt: old, openLinksAtLoss: 50, createdAt: old, updatedAt: old });
      for (let i = 0; i < 50; i += 1) {
        await ctx.db.insert("payments", { companyId: other.companyId, invoiceId: betaInvoice, customerId: other.place.customerId, amountCents: 24000, method: "card", source: "square", status: "awaiting_customer", clientKey: `stuck-${i}-000000`, square: { connectionId, environment: "sandbox", merchantId: "MERCHANT-B", locationId: "LOC-B", linkId: `LNK-B-${i}`, orderId: `ORD-B-${i}`, returnUrl: "https://link.selestial.test/c/pay/x", checkoutUrl: `https://square.link/u/LNK-B-${i}`, createTries: 1 }, refundedCents: 0, createdAt: old + i, updatedAt: old + i });
      }
    });

    const alpha = await withVisit(t, "owner-a", "Alpha Cleaning");
    await connectStripe(alpha);
    const { token } = await issued(alpha);
    const paymentId = (await t.mutation(api.pay.start, { token, amountCents: 24000, clientKey: key("abandoned") })).paymentId!;
    await settle(t);
    expect((await row(t, paymentId))!.status).toBe("awaiting_customer");

    vi.setSystemTime(NOW + 25 * HOUR);
    await t.mutation(internal.financeStripe.reconcile, {});
    await settle(t);
    const intent = stripe.intentsFor(paymentId)[0];
    const withStuckSquareRows = { status: (await row(t, paymentId))!.status, atStripe: intent.status };
    // Control: with the stuck Square rows gone, the very same sweep stops it.
    await t.run(async (ctx) => {
      for (const p of await ctx.db.query("payments").collect()) if (p.source === "square") await ctx.db.delete(p._id);
    });
    await t.mutation(internal.financeStripe.reconcile, {});
    await settle(t);
    const withoutThem = { status: (await row(t, paymentId))!.status, atStripe: stripe.intentsFor(paymentId)[0].status };
    expect({ withStuckSquareRows, withoutThem }).toEqual({ withStuckSquareRows: { status: "canceled", atStripe: "canceled" }, withoutThem: { status: "canceled", atStripe: "canceled" } });
  });
});

// ── 6. Statement import adds a purchase that is already there ────────────────────────────────────

describe("statement import with two identical purchases already added", () => {
  it("ties each statement row to its own expense instead of adding one of them again", async () => {
    // Scenario: two separate $50 Home Depot purchases on Feb 26 are already recorded (the Owner said the second is not
    // a repeat). The card statement shows both charges. previewRows asks findRepeat for "the" match, which always
    // returns the same first candidate (lib/finance/expenses.ts:75); the second row finds it already claimed and is
    // added as new (expenses.ts:692-700).
    // Expected: "Statement rows that match an expense already added … are tied to it, not added again"
    // (docs/finance/00-plan.md, Expenses): matched 2, added 0, still two $50 expenses.
    // Before the repair: matched 1, added 1, and a third $50 Home Depot expense waits in To review.
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const one = await as.mutation(api.expenses.addExpense, { companyId, ...blank, vendor: "Home Depot", spentOn: "2027-02-26", amountCents: 5000, categoryId: "supplies", paidWith: "business_card", record: true, clientKey: key("hd-1") });
    expect(one.recorded).toBe(true);
    const two = await as.mutation(api.expenses.addExpense, { companyId, ...blank, vendor: "Home Depot", spentOn: "2027-02-26", amountCents: 5000, categoryId: "supplies", paidWith: "business_card", record: true, clientKey: key("hd-2") });
    expect(two.repeatOf).toBe(one.expenseId);
    const draft = await as.query(api.expenses.expense, { companyId, expenseId: two.expenseId });
    expect(await as.mutation(api.expenses.saveExpense, { companyId, expenseId: two.expenseId, revision: draft.revision, ...blank, vendor: "Home Depot", spentOn: "2027-02-26", amountCents: 5000, categoryId: "supplies", paidWith: "business_card", record: true, notARepeat: true })).toMatchObject({ ok: true });

    const rows = [
      { on: "2027-02-26", description: "HOME DEPOT #4521 AUSTIN TX", amountCents: 5000, moneyIn: false },
      { on: "2027-02-26", description: "HOME DEPOT #4521 AUSTIN TX", amountCents: 5000, moneyIn: false },
    ];
    const result = await as.mutation(api.expenses.importStatement, { companyId, name: "Chase Feb.csv", paidWith: "business_card", paidWithNote: null, rows, clientKey: key("import-1") });
    const fifty = (await t.run(async (ctx) => ctx.db.query("expenses").collect())).filter((e) => e.status !== "void" && e.amountCents === 5000);
    expect({ matched: result.matched, added: result.added, expenses: fifty.length }).toEqual({ matched: 2, added: 0, expenses: 2 });
  });
});

// ── 7. A receipt read above the $100,000 limit is filed by a rule ────────────────────────────────

describe("a receipt read with an amount a person couldn't enter", () => {
  it("waits for the Owner instead of being filed by a rule", async () => {
    // Scenario: the Owner's rule files Home Depot receipts on its own. The reader reads a $1,250.00 receipt as
    // 125000 (a lost decimal point) and marks it clear. expenseReading.done copies any positive total
    // (expenseReading.ts:121) with no upper limit, and the rule records it.
    // Expected: a person can't enter more than $100,000 ("Enter the amount paid, more than $0 and up to $100,000.",
    // expenses.ts:338, MAX_AMOUNT); a misread above that waits for review, as a misread future date does (P3-029).
    // Before the repair: a $125,000 expense is recorded by the rule and counted in the period's spending.
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.expenses.saveRule, { companyId, ruleId: null, vendorContains: "Home Depot", categoryId: "supplies", paidWith: "business_card", autoFile: true, active: true });
    readings = [{ isReceipt: true, vendor: clear("The Home Depot #4521"), date: clear("2027-02-27"), total: clear(125000), tax: clear(95.3), paidWith: clear("Visa ending 4242"), items: "Floor machine rental", category: { name: "Supplies", why: "Supplies." } }];
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 7, 7, 7, 7, 7, 7, 7, 7, 7]);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([jpeg as BlobPart], { type: "image/jpeg" })));
    const { results } = await as.mutation(api.expenses.addReceipts, { companyId, files: [{ storageId, name: "receipt.jpg" }] });
    await settle(t);
    const e = await as.query(api.expenses.expense, { companyId, expenseId: results[0].expenseId! });
    const spent = (await as.query(api.expenses.overview, { companyId, period: "last_90_days", filter: "all" })).totals.spentCents;
    expect({ status: e.status, spentCents: spent }).toEqual({ status: "to_review", spentCents: 0 });
  });
});
