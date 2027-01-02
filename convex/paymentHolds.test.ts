/**
 * @vitest-environment edge-runtime
 *
 * Payment Protection on the $300 cleaning (docs/finance/payment-protection.md): $75 today, $225 held 48 hours before arrival,
 * collected once after the review. What Selestial's ledger says and what the provider's books say are read apart and compared.
 * Stripe is a stand-in, the clock is the test's, and nothing leaves the machine. Stripe itself: tests/sandbox/holds.sandbox.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW } from "../tests/harness";
import { agreeHold, bookOnFile, bookProtected, finishVisit, HOLD, HOUR, moneyOf, payDeposit, PROTECT_ENV, QUARTER, shop300, startDeposit, toCheckout, type Protected } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import { amountRequested } from "./lib/finance/invoiceState";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 60_000 });
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

const due = (b: Protected) => b.startsAt - 48 * HOUR;
const holdsAsked = () => stripe.state.calls.filter((call) => call.method === "POST" && call.path === "/v1/payment_intents").length;
const captures = () => stripe.state.calls.filter((call) => call.path.endsWith("/capture")).length;
const tasks = async (b: Protected) => (await b.records()).tasks.filter((task) => task.key?.startsWith("hold:") && task.status === "open");
const notices = async (b: Protected) => (await b.records()).messages.filter((m) => m.purpose === "payment_protection").map((m) => m.dedupeKey.split(":").at(-1));
const cash = (b: Protected, amountCents: number, key: string) => b.c.as.mutation(api.finance.recordPayment, { companyId: b.c.companyId, invoiceId: b.invoiceId, amountCents, method: "cash", receivedOn: new Date().toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: key });
const credit = async (b: Protected, amountCents: number) => {
  const preview = await b.c.as.query(api.finance.creditPreview, { companyId: b.c.companyId, invoiceId: b.invoiceId, amountCents });
  await b.c.as.mutation(api.finance.addCredit, { companyId: b.c.companyId, invoiceId: b.invoiceId, amountCents, reason: "Agreed with the customer.", bindsTo: preview.bindsTo });
};

describe("T02: $300, $75 today, $225 held, collected once after the review", () => {
  it("says the same thing in the ledger and at the provider at every step, whatever is repeated", async () => {
    const b = await bookProtected(stripe);
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 0 } });
    expect(await b.hold()).toMatchObject({ state: "scheduled", dueAt: due(b), attempts: 0 });
    expect(await b.invoice()).toMatchObject({ protection: { stage: "scheduled" } });

    // A minute early nothing is asked of the bank.
    await b.to(due(b) - 60_000);
    expect(await b.hold()).toMatchObject({ state: "scheduled" });
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized", authorizedCents: 22500, capturableCents: 22500, attempts: 1, captureBefore: expect.any(Number) });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 22500 } });
    const ready = await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId });
    expect(ready).toMatchObject({ label: "Payment protected", protected: true, needsDecision: false });

    // The crew says it is done: that alone collects nothing.
    await b.to(b.startsAt + 1000);
    await b.t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
    await b.soon();
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 22500 } });

    await finishVisit(b);
    for (let i = 0; i < 3; i += 1) await b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
    await b.soon();
    const done = { paid: 30000, owed: 0, atStripe: { taken: 30000, reserved: 0 } };
    expect(await moneyOf(b, stripe)).toEqual(done);

    // Asked again every way there is, the figures don't move.
    const hold = (await b.hold())!;
    for (let i = 0; i < 5; i += 1) {
      await b.t.action(internal.paymentHolds.check, { holdId: hold._id });
      await b.t.mutation(internal.paymentHolds.lookAt, { holdId: hold._id });
      await b.t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
      await b.t.mutation(internal.financeStripe.reconcile, {});
      await b.soon();
    }
    expect(await moneyOf(b, stripe)).toEqual(done);
    expect(captures()).toBe(1);
    const got = await b.records();
    expect(got.invoices).toHaveLength(1);
    expect(got.invoices[0]).toMatchObject({ _id: b.invoiceId, status: "paid" });
    expect(got.invoices[0]!.protection).toBeUndefined();
    expect(got.payments.filter((p) => p.status === "succeeded").map((p) => p.amountCents).sort()).toEqual([22500, 7500].sort());
    expect((await notices(b)).filter((n) => n === "collected")).toHaveLength(1);
    expect(await tasks(b)).toEqual([]);
  });

  it("shows a hold as a hold and never as money, to the Owner, the customer and the pay page", async () => {
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    const drawer = await b.c.as.query(api.finance.invoice, { companyId: b.c.companyId, invoiceId: b.invoiceId });
    expect(drawer).toMatchObject({ state: "deposit_paid", requestedCents: 0, totals: { paidCents: 7500, balanceCents: 22500 }, hold: { heldCents: 22500, owedCents: 22500, protected: true, actions: ["release", "check"] } });
    const page = await see(b.t, b.token);
    expect(page.confirmation.hold).toMatchObject({ kind: "held", title: "$225.00 is held on Visa ending 4242", heldCents: 22500, payUrl: null });
    expect(page.confirmation.money).toMatchObject({ paidCents: 7500, leftCents: 22500, askedCents: 0 });
    const token = (await b.t.run(async (ctx) => payToken((await ctx.db.get(b.invoiceId))!)))!;
    expect(await b.t.query(api.pay.view, { token })).toMatchObject({ requestedCents: 0, canPayByCard: false });
    await expect(b.t.mutation(api.pay.start, { token, amountCents: 22500, clientKey: "pay-link-0001" })).rejects.toThrow("nothing to pay now");
    await expect(b.c.as.mutation(api.finance.requestBalance, { companyId: b.c.companyId, invoiceId: b.invoiceId, dueDate: null })).rejects.toThrow("release the hold");
  });
});

describe("T03: other amounts", () => {
  it("holds a fixed deposit's rest, and only what a credit leaves", async () => {
    const fixed = await bookProtected(stripe, { policy: { kind: "deposit_fixed", cents: 10000, percent: undefined } });
    await credit(fixed, 5000);
    await fixed.to(due(fixed) + 1000);
    expect(await fixed.hold()).toMatchObject({ state: "authorized", authorizedCents: 15000 });
  });

  it("offers no hold on a full prepayment, and holds nothing once nothing is owed", async () => {
    const { t, c } = await shop300(stripe, { id: "all", label: "All", kind: "full", balanceTerms: "" }, { holds: true });
    expect((await see(t, await toCheckout(t, c, 8))).hold).toBeNull();
    const b = await bookProtected(fresh());
    await cash(b, 22500, "cash-all-0001");
    await b.soon();
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "not_needed" });
    expect(stripe.holdBooks()).toEqual({ reserved: [], taken: [], released: 0 });
    expect(await b.invoice()).toMatchObject({ status: "paid" });
  });

  it("saves a card with nothing paid today, then holds the whole amount", async () => {
    const b = await bookOnFile(stripe);
    expect(await moneyOf(b, stripe)).toEqual({ paid: 0, owed: 30000, atStripe: { taken: 0, reserved: 0 } });
    // Nobody is asked to pay what a hold will collect.
    expect(amountRequested(await b.invoice())).toBe(0);
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized", authorizedCents: 30000 });
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await moneyOf(b, stripe)).toEqual({ paid: 30000, owed: 0, atStripe: { taken: 30000, reserved: 0 } });
  });
});

/** Another bank for another company in the same test. */
function fresh() {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  return stripe;
}

describe("T04: only with the customer's own permission", () => {
  it("lets them pay only by card once they agree to a hold, and by anything the company takes when they don't", async () => {
    const made: URLSearchParams[] = [];
    setStripeTransportForTests(async (input, init) => {
      if (init?.method === "POST" && new URL(String(input)).pathname === "/v1/payment_intents") made.push(new URLSearchParams(String(init.body)));
      return stripe.fetch(input, init);
    });
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, { holds: true });
    const token = await toCheckout(t, c, 8);
    await startDeposit(t, token);
    await agreeHold(t, token);
    await startDeposit(t, token);
    // A wallet or a loan can't be held 48 hours before a visit: agreed to, today's payment has to leave a card behind.
    expect(made.map((form) => [form.get("automatic_payment_methods[enabled]"), form.get("payment_method_types[0]"), form.get("setup_future_usage")])).toEqual([["true", null, null], [null, "card", "off_session"]]);
  });

  it("asks nothing of a card when the box is left empty, and never when it can't be read again word for word", async () => {
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, { holds: true });
    const token = await toCheckout(t, c, 8);
    const offer = (await see(t, token)).hold!;
    expect(offer).toMatchObject({ accepted: false, capCents: 22500, paidNowCents: 7500, declined: "pay_link" });
    expect(offer.words).toContain("Pay $75.00 today. I authorize Alpha Cleaning to save my card and place a temporary hold of up to $225.00 about 48 hours before my cleaning.");
    expect(offer.words).toContain("I can withdraw permission before collection and arrange another payment method.");
    await expect(t.mutation(api.bookingSessions.agreeHold, { token, allow: true, hash: "0".repeat(64) })).rejects.toThrow("changed");
    await payDeposit(stripe, t, await startDeposit(t, token));
    expect(await t.run((ctx) => ctx.db.query("paymentHolds").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect())).toEqual([]);
    expect((await see(t, token)).status).toBe("confirmed");
  });

  it("drops the tick when the price or the Owner's terms change, and takes no payment on the old ones", async () => {
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: HOLD }, { holds: true });
    const token = await toCheckout(t, c, 8);
    await agreeHold(t, token);
    await saveRules(c, { paymentPolicies: [{ ...QUARTER, hold: { ...HOLD, leadHours: 24 } }] });
    const answer = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-changed-01" });
    expect(answer).toMatchObject({ refused: expect.stringContaining("terms of the card hold changed") });
    expect((await see(t, token)).hold).toMatchObject({ accepted: false, leadHours: 24 });
  });

  it("lets the hold go when the customer takes their permission back, and doesn't undo what was collected", async () => {
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    await b.t.mutation(api.bookingSessions.stopCard, { token: b.token });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "released" });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 0 } });
    // The finished visit is then asked for by link, and the saved card isn't charged instead.
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await moneyOf(b, stripe)).toMatchObject({ paid: 7500, owed: 22500, atStripe: { taken: 7500 } });
    expect(amountRequested(await b.invoice())).toBe(22500);
  });

  it("asks a company that needs a hold for another way instead of taking a deposit on other terms", async () => {
    const { t, c } = await shop300(stripe, { ...QUARTER, hold: { ...HOLD, declined: "ask_us" } }, { holds: true });
    const token = await toCheckout(t, c, 8);
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-needed-01" })).toMatchObject({ refused: expect.stringContaining("needs a card hold") });
    await t.mutation(api.bookingSessions.arrangePayment, { token, on: true });
    expect(await see(t, token)).toMatchObject({ request: true, arranging: true, hold: null });
    await t.mutation(api.bookingSessions.sendRequest, { token });
    expect(await see(t, token)).toMatchObject({ status: "requested" });
    expect(stripe.state.intents.size).toBe(0);
  });

  it("uses another card the customer saved for the hold still to come", async () => {
    const b = await bookProtected(stripe);
    const opened = await b.t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: "card-change-0001" });
    await b.soon();
    const form = (await b.t.run((ctx) => ctx.db.get((opened as { formId: never }).formId))) as unknown as { intentId: string; _id: never };
    stripe.saveCard(form.intentId, { brand: "mastercard", last4: "4444" });
    await b.t.mutation(api.bookingSessions.cardReturned, { token: b.token, formId: form._id });
    await b.soon();
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "authorized", methodLabel: "Mastercard ending 4444" });
  });
});

describe("T06: when the bank says no", () => {
  it("tries a temporary decline again at 24 and 6 hours, three times in all, with one task and one notice", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = [{ decline: "insufficient_funds" }, { decline: "insufficient_funds" }, { decline: "insufficient_funds" }];
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required", attempts: 1, refusal: "temporary", dueAt: b.startsAt - 24 * HOUR });
    expect(await tasks(b)).toHaveLength(1);
    await b.to(b.startsAt - 24 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required", attempts: 2, dueAt: b.startsAt - 6 * HOUR });
    await b.to(b.startsAt - 6 * HOUR + 1000);
    expect(await b.hold()).toMatchObject({ state: "failed", attempts: 3 });
    await b.to(b.startsAt + HOUR);
    const deposit = 1;
    expect(holdsAsked()).toBe(deposit + 3);
    expect(await tasks(b)).toHaveLength(1);
    expect((await notices(b)).filter((n) => n === "action_required")).toHaveLength(1);
    // The visit, its crew and the deposit stay as they were.
    const got = await b.records();
    expect(got.jobs[0]).toMatchObject({ status: "scheduled" });
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 0 } });
    expect(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId })).toMatchObject({ label: "Not protected", needsDecision: true });
  });

  it("never tries a hard decline again by itself, and holds a new card the customer gives", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = [{ decline: "stolen_card", advice: "do_not_try_again" }];
    await b.to(due(b) + 1000);
    expect(await b.hold()).toMatchObject({ state: "action_required", refusal: "card" });
    await b.to(b.startsAt - 20 * HOUR);
    expect(holdsAsked()).toBe(2);
    // On their own page they approve it with another card.
    const opened = (await b.t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: "card-new-0001" })) as { formId: never };
    await b.soon();
    const form = (await b.t.query(api.bookingSessions.cardForm, { token: b.token, formId: opened.formId }))!;
    expect(form).toMatchObject({ kind: "approve", clientSecret: expect.stringContaining("_secret_") });
    stripe.approveHold(form.clientSecret!.split("_secret_")[0]!, true, { last4: "1881" });
    await b.t.mutation(api.bookingSessions.cardReturned, { token: b.token, formId: opened.formId });
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 2, methodLabel: "Visa ending 1881" });
    expect(await tasks(b)).toEqual([]);
    expect(await moneyOf(b, stripe)).toEqual({ paid: 7500, owed: 22500, atStripe: { taken: 7500, reserved: 22500 } });
  });

  it("brings a bank that wants the customer to the customer, and ends an approval nobody finished", async () => {
    const b = await bookProtected(stripe);
    stripe.state.holds.answers = ["authentication_required"];
    await b.to(due(b) + 1000);
    expect((await see(b.t, b.token)).confirmation.hold).toMatchObject({ kind: "attention", action: "approve", body: expect.stringContaining("approve the temporary hold yourself") });
    const opened = (await b.t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: "card-auth-0001" })) as { formId: never };
    // A second tab finds the same form, not a second hold.
    const again = (await b.t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: "card-auth-0002" })) as { formId: never };
    expect(again.formId).toBe(opened.formId);
    await b.soon();
    expect((await b.hold())!.state).toBe("authorizing");
    // The page goes on offering it, after a reload too, and doesn't say the bank is deciding.
    expect((await see(b.t, b.token)).confirmation.hold).toMatchObject({ kind: "attention", title: "Approve the temporary hold", action: "approve", actionLabel: "Approve the hold" });
    await b.to(Date.now() + 40 * 60_000);
    expect(await b.hold()).toMatchObject({ state: "action_required", attempts: 2 });
    expect(stripe.holdBooks().reserved).toEqual([]);
  });

  it("tries once on short notice and then asks a person", async () => {
    const b = await bookProtected(stripe, { day: 0 });
    // Booked inside the lead time: placed as soon as the booking was confirmed.
    expect(b.startsAt - NOW).toBeLessThan(48 * HOUR);
    expect(await b.hold()).toMatchObject({ state: "authorized", attempts: 1 });
    const second = await (async () => {
      const bank = fresh();
      bank.state.holds.answers = [{ decline: "insufficient_funds" }];
      return bookProtected(bank, { day: 0 });
    })();
    expect(await second.hold()).toMatchObject({ state: "action_required", attempts: 1 });
    expect((await tasks(second))[0]!.dueAt! - Date.now()).toBeLessThanOrEqual(24 * HOUR);
  });
});

describe("T08: another amount", () => {
  it("collects $185 after a $40 discount, and lets the rest go", async () => {
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    await credit(b, 4000);
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "authorized", capturableCents: 22500 });
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await moneyOf(b, stripe)).toEqual({ paid: 26000, owed: 0, atStripe: { taken: 26000, reserved: 0 } });
    expect(await b.hold()).toMatchObject({ state: "captured", capturedCents: 18500 });
  });

  it("never collects more than was agreed: the rest is asked for apart", async () => {
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    // $30 of the deposit goes back, so $255 is owed. Only $225 was agreed.
    const paid = (await b.records()).payments.find((p) => p.status === "succeeded")!;
    const preview = await b.c.as.query(api.finance.refundPreview, { companyId: b.c.companyId, paymentId: paid._id, amountCents: 3000, alsoCredit: false });
    await b.c.as.mutation(api.finance.requestRefund, { companyId: b.c.companyId, paymentId: paid._id, amountCents: 3000, reason: "A mistake in the deposit.", alsoCredit: false, bindsTo: preview.bindsTo, clientKey: "refund-extra-0001" });
    await b.soon();
    expect(await b.c.as.query(api.visitPayment.forJob, { companyId: b.c.companyId, jobId: b.jobId })).toMatchObject({ protected: false, label: "Partly held" });
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "captured", capturedCents: 22500 });
    expect((await b.invoice()).totals.balanceCents).toBe(3000);
    expect(amountRequested(await b.invoice())).toBe(3000);
  });

  it("holds nothing more once the balance was paid another way, and collects nothing on top", async () => {
    const b = await bookProtected(stripe);
    await b.to(due(b) + 1000);
    await cash(b, 22500, "cash-held-0001");
    await b.soon();
    expect(await b.hold()).toMatchObject({ state: "released" });
    await b.to(b.startsAt);
    await finishVisit(b);
    await b.soon();
    expect(await moneyOf(b, stripe)).toEqual({ paid: 30000, owed: 0, atStripe: { taken: 7500, reserved: 0 } });
    // A part of it only lowers what is collected.
    const part = await bookProtected(fresh());
    await part.to(due(part) + 1000);
    await cash(part, 5000, "cash-part-0001");
    await part.to(part.startsAt);
    await finishVisit(part);
    await part.soon();
    expect(await part.hold()).toMatchObject({ state: "captured", capturedCents: 17500 });
    expect((await part.invoice()).totals).toMatchObject({ paidCents: 30000, balanceCents: 0 });
  });
});
