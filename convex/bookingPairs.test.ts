/**
 * @vitest-environment edge-runtime
 *
 * Two visits sold as one purchase (docs/booking/00-architecture.md, section 12): one price, one acceptance, one invoice
 * and one payment for two identifiable visits, both held or neither, and money that is never counted or collected twice
 * when a time is lost, a visit is cancelled or a notice arrives again. The amounts are the brief's fixture. Stripe is a
 * stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, publishForm, records, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, fillDay, FRESH_START, HALF, openDay, pairShop, RULES, secondDaysOpen, toPair } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { afterCancelling, sharesOf } from "./lib/booking/purchase";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { liveInvoiceForJob } from "./lib/finance/ledger";

const DAY = 24 * 60 * 60_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const soon = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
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
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

async function shop(options: Parameters<typeof pairShop>[0] = {}) {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const made = await pairShop(options);
  await connectStripe(made.c, stripe, () => settle(made.t));
  await choosePolicy(made.c, HALF);
  return made;
}
async function startPay(t: T, token: string): Promise<Id<"payments">> {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId;
}
async function paid(t: T, paymentId: Id<"payments">) {
  const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
}
/** Both times chosen, accepted and detailed. The first is on the calendar's `first`th open day. */
async function ready(t: T, c: Awaited<ReturnType<typeof shop>>["c"], first = 2, second = 3) {
  const token = await toPair(t, c);
  const day = await openDay(t, token, first);
  await chooseOn(t, token, day);
  const days = await secondDaysOpen(t, token);
  await chooseSecond(t, token, days[second]!);
  expect(await acceptPair(t, token)).toEqual({ ok: true });
  await giveDetails(t, token);
  return { token, day, secondDay: days[second]! };
}

describe("the offer", () => {
  it("costs $320 before tax for $240 and half of $160, with $160 due today at fifty percent", async () => {
    const { t, c } = await shop();
    const token = await toPair(t, c);
    const offer = (await see(t, token)).offers.find((o) => o.pair)!;
    expect(offer).toMatchObject({ id: "pair:fresh", name: "Fresh start", grandTotalCents: 32000, dueNowCents: 16000, balanceCents: 16000, savings: { cents: 8000, wasCents: 40000, label: "Fresh start" } });
    expect(offer.pair).toMatchObject({ days: "1 to 14 days", visits: [{ name: "Deep clean", totalCents: 24000, off: null }, { name: "Standard clean", totalCents: 8000, off: "50% off" }] });
    expect(offer.outcomeFor).toMatchObject({ kind: "book_and_pay", dueNowCents: 16000, laterCents: 16000 });
  });

  it("is only sold while the booking rules allow it, and an unpaid choice of it ends with a word when they stop", async () => {
    const { t, c } = await shop();
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await saveRules(c, { capabilities: {} });
    expect((await see(t, token)).offers.filter((o) => o.pair)).toHaveLength(0);
    await expect(t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, pairId: FRESH_START.id, addOns: [], answers: {} })).rejects.toThrow("isn't available any more");
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 3, bathrooms: 1, halfBaths: 0 });
    expect(await see(t, token)).toMatchObject({ selection: null, schedule: null, versionNotice: expect.stringContaining("isn't available any more") });
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toHaveLength(0);
    // The single service beside it carries on as before.
    expect((await see(t, token)).offers.map((o) => o.serviceKey)).toEqual([c.serviceKey]);
  });

  it("can't be published with a service that needs a person or an answer of its own", async () => {
    const { t, c } = await shop();
    void t;
    const kitchen = await editForm(c, (def) => void (def.services.pairs![0]!.second.serviceKey = "gone"), false).then(() => publishForm(c).then(() => null, (e: Error) => e.message));
    expect(kitchen).toContain("isn't published in Services");
  });
});

describe("two times, one purchase", () => {
  it("offers the second only inside its days, and accepts nothing before both are kept", async () => {
    const { t, c } = await shop();
    const token = await toPair(t, c);
    expect((await t.query(api.bookingSessions.days, { token, visit: 2 }))!.days).toEqual([]);
    const day = await openDay(t, token, 2);
    await chooseOn(t, token, day);
    const days = (await t.query(api.bookingSessions.days, { token, visit: 2 }))!.days.map((d) => d.date);
    expect(days).toHaveLength(14);
    expect(days[0]! > day).toBe(true);
    expect(await acceptPair(t, token)).toMatchObject({ ok: false, why: expect.stringContaining("second visit first") });
    expect((await see(t, token)).blockers).toContain("The second visit has no time yet.");
    await chooseSecond(t, token, days[3]!);
    const held = (await records(t, c.companyId)).holds.filter((h) => h.status === "held");
    expect(held).toMatchObject([{ serviceKey: c.serviceKey }, { visit: 2 }]);
    // Both end at the same moment, so one is never still kept without the other.
    expect(held[0]!.expiresAt).toBe(held[1]!.expiresAt);
    // Four hours with an hour's window, and two hours with one: each visit is as long as its own service.
    expect(held.map((h) => (h.endsAt - h.startsAt) / 60_000)).toEqual([300, 180]);
    expect(await acceptPair(t, token)).toEqual({ ok: true });
  });

  it("lets the second go when the first moves out of its days, and keeps it when it doesn't", async () => {
    const { t, c } = await shop();
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    const days = await secondDaysOpen(t, token);
    await chooseSecond(t, token, days[2]!);
    await chooseOn(t, token, await openDay(t, token, 2));
    expect((await see(t, token)).followUp).toMatchObject({ date: days[2] });
    // Past the second visit's own day.
    await chooseOn(t, token, await openDay(t, token, 8));
    expect(await see(t, token)).toMatchObject({ followUp: null, versionNotice: expect.stringContaining("1 to 14 days after the first") });
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toHaveLength(1);
  });

  it("keeps the first and says so when somebody takes the second", async () => {
    const { t, c } = await shop({ cleaners: 1 });
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    const days = await secondDaysOpen(t, token);
    const slot = (await t.query(api.bookingSessions.slots, { token, date: days[1]!, visit: 2 }))!.find((s) => s.available)!;
    const rival = await toPair(t, c, { visitor: "rival", email: "rival@example.com" });
    expect((await chooseOn(t, rival, days[1]!)).result).toMatchObject({ ok: true });
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt, visit: 2 })).toMatchObject({ ok: false, why: expect.stringContaining("just taken") });
    expect(await see(t, token)).toMatchObject({ followUp: null, schedule: { preferredOnly: false } });
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toHaveLength(2);
  });

  it("asks for both times, reserving and charging nothing, when no time can be kept", async () => {
    const { t, c } = await shop({ cleaners: 0 });
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: false } });
    const token = await toPair(t, c);
    const [first, second] = (await t.query(api.bookingSessions.days, { token }))!.days.filter((d) => d.available).slice(0, 2);
    await chooseOn(t, token, first!.date);
    await chooseSecond(t, token, second!.date);
    expect(await see(t, token)).toMatchObject({ request: true, quote: { dueNowCents: 0 }, outcome: { kind: "request", dueNowCents: 0 }, followUp: { preferredOnly: true } });
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.sendRequest, { token });
    const got = await records(t, c.companyId);
    expect(got).toMatchObject({ jobs: [], invoices: [], payments: [], holds: [] });
    expect(got.tasks[0]!.nextAction).toMatch(/Two visits.*Preferred time: .*, then /);
  });
});

describe("one payment, two visits", () => {
  it("makes two visits with their own length, scope and price on one invoice, once", async () => {
    const { t, c, second } = await shop();
    const { token, day, secondDay } = await ready(t, c);
    const paymentId = await startPay(t, token);
    let got = await records(t, c.companyId);
    expect(got.invoices).toMatchObject([{ totals: { totalCents: 32000 }, depositCents: 16000 }]);
    expect(got.payments).toMatchObject([{ amountCents: 16000 }]);
    await paid(t, paymentId);
    // The same notice again, and the scheduler asking again, change nothing.
    await t.action(internal.financeStripe.syncPayment, { paymentId });
    await t.mutation(internal.bookingOps.finalize, { sessionId: got.sessions[0]!._id });
    await soon(t);
    got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(2);
    const [first, next] = got.jobs.sort((a, b) => a.startsAt - b.startsAt) as [(typeof got.jobs)[0], (typeof got.jobs)[0]];
    expect(first).toMatchObject({ serviceType: "Deep clean", priceCents: 24000, status: "scheduled", purchase: { name: "Fresh start", visit: 1, of: 2 } });
    expect(next).toMatchObject({ serviceType: "Standard clean", priceCents: 8000, purchase: { visit: 2, of: 2 }, serviceSnapshot: { serviceId: second } });
    expect([(first.endsAt - first.startsAt) / 60_000, (next.endsAt - next.startsAt) / 60_000]).toEqual([240, 120]);
    expect(got.invoices).toHaveLength(1);
    const invoice = got.invoices[0]!;
    expect(invoice).toMatchObject({ jobId: first._id, coveredJobIds: [first._id, next._id], totals: { totalCents: 32000, paidCents: 16000, balanceCents: 16000 }, dueAt: next.startsAt });
    expect(sharesOf(invoice)).toMatchObject([{ jobId: first._id, totalCents: 24000 }, { jobId: next._id, totalCents: 8000 }]);
    // Finance finds the one invoice from either visit, so neither is offered to be invoiced again.
    for (const job of [first, next]) expect((await t.run((ctx) => liveInvoiceForJob(ctx, job)))?._id).toBe(invoice._id);
    expect(got.holds.filter((h) => h.status === "committed").map((h) => h.jobId)).toEqual([first._id, next._id]);
    expect(got.messages.filter((m) => m.purpose === "booking_confirmation")).toHaveLength(1);
    expect(got.messages.find((m) => m.purpose === "booking_confirmation")!.body).toMatch(/, and for /);
    const view = await see(t, token);
    expect(view).toMatchObject({ status: "confirmed", schedule: { date: day }, followUp: { date: secondDay }, summary: { name: "Fresh start", visits: [{ name: "Deep clean" }, { name: "Standard clean" }] } });
  });

  it("taxes each visit the way its service is, to the cent the invoice charges", async () => {
    const { t, c, second } = await shop();
    await t.run((ctx) => ctx.db.patch(c.companyId, { servicesMigratedAt: Date.now() }));
    const finance = await c.as.query(api.finance.settings, { companyId: c.companyId });
    await c.as.mutation(api.finance.saveSettings, { companyId: c.companyId, revision: finance.settings.revision, taxRateBps: 625, taxLabel: "Sales tax", taxableServiceIds: [second], paymentTermsDays: 7, allowPartialPayments: false, invoiceNote: null, invoicePrefix: "INV" });
    const { token } = await ready(t, c);
    const view = await see(t, token);
    // 6.25% of the second visit's $80 only.
    expect(view.quote).toMatchObject({ totalCents: 32000, taxCents: 500, grandTotalCents: 32500, dueNowCents: 16250 });
    await paid(t, await startPay(t, token));
    const [invoice] = (await records(t, c.companyId)).invoices;
    expect(invoice).toMatchObject({ totals: { totalCents: 32500, taxCents: 500, paidCents: 16250 } });
    expect(sharesOf(invoice!)).toMatchObject([{ taxCents: 0, totalCents: 24000 }, { taxCents: 500, totalCents: 8500 }]);
  });

  it("confirms neither visit when one time is lost after the payment, and opens one case with the money kept", async () => {
    const { t, c } = await shop({ cleaners: 1 });
    const { token, secondDay } = await ready(t, c);
    const paymentId = await startPay(t, token);
    // The card is charged while the page is closed, long after both holds have ended and the second day was filled.
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    await t.mutation(internal.bookingOps.sweep, {});
    await fillDay(t, c, secondDay, 1);
    await paid(t, paymentId);
    await t.mutation(internal.bookingOps.finalize, { sessionId: (await records(t, c.companyId)).sessions[0]!._id });
    await soon(t);
    let got = await records(t, c.companyId);
    expect(got.jobs.filter((j) => j.purchase)).toHaveLength(0);
    expect(got.payments.filter((p) => p.status === "succeeded")).toMatchObject([{ amountCents: 16000, refundedCents: 0 }]);
    expect(got.tasks.filter((x) => x.key?.startsWith("booking-recovery:"))).toMatchObject([{ nextAction: expect.stringContaining("second visit was taken") }]);
    expect(got.holds.filter((h) => h.status === "held")).toHaveLength(0);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention", outcome: { kind: "recovery" } });

    // A person agrees both times: two visits on the invoice already paid toward, and nothing more charged.
    const sessionId = got.sessions[0]!._id;
    const day = (n: number) => new Date(got.sessions[0]!.schedule!.startsAt + n * DAY).toISOString().slice(0, 10);
    await expect(c.as.mutation(api.bookingExperiences.confirmTime, { companyId: c.companyId, sessionId, date: day(0), minute: 600 })).rejects.toThrow("second visit too");
    await c.as.mutation(api.bookingExperiences.confirmTime, { companyId: c.companyId, sessionId, date: day(0), minute: 600, followUp: { date: day(9), minute: 600 } });
    got = await records(t, c.companyId);
    expect(got.jobs.filter((j) => j.purchase)).toHaveLength(2);
    expect(got.invoices.filter((i) => i.status !== "void")).toMatchObject([{ totals: { totalCents: 32000, paidCents: 16000 } }]);
    expect(got.tasks.filter((x) => x.key?.startsWith("booking-recovery:"))).toMatchObject([{ status: "done" }]);
  });

  it("takes both times again when they ended and are still free", async () => {
    const { t, c } = await shop();
    const { token } = await ready(t, c);
    const paymentId = await startPay(t, token);
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    await t.mutation(internal.bookingOps.sweep, {});
    await paid(t, paymentId);
    expect((await records(t, c.companyId)).jobs).toHaveLength(2);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
  });

  it("says one visit's share when it is cancelled, and keeps the other as it was booked", async () => {
    const { t, c } = await shop();
    const { token } = await ready(t, c);
    await paid(t, await startPay(t, token));
    const before = await records(t, c.companyId);
    const [first, second] = before.jobs.sort((a, b) => a.startsAt - b.startsAt) as [(typeof before.jobs)[0], (typeof before.jobs)[0]];
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: second._id, reason: "The customer changed their mind." });
    const got = await records(t, c.companyId);
    expect(got.jobs.find((j) => j._id === first._id)).toMatchObject({ status: "scheduled", priceCents: 24000 });
    expect(got.tasks.filter((x) => x.key === `purchase-cancelled:${second._id}`)).toMatchObject([{ nextAction: expect.stringMatching(/Credit \$80\.00 .*share of \$320\.00.*\$80\.00 is then left to collect/) }]);
    // Nothing is credited or refunded until a person does it.
    expect(got.invoices).toMatchObject([{ totals: { totalCents: 32000, creditedCents: 0, refundedCents: 0, paidCents: 16000 } }]);
    // Paid in full, the same cancellation is money to give back.
    const invoice = got.invoices[0]!;
    expect(afterCancelling({ ...invoice, totals: { ...invoice.totals, paidCents: 32000 } }, second._id)).toEqual({ creditCents: 8000, refundCents: 8000, leftCents: 0 });
    expect(afterCancelling({ ...invoice, totals: { ...invoice.totals, creditedCents: 8000 } }, second._id)).toMatchObject({ creditCents: 0, leftCents: 8000 });
  });
});

describe("what never changes", () => {
  it("reads a session and a form from before there were any", async () => {
    const { t, c } = await shop();
    await editForm(c, (def) => void delete def.services.pairs);
    const token = await (await import("../tests/offerHarness")).toCalendar(t, c, { visitor: "old" });
    await chooseOn(t, token, await openDay(t, token, 1));
    expect(await see(t, token)).toMatchObject({ pair: null, followUp: null, quote: { grandTotalCents: 24000, dueNowCents: 12000 } });
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toMatchObject([{ serviceKey: c.serviceKey }]);
    void RULES;
  });

  it("a test of the draft makes no visit, no invoice and no message", async () => {
    const { t, c } = await shop();
    const { token } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02108" });
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Test", lastName: "Run", email: "test@example.com", phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, pairId: FRESH_START.id, addOns: [], answers: {} });
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[1]!);
    expect(await acceptPair(t, token)).toEqual({ ok: true });
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.simulatePayment, { token });
    expect(await see(t, token)).toMatchObject({ status: "confirmed", test: true });
    const got = await records(t, c.companyId);
    expect(got).toMatchObject({ jobs: [], invoices: [], payments: [], tasks: [] });
    expect(got.messages.filter((m) => m.bookingSessionId)).toHaveLength(0);
  });
});
