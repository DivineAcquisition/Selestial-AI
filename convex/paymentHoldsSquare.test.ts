/**
 * @vitest-environment edge-runtime
 *
 * Payment Protection for a company that takes payments with Square (docs/finance/payment-protection.md, "Square"): the same $300
 * booking, decided by the same code, with Square's own card form, kept card and delayed payment. Square is a stand-in here;
 * tests/sandbox/squareHolds.sandbox.ts asks Square's own Sandbox.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV, choosePolicy, connectSquare, records, saveRules, see } from "../tests/bookingHarness";
import { fakeSquare } from "../tests/fakeSquare";
import { NOW, type T } from "../tests/harness";
import { flatSpec, shopWith } from "../tests/offerHarness";
import { agreeHold, booked, finishVisit, HOLD, HOUR, ON_FILE, PROTECT_ENV, QUARTER, settleAll, soon, toCheckout, type Protected } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { PaymentPolicy } from "./lib/booking/schema";
import { amountRequested } from "./lib/finance/invoiceState";
import { setSquareTransportForTests, signForTests, squareWebhookUrl } from "./lib/finance/square";

vi.setConfig({ testTimeout: 90_000 });
let square = fakeSquare();
const MERCHANT = "MERCHANT-SHOP";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  square = fakeSquare();
  setSquareTransportForTests(square.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setSquareTransportForTests(null);
});

const BACK = "https://link.selestial.test/b/alpha-clean/home-cleaning";
let keys = 0;
const source = (last4 = "4242") => `cnon:typed-${(keys += 1)}-${last4}`;
async function shop(policy: PaymentPolicy = { ...QUARTER, hold: HOLD }) {
  const { t, c } = await shopWith(flatSpec({ pricing: { ...flatSpec().pricing, amountCents: 30000 } as never }));
  await connectSquare(t, c, square, () => settleAll(t), MERCHANT);
  await choosePolicy(c, policy);
  await saveRules(c, { capabilities: { holds: true } });
  return { t, c };
}
async function start(t: T, token: string): Promise<Id<"payments">> {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `square-key-${(keys += 1)}-000`, returnTo: BACK });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
  return started.paymentId;
}
const press = (t: T, token: string, paymentId: Id<"payments">, card = source()) => t.mutation(api.bookingSessions.paySquareCard, { token, paymentId, source: card });
async function book(policy?: PaymentPolicy, day = 8) {
  const { t, c } = await shop(policy);
  const token = await toCheckout(t, c, day);
  await agreeHold(t, token);
  const paymentId = await start(t, token);
  await press(t, token, paymentId);
  await soon(t);
  return { ...(await booked(t, c, token)), paymentId };
}
const due = (b: Pick<Protected, "startsAt">) => b.startsAt - 48 * HOUR;
async function held() {
  const b = await book();
  await b.to(due(b) + 1000);
  expect(await b.hold()).toMatchObject({ state: "authorized", provider: "square" });
  return b;
}
const money = async (b: Awaited<ReturnType<typeof book>>) => {
  const { totals } = await b.invoice();
  const books = square.holdBooks(MERCHANT);
  const direct = [...square.state.payments.values()].filter((p) => p.until === undefined && p.status === "COMPLETED").reduce((sum, p) => sum + p.amount, 0);
  return { paid: totals.paidCents, owed: totals.balanceCents, atSquare: { taken: direct + books.taken.reduce((a, x) => a + x, 0), reserved: books.reserved.reduce((a, x) => a + x, 0) } };
};
const tasks = (b: Pick<Protected, "t">) => b.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.key?.startsWith("hold") && !["done", "cancelled"].includes(task.status)).map((task) => task.title));
/** $40 paid in cash meanwhile: less is owed than is held. */
async function cash(b: Awaited<ReturnType<typeof book>>) {
  const { recompute } = await import("./lib/finance/ledger");
  await b.t.run(async (ctx) => {
    const invoice = (await ctx.db.get(b.invoiceId))!;
    const now = Date.now();
    await ctx.db.insert("payments", { companyId: b.c.companyId, invoiceId: b.invoiceId, customerId: invoice.customerId, amountCents: 4000, method: "cash", source: "manual", status: "succeeded", clientKey: `cash-${b.invoiceId}`, refundedCents: 0, succeededAt: now, createdAt: now, updatedAt: now } as never);
    await recompute(ctx as never, b.invoiceId);
  });
  await b.soon();
  expect((await b.invoice()).totals.balanceCents).toBe(18500);
}
const asked = (pattern: RegExp) => square.callsTo(pattern).length;

describe("$300 with Square", () => {
  it("takes $75 and keeps the card in one press, holds $225, and collects it once after the review", async () => {
    const b = await book();
    expect(await money(b)).toEqual({ paid: 7500, owed: 22500, atSquare: { taken: 7500, reserved: 0 } });
    expect(await b.hold()).toMatchObject({ state: "scheduled", provider: "square", accountId: MERCHANT, methodLabel: "Visa ending 4242" });
    // The card came from the payment itself: one number typed, one payment, one kept card, and no checkout link.
    expect([asked(/^POST \/v2\/payments$/), asked(/^POST \/v2\/cards$/), asked(/payment-links$/)]).toEqual([1, 1, 0]);
    await b.to(due(b) - 60_000);
    expect((await money(b)).atSquare.reserved).toBe(0);
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized", capturableCents: 22500, attempts: 1, captureBefore: expect.any(Number) });
    expect(await money(b)).toEqual({ paid: 7500, owed: 22500, atSquare: { taken: 7500, reserved: 22500 } });
    expect(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId })).toMatchObject({ label: "Payment protected" });
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    const done = { paid: 30000, owed: 0, atSquare: { taken: 30000, reserved: 0 } };
    expect(await money(b)).toEqual(done);
    // Every way it can be asked again.
    const hold = (await b.hold())!;
    for (let i = 0; i < 5; i += 1) {
      await b.t.action(internal.paymentHolds.check, { holdId: hold._id });
      await b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
      await b.t.mutation(internal.financeSquarePay.reconcile, {});
      await b.soon();
    }
    expect(await money(b)).toEqual(done);
    expect(asked(/\/complete$/)).toBe(1);
    // An ordinary Square payment on the invoice, so its fee and any refund are found the usual way.
    const got = (await b.records()).payments.filter((p) => p.status === "succeeded");
    expect(got.map((p) => [p.source, p.amountCents]).sort()).toEqual([["square", 22500], ["square", 7500]]);
    expect(got.every((p) => p.square?.paymentId && p.square.feeCents)).toBe(true);
    expect(await tasks(b)).toEqual([]);
  });

  it("collects $185 when $40 less is owed, by lowering the hold first", async () => {
    const b = await held();
    await cash(b);
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    expect(square.holdBooks(MERCHANT)).toEqual({ reserved: [], taken: [18500], released: 0 });
    expect((await b.invoice())).toMatchObject({ status: "paid", totals: { balanceCents: 0 } });
    expect(asked(/^PUT \/v2\/payments/)).toBe(1);
  });

  it("asks a person when the card doesn't let Square lower it, and takes nothing meanwhile", async () => {
    const b = await held();
    square.state.holds.refuseLower = true;
    await cash(b);
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    expect(square.holdBooks(MERCHANT)).toMatchObject({ reserved: [22500], taken: [] });
    expect(await b.hold()).toMatchObject({ block: { reason: "collect_refused" } });
    expect(amountRequested(await b.invoice())).toBe(0);
    expect((await tasks(b)).join()).toContain("Square wouldn't collect it");
  });
});

describe("the card", () => {
  it("is kept with nothing paid today, and holds and collects the whole $300", async () => {
    const { t, c } = await shop({ ...ON_FILE, hold: HOLD });
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    const opened = (await t.mutation(api.bookingSessions.startCardForm, { token, clientKey: "square-form-0001" })) as { formId: Id<"cardForms"> };
    expect(await t.query(api.bookingSessions.cardForm, { token, formId: opened.formId })).toMatchObject({ status: "open", preparing: false, square: { sandbox: true, locationId: `${MERCHANT}-LOC1` } });
    // Declined once, then another card. Pressed twice, it is one card.
    await t.mutation(api.bookingSessions.cardEntered, { token, formId: opened.formId, source: "cnon:declined-0000" });
    await soon(t);
    expect(await t.query(api.bookingSessions.cardForm, { token, formId: opened.formId })).toMatchObject({ status: "open", saving: false, problem: expect.stringContaining("declined") });
    const card = source("1881");
    await Promise.all([t.mutation(api.bookingSessions.cardEntered, { token, formId: opened.formId, source: card }), t.mutation(api.bookingSessions.cardEntered, { token, formId: opened.formId, source: card })]);
    await soon(t);
    const b = await booked(t, c, token);
    expect([...square.state.cards.values()].filter((row) => row.enabled)).toHaveLength(1);
    expect([...square.state.payments.values()]).toEqual([]);
    await b.to(due(b) + 1000);
    expect(square.holdBooks(MERCHANT).reserved).toEqual([30000]);
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    expect(square.holdBooks(MERCHANT)).toEqual({ reserved: [], taken: [30000], released: 0 });
    // The one-time token isn't kept once Square answered.
    expect(JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("cardForms").collect(), await ctx.db.query("payments").collect(), await ctx.db.query("events").collect()]))).not.toContain("cnon:");
  });

  it("isn't charged when it is declined for the deposit, and another one books once", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    const paymentId = await start(t, token);
    await press(t, token, paymentId, "cnon:declined-0000");
    // Nothing else can start while Square is being asked.
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "another-tab-0001", returnTo: BACK })).toMatchObject({ refused: expect.stringContaining("being processed") });
    await soon(t);
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId })).toMatchObject({ status: "awaiting_customer", problem: expect.stringContaining("Nothing was charged"), squareForm: expect.anything() });
    expect((await see(t, token)).payment).toMatchObject({ state: "started" });
    await press(t, token, paymentId);
    await soon(t);
    const b = await booked(t, c, token);
    expect((await b.invoice()).totals.paidCents).toBe(7500);
    expect((await b.hold())?.state).toBe("scheduled");
    expect([...square.state.payments.values()].filter((p) => p.status === "COMPLETED")).toHaveLength(1);
  });

  it.each([["the payment", /^POST \/v2\/payments$/], ["the kept card", /^POST \/v2\/cards$/], ["the customer", /^POST \/v2\/customers$/]] as const)("pays once and books once when Square's answer about %s is lost", async (_what, path) => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    const paymentId = await start(t, token);
    square.lose({ path, when: "after" });
    await press(t, token, paymentId);
    await soon(t);
    vi.advanceTimersByTime(6_000);
    await soon(t);
    const b = await booked(t, c, token);
    expect((await b.invoice()).totals.paidCents).toBe(7500);
    expect([...square.state.payments.values()].filter((p) => p.status === "COMPLETED")).toHaveLength(1);
    expect(square.state.cards.size).toBe(1);
    expect((await b.hold())?.state).toBe("scheduled");
  });

  it("isn't asked for twice while Square is down for hours, and the booking is made when it is back", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    const paymentId = await start(t, token);
    // The first request went through, and nothing Square says arrives for two hours.
    square.state.losses.push({ path: /^POST \/v2\/payments$/, when: "after", times: 1 }, { path: /./, when: "before", times: 500 });
    await press(t, token, paymentId);
    await soon(t);
    for (let i = 0; i < 12; i += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      await soon(t);
      await t.mutation(internal.financeSquarePay.reconcile, {});
      await soon(t);
    }
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("processing");
    // One line of tries, not one more for each time it was looked at.
    const before = square.state.calls.length;
    vi.advanceTimersByTime(11 * 60_000);
    await soon(t);
    await t.mutation(internal.financeSquarePay.reconcile, {});
    await soon(t);
    expect(square.state.calls.length - before).toBeLessThanOrEqual(3);
    square.state.losses.length = 0;
    vi.advanceTimersByTime(11 * 60_000);
    await t.mutation(internal.financeSquarePay.reconcile, {});
    await soon(t);
    expect([...square.state.payments.values()].filter((p) => p.status === "COMPLETED")).toHaveLength(1);
    expect((await records(t, c.companyId)).invoices.find((i) => i.status !== "void")!.totals.paidCents).toBe(7500);
  });

  it("is replaced before the hold is due, and after the bank refused one", async () => {
    const b = await book();
    const change = async (last4: string) => {
      const opened = (await b.t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: `change-card-${last4}` })) as { formId: Id<"cardForms"> };
      await b.t.mutation(api.bookingSessions.cardEntered, { token: b.token, formId: opened.formId, source: source(last4) });
      await b.soon();
    };
    await change("5454");
    expect(await b.hold()).toMatchObject({ state: "scheduled", methodLabel: "Visa ending 5454" });
    square.state.holds.answers = ["CARD_DECLINED_VERIFICATION_REQUIRED"];
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required", refusal: "authentication", attempts: 1 });
    expect((await see(b.t, b.token)).confirmation.hold).toMatchObject({ kind: "attention", action: "card", actionLabel: "Use another card" });
    await change("0005");
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 2, methodLabel: "Visa ending 0005" });
    expect(square.holdBooks(MERCHANT).reserved).toEqual([22500]);
    expect(await tasks(b)).toEqual([]);
  });
});

describe("what can go wrong with Square", () => {
  it.each([["place", /^POST \/v2\/payments$/], ["lower", /^PUT \/v2\/payments/], ["collect", /\/complete$/], ["release", /\/cancel$/]] as const)("does it once when the answer to %s is lost", async (what, path) => {
    const b = await book();
    if (what === "place") square.lose({ path, when: "after" });
    await b.to(due(b) + 1000);
    if (what === "place") {
      expect(await b.hold()).toMatchObject({ state: "reconciliation_required" });
      vi.advanceTimersByTime(31_000);
      await b.soon();
    }
    expect(square.holdBooks(MERCHANT).reserved).toEqual([22500]);
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 1 });
    if (what === "place") return;
    square.lose({ path, when: "after" });
    if (what === "release") await b.c.as.mutation(api.jobs.cancel, { companyId: b.c.companyId, jobId: b.jobId, reason: "Called off." });
    else {
      if (what === "lower") await cash(b);
      await b.to(b.endsAt + HOUR);
      await finishVisit(b);
    }
    await b.soon();
    vi.advanceTimersByTime(31_000);
    await b.soon();
    expect(square.holdBooks(MERCHANT)).toEqual(what === "release" ? { reserved: [], taken: [], released: 1 } : { reserved: [], taken: [what === "lower" ? 18500 : 22500], released: 0 });
    expect(await b.hold()).toMatchObject({ state: what === "release" ? "released" : "captured" });
  });

  it("places one hold and collects once for a hundred requests at the same moment, and for a worker that stopped halfway", async () => {
    const b = await book();
    vi.setSystemTime(due(b) + 1000);
    const { _id: holdId } = (await b.hold())!;
    await Promise.all(Array.from({ length: 100 }, () => b.t.mutation(internal.paymentHolds.lookAt, { holdId })));
    // The first worker takes its turn and is never heard of again: only its lease is left.
    const operation = (await b.operations())[0]!;
    await b.t.mutation(internal.paymentHolds.begin, { operationId: operation._id, lease: operation.lease });
    await b.soon();
    for (let i = 0; i < 4; i += 1) {
      vi.advanceTimersByTime(2 * 60_000);
      await b.t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
      await b.soon();
    }
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 1 });
    expect(square.holdBooks(MERCHANT).reserved).toEqual([22500]);
    vi.setSystemTime(b.endsAt + HOUR);
    await finishVisit(b);
    await Promise.all(Array.from({ length: 100 }, (_, i) => (i % 2 ? b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId }) : b.c.as.mutation(api.financeAutopay.chargeNow, { companyId: b.c.companyId, invoiceId: b.invoiceId }))));
    await b.soon();
    expect(square.holdBooks(MERCHANT)).toEqual({ reserved: [], taken: [22500], released: 0 });
    expect((await b.invoice())).toMatchObject({ status: "paid", totals: { paidCents: 30000 } });
  });

  it("offers nothing until a connection made before this is connected again, and says so", async () => {
    square.state.scopes = square.state.scopes.filter((scope) => !scope.startsWith("CUSTOMERS"));
    const { t, c } = await shop();
    const rules = await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId });
    // Asked for only where this deployment places holds at all.
    const asks = async () => new URL((await c.as.mutation(api.financeSquare.startConnect, { companyId: c.companyId })).url).searchParams.get("scope")!;
    expect(await asks()).toContain("CUSTOMERS_WRITE");
    vi.stubEnv("PAYMENT_HOLDS", "");
    expect(await asks()).not.toContain("CUSTOMERS");
    expect(await c.as.query(api.financeSquare.status, { companyId: c.companyId })).toMatchObject({ needsCardPermission: false });
    vi.stubEnv("PAYMENT_HOLDS", "test");
    expect(await c.as.query(api.financeSquare.status, { companyId: c.companyId })).toMatchObject({ needsCardPermission: true });
    expect(rules.holds).toMatchObject({ ready: false, code: "reconnect", why: expect.stringContaining("Connect Square again") });
    const token = await toCheckout(t, c, 8);
    expect((await see(t, token)).hold).toBeNull();
    // Its payment links work as before.
    const paymentId = await start(t, token);
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId })).toMatchObject({ checkoutUrl: expect.stringContaining("square.link"), squareForm: null });
  });

  describe("what the office is asked to do names Square", () => {
    /** Everything the open task about the hold says. */
    const said = async (b: Pick<Protected, "t">) => {
      const open = await b.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.key?.startsWith("hold") && !["done", "cancelled"].includes(task.status)));
      expect(open).toHaveLength(1);
      const words = [open[0]!.title, open[0]!.nextAction, open[0]!.completionCondition].join(" | ");
      expect(words).not.toMatch(/Stripe|\$\{|undefined/);
      return words;
    };

    it("when the location can't take the hold", async () => {
      const b = await book();
      square.state.merchants.get(MERCHANT)!.locations[0]!.status = "INACTIVE";
      await b.to(due(b) + 1000);
      expect(await b.hold()).toMatchObject({ state: "action_required", refusal: "account" });
      expect(await said(b)).toContain("Check the Square connection in Revenue.");
    });

    it("when its answer stays missing", async () => {
      const b = await book();
      square.state.losses.push({ path: /\/v2\/payments/, when: "before", times: 500 });
      await b.to(due(b) + 1000);
      for (let i = 0; i < 12; i += 1) {
        vi.advanceTimersByTime(10 * 60_000);
        await b.t.mutation(internal.paymentHolds.sweep, { before: Date.now() });
        await b.soon();
      }
      expect(await b.hold()).toMatchObject({ state: "reconciliation_required" });
      const words = await said(b);
      expect(words).toContain("answer from Square is still missing");
      expect(words).toContain("Selestial asked Square to place a hold");
      expect(words).toContain("Look at the payment in Square");
    });

    it("when what it says doesn't match the visit", async () => {
      const b = await held();
      const hold = (await b.hold())!;
      square.state.payments.get(hold.intentId!)!.currency = "CAD";
      await b.t.action(internal.paymentHolds.check, { holdId: hold._id });
      await b.soon();
      expect(await b.hold()).toMatchObject({ state: "reconciliation_required" });
      const words = await said(b);
      expect(words).toContain("A card hold needs checking in Square");
      expect(words).toContain("The hold's state in Square is known");
    });
  });

  it("sends a customer who leaves the box empty to Square's checkout as before, and plans no hold", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c, 8);
    const paymentId = await start(t, token);
    const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(row.square).toMatchObject({ checkoutUrl: expect.any(String) });
    square.pay(row.square!.orderId!);
    await t.action(internal.financeSquarePay.syncPayment, { paymentId });
    await soon(t);
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("paymentHolds").collect())).toEqual([]);
  });

  it("isn't disconnected over a hold, and when Square ends access a person is told and nothing is tried elsewhere", async () => {
    const b = await held();
    expect(await b.c.as.query(api.financeSquare.disconnectPreview, { companyId: b.c.companyId })).toMatchObject({ blocked: expect.stringContaining("1 card hold is in place") });
    square.revoke(MERCHANT);
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    await b.soon();
    expect((await money(b)).paid).toBe(7500);
    expect((await tasks(b)).length).toBeGreaterThan(0);
    expect(amountRequested(await b.invoice())).toBe(0);
    // Connected again, the same hold is collected: once, on the same payment.
    square.state.merchants.get(MERCHANT)!.revoked = false;
    const { url } = await b.c.as.mutation(api.financeSquare.startConnect, { companyId: b.c.companyId });
    const back = await b.t.fetch(`/oauth/square/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=${encodeURIComponent(square.authorize(MERCHANT))}`);
    await b.c.as.mutation(api.financeSquare.confirmConnect, { companyId: b.c.companyId, token: new URL(back.headers.get("location")!).searchParams.get("t")! });
    await b.soon();
    await b.c.as.mutation(api.financeAutopay.chargeNow, { companyId: b.c.companyId, invoiceId: b.invoiceId });
    await b.soon();
    expect(await money(b)).toEqual({ paid: 30000, owed: 0, atSquare: { taken: 30000, reserved: 0 } });
  });

  it("reads a hold back when Square says it changed, a hundred times, and only for its own business", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    await b.to(b.endsAt + HOUR);
    await finishVisit(b);
    await b.soon();
    const say = async (id: string, merchant: string) => {
      const body = JSON.stringify({ event_id: id, type: "payment.updated", merchant_id: merchant, data: { type: "payment", id: hold.intentId } });
      return b.t.fetch("/webhooks/square", { method: "POST", body, headers: { "x-square-hmacsha256-signature": await signForTests(BOOKING_ENV.SQUARE_WEBHOOK_SIGNATURE_KEY!, squareWebhookUrl()!, body) } });
    };
    for (let i = 0; i < 100; i += 1) await say(`sq-${i % 7}`, MERCHANT);
    await say("sq-other", "MERCHANT-ELSEWHERE");
    await b.soon();
    expect(await money(b)).toEqual({ paid: 30000, owed: 0, atSquare: { taken: 30000, reserved: 0 } });
    expect((await b.records()).payments.filter((p) => p.status === "succeeded")).toHaveLength(2);
  });

  it("lets it end when nobody reviews the visit, and never collects to beat the clock", async () => {
    const b = await held();
    const hold = (await b.hold())!;
    await b.to(hold.captureBefore! + 60_000);
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "expired" });
    expect(square.holdBooks(MERCHANT)).toEqual({ reserved: [], taken: [], released: 1 });
    expect((await money(b)).paid).toBe(7500);
  });
});
