/**
 * @vitest-environment edge-runtime
 *
 * Collecting the rest of a booking (docs/booking/00-architecture.md, section 13): only with the customer's own box ticked
 * beside exact words, only after a person reviewed the finished visit, only for what is still owed then, and once,
 * whatever else is going on: a second completion, a payment recorded by hand, a pay link open at the same moment, a lost
 * answer from Stripe or a notice that never came. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, giveDetails, records, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, flatSpec, HALF, openDay, pairShop, secondDaysOpen, shopWith, toCalendar, toPair } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { amountRequested } from "./lib/finance/invoiceState";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const HOUR = 60 * 60_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const soon = async (t: T) => {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
let stripe = fakeStripe();
let keys = 0;
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ACTION_LINK_SECRET: "a".repeat(40) })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

const OFFER = { ...HALF, offerAutopay: true };
type Shop = Awaited<ReturnType<typeof shopWith>>["c"];
/** Each company here is a backend of its own, so it gets a bank of its own too. */
function bank() {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
}
async function shop(): Promise<{ t: T; c: Shop }> {
  bank();
  const { t, c } = await shopWith(flatSpec());
  await connectStripe(c, stripe, () => settle(t));
  await choosePolicy(c, OFFER);
  await saveRules(c, { capabilities: { auto_balance: true } });
  return { t, c };
}
/** To the payment, with the box ticked or left empty. Answers with the first payment's id. */
async function checkout(t: T, c: Shop, allow: boolean, token?: string): Promise<{ token: string; paymentId: Id<"payments"> }> {
  const at = token ?? (await toCalendar(t, c));
  if (!token) {
    await chooseOn(t, at, await openDay(t, at, 1));
    await accept(t, at);
    await giveDetails(t, at);
  }
  if (allow) await t.mutation(api.bookingSessions.allowAutopay, { token: at, allow: true, hash: (await see(t, at)).autopay!.hash });
  const started = await t.mutation(api.bookingSessions.startPayment, { token: at, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
  return { token: at, paymentId: started.paymentId };
}
async function pay(t: T, paymentId: Id<"payments">) {
  const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
}
/** The crew reported it done; the Owner reviews and closes it. */
async function finish(t: T, c: Shop, jobId: Id<"jobs">, review = true) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  if (review) await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  else await c.as.mutation(api.jobs.closeWithoutReview, { companyId: c.companyId, jobId, reason: "The crew's phone was off all day." });
}
const money = async (t: T, c: Shop) => {
  const got = await records(t, c.companyId);
  return { invoice: got.invoices.find((i) => i.status !== "void")!, automatic: got.payments.filter((p) => p.automatic), jobs: got.jobs, tasks: got.tasks.filter((x) => x.key?.startsWith("autopay:")) };
};
const permission = (t: T) => t.run((ctx) => ctx.db.query("paymentAuthorizations").collect());
/** Charges Stripe actually took on the company's account. */
const taken = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").map((pi) => pi.amount);

describe("permission", () => {
  it("is its own box with exact words, and a deposit alone is never it", async () => {
    const { t, c } = await shop();
    const { token, paymentId } = await checkout(t, c, false);
    expect((await see(t, token)).autopay).toMatchObject({ accepted: false, words: expect.stringMatching(/^I allow Alpha Cleaning to save the card .* up to \$100\.00, once the visit is finished/) });
    await pay(t, paymentId);
    expect(await permission(t)).toEqual([]);
    expect(stripe.state.connected.customers.size).toBe(0);
    await finish(t, c, (await money(t, c)).jobs[0]!._id);
    await soon(t);
    // The rest is still asked for the way it always was.
    expect(await money(t, c)).toMatchObject({ automatic: [], invoice: { totals: { balanceCents: 10000 } } });
    expect(taken()).toEqual([10000]);
  });

  it("is tied to the company, the customer, the booking and the words, and keeps no card number", async () => {
    const { t, c } = await shop();
    const { paymentId } = await checkout(t, c, true);
    expect(await permission(t)).toMatchObject([{ status: "pending", maxCents: 10000 }]);
    await pay(t, paymentId);
    const [row] = await permission(t);
    const got = await records(t, c.companyId);
    expect(row).toMatchObject({ status: "active", companyId: c.companyId, customerId: got.invoices[0]!.customerId, scope: { kind: "booking", sessionId: got.sessions[0]!._id }, stripe: { customerId: expect.stringMatching(/^cus_/), paymentMethodId: expect.stringMatching(/^pm_/), methodLabel: "Visa ending 4242" } });
    expect(JSON.stringify({ ...row!.stripe, words: row!.words })).not.toMatch(/\d{12,}/);
  });

  it("is asked again when the amount it named changed, and isn't offered through Square, on a live account or when switched off", async () => {
    const { t, c } = await shop();
    const token = await toCalendar(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await accept(t, token);
    await giveDetails(t, token);
    const first = (await see(t, token)).autopay!;
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: first.hash });
    await saveRules(c, { paymentPolicies: [{ ...OFFER, percent: 25 }] });
    await t.mutation(api.bookingSessions.acknowledgePolicies, { token, ids: [] });
    expect((await see(t, token)).autopay).toMatchObject({ accepted: false, words: expect.stringContaining("$150.00") });
    await expect(t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: first.hash })).rejects.toThrow("changed");
    await saveRules(c, { capabilities: {} });
    expect((await see(t, token)).autopay).toBeNull();
    await saveRules(c, { capabilities: { auto_balance: true } });
    // Real money waits for Selestial's own switch, whatever the company turned on.
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_only");
    vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_live_only");
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("stripeAccounts").collect()) await ctx.db.patch(row._id, { livemode: true });
    });
    expect((await see(t, token)).autopay).toBeNull();
    expect((await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).savedCards).toMatchObject({ ready: false, why: expect.stringContaining("live accounts") });
  });
});

describe("collecting it", () => {
  async function booked() {
    const { t, c } = await shop();
    const { token, paymentId } = await checkout(t, c, true);
    await pay(t, paymentId);
    const { jobs, invoice } = await money(t, c);
    return { t, c, token, jobId: jobs[0]!._id, invoiceId: invoice._id };
  }

  it("charges what is left once, after the review, however often it is asked", async () => {
    const { t, c, jobId, invoiceId } = await booked();
    // Not while the visit is still to come.
    await t.mutation(internal.financeAutopay.run, { invoiceId });
    expect((await money(t, c)).automatic).toEqual([]);
    await finish(t, c, jobId);
    await t.mutation(internal.financeAutopay.run, { invoiceId });
    await soon(t);
    await t.mutation(internal.financeAutopay.run, { invoiceId });
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await t.mutation(internal.financeAutopay.sweep, {});
    await soon(t);
    expect(await money(t, c)).toMatchObject({ automatic: [{ amountCents: 10000, status: "succeeded" }], invoice: { status: "paid", totals: { paidCents: 20000, balanceCents: 0 } }, tasks: [] });
    expect(taken()).toEqual([10000, 10000]);
  });

  it("collects only what is still owed after a part was paid and a credit given", async () => {
    const { t, c, jobId, invoiceId } = await booked();
    await c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId, amountCents: 3000, method: "cash", receivedOn: new Date(NOW).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: "cash-part-0001" });
    const credit = await c.as.query(api.finance.creditPreview, { companyId: c.companyId, invoiceId, amountCents: 2000 });
    await c.as.mutation(api.finance.addCredit, { companyId: c.companyId, invoiceId, amountCents: 2000, reason: "Missed the oven.", bindsTo: credit.bindsTo });
    await finish(t, c, jobId);
    await soon(t);
    expect(await money(t, c)).toMatchObject({ automatic: [{ amountCents: 5000, status: "succeeded" }], invoice: { status: "paid" } });
  });

  it("never beside a payment recorded by hand, whichever comes first", async () => {
    const cash = (c: Shop, invoiceId: Id<"invoices">, key: string) => c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId, amountCents: 10000, method: "cash", receivedOn: new Date(NOW).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: key });
    const first = await booked();
    await cash(first.c, first.invoiceId, "cash-first-0001");
    await finish(first.t, first.c, first.jobId);
    await soon(first.t);
    expect((await money(first.t, first.c)).automatic).toEqual([]);

    // The charge is written down before Stripe is asked, so the same money can't be recorded in between.
    const second = await booked();
    await finish(second.t, second.c, second.jobId);
    await second.t.mutation(internal.financeAutopay.run, { invoiceId: second.invoiceId });
    await expect(cash(second.c, second.invoiceId, "cash-second-0001")).rejects.toThrow("processing");
    await soon(second.t);
    expect((await money(second.t, second.c)).invoice.totals).toMatchObject({ paidCents: 20000, balanceCents: 0 });
  });

  it("waits for a customer who has the pay link open, and closes the link to a second payment", async () => {
    const { t, c, jobId, invoiceId } = await booked();
    await c.as.mutation(api.finance.requestBalance, { companyId: c.companyId, invoiceId, dueDate: null });
    const link = (await t.run(async (ctx) => payToken((await ctx.db.get(invoiceId))!)))!;
    const { paymentId } = await t.mutation(api.pay.start, { token: link, amountCents: 10000, clientKey: "pay-link-0001" });
    await soon(t);
    await finish(t, c, jobId);
    await soon(t);
    expect((await money(t, c)).automatic).toEqual([]);
    // They finish paying: nothing is left for the saved card.
    await pay(t, paymentId!);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await t.mutation(internal.financeAutopay.run, { invoiceId });
    await soon(t);
    expect(await money(t, c)).toMatchObject({ automatic: [], invoice: { status: "paid", totals: { paidCents: 20000 } } });
    expect(taken()).toEqual([10000, 10000]);

    // The other way round: while the card is being charged, the link asks for nothing.
    const other = await booked();
    await finish(other.t, other.c, other.jobId);
    await other.t.mutation(internal.financeAutopay.run, { invoiceId: other.invoiceId });
    const now = (await money(other.t, other.c)).invoice;
    expect(now.totals.processingCents).toBe(10000);
    expect(amountRequested(now)).toBe(0);
    const token = (await other.t.run(async (ctx) => payToken((await ctx.db.get(other.invoiceId))!)))!;
    await expect(other.t.mutation(api.pay.start, { token, amountCents: 10000, clientKey: "pay-link-0002" })).rejects.toThrow();
  });

  it("asks Stripe the same request again when its answer is lost, and takes the money once", async () => {
    for (const when of ["before", "after"] as const) {
      const { t, c, jobId } = await booked();
      stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when });
      await finish(t, c, jobId);
      await soon(t);
      expect((await money(t, c)).automatic).toMatchObject([{ status: "processing" }]);
      vi.setSystemTime(Date.now() + 60_000);
      vi.advanceTimersByTime(60_000);
      await soon(t);
      expect(await money(t, c)).toMatchObject({ automatic: [{ status: "succeeded" }], invoice: { status: "paid", totals: { paidCents: 20000 } } });
      expect(taken()).toEqual([10000, 10000]);
    }
  });

  it("never takes a charge for nothing because the words sent with it changed after Stripe's answer was lost", async () => {
    const { t, c, jobId, invoiceId } = await booked();
    // Stripe charged the card and its answer never came. Before Selestial asks again, the office corrects the customer's email.
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    await finish(t, c, jobId);
    await soon(t);
    expect(taken()).toEqual([10000, 10000]);
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.get(invoiceId))!.customerId, { email: "corrected@example.com" }));
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(60_000);
    await soon(t);
    // The charge is found, not written off: nobody is asked to pay the same balance again.
    expect(await money(t, c)).toMatchObject({ automatic: [{ status: "succeeded" }], invoice: { status: "paid", totals: { paidCents: 20000, balanceCents: 0 } }, tasks: [] });
    expect(taken()).toEqual([10000, 10000]);
  });

  it("waits when Stripe is still working on the first request, instead of calling the charge refused", async () => {
    const { t, c, jobId } = await booked();
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    await finish(t, c, jobId);
    await soon(t);
    const [row] = (await money(t, c)).automatic;
    // The first request is still being worked on when Selestial asks again.
    stripe.state.working.add(`selestial-payment-${row!._id}`);
    vi.setSystemTime(Date.now() + 60_000);
    vi.advanceTimersByTime(60_000);
    await soon(t);
    expect(await money(t, c)).toMatchObject({ automatic: [{ status: "processing" }], tasks: [] });
    stripe.state.working.clear();
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon(t);
    expect(await money(t, c)).toMatchObject({ automatic: [{ status: "succeeded" }], invoice: { status: "paid", totals: { paidCents: 20000 } }, tasks: [] });
    expect(taken()).toEqual([10000, 10000]);
  });

  it("learns of a bank payment that clears later without any notice", async () => {
    const { t, c, jobId } = await booked();
    stripe.state.connected.answer = "processing";
    await finish(t, c, jobId);
    await soon(t);
    const [row] = (await money(t, c)).automatic;
    expect(row).toMatchObject({ status: "processing" });
    stripe.settle(row!.stripe!.paymentIntentId!, "succeeded");
    vi.setSystemTime(Date.now() + HOUR);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon(t);
    expect((await money(t, c)).invoice).toMatchObject({ status: "paid" });
  });

  it.each([["declined", "declined"], ["authentication_required", "approve this payment themselves"]] as const)("sends a card the bank answers %s to the pay link, once", async (answer, words) => {
    const { t, c, jobId, invoiceId } = await booked();
    stripe.state.connected.answer = answer;
    await finish(t, c, jobId);
    await soon(t);
    await t.mutation(internal.financeAutopay.run, { invoiceId });
    await soon(t);
    const got = await money(t, c);
    expect(got.automatic).toMatchObject([{ status: "failed", problem: expect.stringContaining(words) }]);
    expect(got.tasks).toHaveLength(1);
    // The link asks for the rest now, not for the deposit, and only once.
    expect(amountRequested(got.invoice)).toBe(10000);
    expect(taken()).toEqual([10000]);
    const link = (await t.run(async (ctx) => payToken((await ctx.db.get(invoiceId))!)))!;
    const { paymentId } = await t.mutation(api.pay.start, { token: link, amountCents: 10000, clientKey: "pay-after-0001" });
    await soon(t);
    await pay(t, paymentId!);
    expect((await money(t, c)).invoice).toMatchObject({ status: "paid", totals: { paidCents: 20000 } });
  });

  it("leaves cancelled, disputed and unreviewed work, and a permission taken back, to a person", async () => {
    const cancelled = await booked();
    await cancelled.c.as.mutation(api.jobs.cancel, { companyId: cancelled.c.companyId, jobId: cancelled.jobId, reason: "Snow." });
    await cancelled.t.mutation(internal.financeAutopay.run, { invoiceId: cancelled.invoiceId });

    const disputed = await booked();
    await disputed.t.run(async (ctx) => {
      const row = (await ctx.db.query("payments").collect()).find((p) => p.status === "succeeded" && p.companyId === disputed.c.companyId)!;
      await ctx.db.patch(row._id, { dispute: { status: "needs_response", amountCents: 10000, at: Date.now() } });
    });
    await finish(disputed.t, disputed.c, disputed.jobId);

    const stopped = await booked();
    await stopped.c.as.mutation(api.financeAutopay.stopForInvoice, { companyId: stopped.c.companyId, invoiceId: stopped.invoiceId });
    await finish(stopped.t, stopped.c, stopped.jobId);

    const off = await booked();
    await saveRules(off.c, { capabilities: {} });
    await finish(off.t, off.c, off.jobId);

    const unreviewed = await booked();
    await finish(unreviewed.t, unreviewed.c, unreviewed.jobId, false);
    for (const { t, c } of [cancelled, disputed, stopped, off, unreviewed]) {
      await soon(t);
      expect(await money(t, c)).toMatchObject({ automatic: [], invoice: { status: "open", totals: { balanceCents: 10000 } } });
    }
    // The Owner may still say it was done.
    expect(await unreviewed.c.as.mutation(api.financeAutopay.chargeNow, { companyId: unreviewed.c.companyId, invoiceId: unreviewed.invoiceId })).toMatchObject({ ok: true });
    await soon(unreviewed.t);
    expect((await money(unreviewed.t, unreviewed.c)).invoice.status).toBe("paid");
  });

  it("asks for two visits' rest by link once both are closed, when no card may be charged for it", async () => {
    bank();
    const { t, c } = await pairShop();
    await connectStripe(c, stripe, () => settle(t));
    await choosePolicy(c, OFFER);
    await saveRules(c, { capabilities: { pairs: true, auto_balance: true } });
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[2]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    await pay(t, (await checkout(t, c, false, token)).paymentId);
    const [first, second] = (await money(t, c)).jobs.sort((a, b) => a.startsAt - b.startsAt);
    const drafts = () => t.run((ctx) => ctx.db.query("financeMessages").collect());
    await finish(t, c, first!._id);
    await soon(t);
    expect(amountRequested((await money(t, c)).invoice)).toBe(0);
    expect(await drafts()).toEqual([]);
    await finish(t, c, second!._id);
    await soon(t);
    expect(amountRequested((await money(t, c)).invoice)).toBe(16000);
    expect(await drafts()).toMatchObject([{ stage: "invoice", status: "draft" }]);
    expect((await money(t, c)).automatic).toEqual([]);
  });

  it("asks nobody to pay by link what a saved card is about to pay, and does ask when charging it is switched off", async () => {
    const on = await booked();
    await finish(on.t, on.c, on.jobId);
    await soon(on.t);
    expect((await money(on.t, on.c)).invoice.status).toBe("paid");
    expect(await on.t.run((ctx) => ctx.db.query("financeMessages").collect())).toEqual([]);

    const off = await booked();
    await saveRules(off.c, { capabilities: {} });
    await finish(off.t, off.c, off.jobId);
    await soon(off.t);
    expect(amountRequested((await money(off.t, off.c)).invoice)).toBe(10000);
    expect(await off.t.run((ctx) => ctx.db.query("financeMessages").collect())).toMatchObject([{ stage: "invoice", status: "draft" }]);
  });

  it("collects two visits' balance after both are finished, and waits when one was cancelled until its share is credited", async () => {
    const make = async () => {
      bank();
      const { t, c } = await pairShop();
      await connectStripe(c, stripe, () => settle(t));
      await choosePolicy(c, OFFER);
      await saveRules(c, { capabilities: { pairs: true, auto_balance: true } });
      const token = await toPair(t, c);
      await chooseOn(t, token, await openDay(t, token, 1));
      await chooseSecond(t, token, (await secondDaysOpen(t, token))[2]!);
      await acceptPair(t, token);
      await giveDetails(t, token);
      expect((await see(t, token)).autopay!.words).toContain("up to $160.00, once both visits are finished");
      const { paymentId } = await checkout(t, c, true, token);
      await pay(t, paymentId);
      const jobs = (await money(t, c)).jobs.sort((a, b) => a.startsAt - b.startsAt);
      return { t, c, first: jobs[0]!._id, second: jobs[1]!._id, invoiceId: (await money(t, c)).invoice._id };
    };
    const both = await make();
    await finish(both.t, both.c, both.first);
    await soon(both.t);
    expect((await money(both.t, both.c)).automatic).toEqual([]);
    await finish(both.t, both.c, both.second);
    await soon(both.t);
    expect(await money(both.t, both.c)).toMatchObject({ automatic: [{ amountCents: 16000, status: "succeeded" }], invoice: { status: "paid" } });

    const one = await make();
    await one.c.as.mutation(api.jobs.cancel, { companyId: one.c.companyId, jobId: one.second, reason: "Not needed." });
    await finish(one.t, one.c, one.first);
    await soon(one.t);
    expect((await money(one.t, one.c)).automatic).toEqual([]);
    const credit = await one.c.as.query(api.finance.creditPreview, { companyId: one.c.companyId, invoiceId: one.invoiceId, amountCents: 8000 });
    await one.c.as.mutation(api.finance.addCredit, { companyId: one.c.companyId, invoiceId: one.invoiceId, amountCents: 8000, reason: "The second visit was cancelled.", bindsTo: credit.bindsTo });
    await one.c.as.mutation(api.financeAutopay.chargeNow, { companyId: one.c.companyId, invoiceId: one.invoiceId });
    await soon(one.t);
    expect((await money(one.t, one.c)).automatic).toMatchObject([{ amountCents: 8000, status: "succeeded" }]);
  });
});
