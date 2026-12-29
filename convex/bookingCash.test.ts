/**
 * @vitest-environment edge-runtime
 *
 * The customer stops at the card form and pays the company in cash. Recording it in Finance finishes the booking as a card
 * payment would: once what is due today is covered, the visit is made, or a person is told exactly what is missing. Taking
 * the record back before there is a visit takes the booking back to where the customer left it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, giveDetails, records, saveRules, see, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, flatSpec, HALF, openDay, pairShop, planShop, repeatSpec, secondDaysOpen, shopWith, toCalendar, toPair } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { localParts } from "./lib/availability";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 30_000 });
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let stripe = fakeStripe();
let keys = 0;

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

const soon = async (t: T) => {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
async function ready(shop: { t: T; c: BookingCompany }) {
  await connectStripe(shop.c, stripe, () => soon(shop.t));
  await choosePolicy(shop.c, HALF);
  return shop;
}
/** A $200 visit with half due today, left at the card form. */
async function atTheCard(shop: { t: T; c: BookingCompany }, options: { visitor?: string; email?: string; day?: number } = {}) {
  const { t, c } = shop;
  const token = await toCalendar(t, c, options);
  const { slot } = await chooseOn(t, token, await openDay(t, token, options.day ?? 1));
  await accept(t, token);
  await giveDetails(t, token);
  await openForm(t, token);
  return { token, slot };
}
async function openForm(t: T, token: string) {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
}
const today = () => new Date(Date.now()).toISOString().slice(0, 10);
async function cash(t: T, c: BookingCompany, amountCents: number, invoice?: Doc<"invoices">) {
  const invoiceId = (invoice ?? (await records(t, c.companyId)).invoices.find((i) => i.status === "open")!)._id;
  const got = await c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId, amountCents, method: "cash", receivedOn: today(), reference: null, note: null, confirmedReceived: true, clientKey: `cash-key-${(keys += 1)}-0000` });
  await soon(t);
  return got.paymentId;
}
async function takeBack(t: T, c: BookingCompany, paymentId: Doc<"payments">["_id"]) {
  const { bindsTo } = await c.as.query(api.finance.voidPaymentPreview, { companyId: c.companyId, paymentId });
  await c.as.mutation(api.finance.voidPayment, { companyId: c.companyId, paymentId, reason: "Recorded by mistake.", bindsTo });
  await soon(t);
}
const open = (tasks: Doc<"tasks">[], key: string) => tasks.filter((task) => task.key?.startsWith(key) && !["done", "cancelled"].includes(task.status));

describe("cash for a booking left at its card form", () => {
  it("books the visit when it covers what is due, once, and closes the card form", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token, slot } = await atTheCard(shop);
    await cash(t, c, 10000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toMatchObject([{ startsAt: slot.startsAt, status: "scheduled" }]);
    expect(got.invoices).toMatchObject([{ status: "open", jobId: got.jobs[0]!._id, totals: { totalCents: 20000, paidCents: 10000, balanceCents: 10000 } }]);
    expect(got.payments.map((p) => [p.source, p.status])).toEqual([["stripe", "canceled"], ["manual", "succeeded"]]);
    expect(got.messages.filter((m) => m.purpose === "booking_confirmation")).toHaveLength(1);
    // The rest in cash later is only money.
    await cash(t, c, 10000);
    const after = await records(t, c.companyId);
    expect(after.jobs).toHaveLength(1);
    expect(after.invoices).toMatchObject([{ status: "paid" }]);
    expect(after.messages.filter((m) => m.purpose === "booking_confirmation")).toHaveLength(1);
    expect(after.tasks.filter((task) => task.title.startsWith("Two payments"))).toEqual([]);
  });

  it("books it when the whole price was paid", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token } = await atTheCard(shop);
    await cash(t, c, 20000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ status: "paid", totals: { balanceCents: 0 } }]);
  });

  it("waits for the rest of what is due, says how much, and takes no card meanwhile", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token } = await atTheCard(shop);
    await cash(t, c, 4000);
    expect(await see(t, token)).toMatchObject({ status: "active" });
    let got = await records(t, c.companyId);
    expect(got.jobs).toEqual([]);
    expect(open(got.tasks, "booking-cash:")).toMatchObject([{ nextAction: expect.stringContaining("$40.00 of the $100.00") }]);
    // It is with the company now: no second payment online, and nothing changed under the money.
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-late-0000" })).toEqual({ refused: expect.stringContaining("contact Alpha Cleaning") });
    await expect(t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} })).rejects.toThrow(/contact Alpha Cleaning/);
    await cash(t, c, 6000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ totals: { paidCents: 10000, balanceCents: 10000 } }]);
    expect(open(got.tasks, "booking-")).toEqual([]);
  });

  it("gives it to a person when the time was sold to somebody else meanwhile", async () => {
    const shop = await ready(await shopWith(flatSpec(), { cleaners: 1 }));
    const { t, c } = shop;
    const { token, slot } = await atTheCard(shop);
    vi.advanceTimersByTime(3 * 60 * MINUTE);
    await t.mutation(internal.bookingOps.sweep, {});
    await soon(t);
    const other = await atTheCard(shop, { visitor: "visitor-other", email: "other@example.com" });
    expect(other.slot.startsAt).toBe(slot.startsAt);
    const mine = (await records(t, c.companyId)).invoices[0]!;
    await cash(t, c, 10000, mine);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toEqual([]);
    expect(open(got.tasks, "booking-recovery:")).toHaveLength(1);
  });

  it("never makes a visit in the past, and makes it at the time a person agrees", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token, slot } = await atTheCard(shop);
    vi.setSystemTime(slot.startsAt + DAY);
    await cash(t, c, 10000);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention" });
    let got = await records(t, c.companyId);
    expect(got.jobs).toEqual([]);
    expect(open(got.tasks, "booking-recovery:")).toMatchObject([{ nextAction: expect.stringContaining("already passed") }]);
    const startsAt = slot.startsAt + 7 * DAY;
    const { day, minute } = localParts(startsAt, (await t.run((ctx) => ctx.db.get(c.companyId)))!.timezone);
    await c.as.mutation(api.bookingExperiences.confirmTime, { companyId: c.companyId, sessionId: got.sessions[0]!._id, date: day, minute });
    await soon(t);
    got = await records(t, c.companyId);
    expect(got.jobs).toMatchObject([{ startsAt }]);
    expect(got.sessions).toMatchObject([{ status: "confirmed" }]);
  });

  it("goes back to the card form when the record is taken back before there is a visit", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token, slot } = await atTheCard(shop, { day: 20 });
    // In two parts, both taken back; then after the time was lost, and taken back again.
    const part = await cash(t, c, 4000);
    await takeBack(t, c, part);
    let got = await records(t, c.companyId);
    expect(open(got.tasks, "booking-cash:")).toEqual([]);
    expect(got.sessions).toMatchObject([{ status: "active", paymentState: "pending" }]);
    await t.run((ctx) => ctx.db.patch(got.sessions[0]!._id, { schedule: { ...got.sessions[0]!.schedule!, startsAt: Date.now() - DAY } }));
    const all = await cash(t, c, 10000);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention" });
    await takeBack(t, c, all);
    got = await records(t, c.companyId);
    expect(got.sessions).toMatchObject([{ status: "active", paymentState: "pending", confirmationState: "open" }]);
    expect(open(got.tasks, "booking-")).toEqual([]);
    // The customer finishes it by card after all.
    const { result } = await chooseOn(t, token, await openDay(t, token, 2));
    expect(result).toMatchObject({ ok: true });
    await accept(t, token);
    await openForm(t, token);
    const intent = [...stripe.state.intents.values()].findLast((pi) => pi.status === "requires_payment_method")!;
    stripe.settle(intent.id, "succeeded");
    await t.action(internal.financeStripe.syncPayment, { paymentId: (await records(t, c.companyId)).payments.at(-1)!._id });
    await soon(t);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.jobs[0]!.startsAt).not.toBe(slot.startsAt);
  });

  it("finishes one that was recorded before bookings were told: void it, and record it again", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token } = await atTheCard(shop, { day: 5 });
    const [invoice] = (await records(t, c.companyId)).invoices;
    const { paymentId } = await c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: invoice!._id, amountCents: 20000, method: "cash", receivedOn: today(), reference: null, note: null, confirmedReceived: true, clientKey: "cash-key-before-0000" });
    // As it was: nobody told the booking.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.name.includes("recorded")) await ctx.scheduler.cancel(job._id);
    });
    await soon(t);
    vi.advanceTimersByTime(DAY);
    await t.mutation(internal.bookingOps.sweep, {});
    await soon(t);
    expect((await records(t, c.companyId)).jobs).toEqual([]);
    await takeBack(t, c, paymentId);
    await cash(t, c, 20000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ status: "paid", totals: { paidCents: 20000 } }]);
  });

  it("leaves a booked visit alone when a record is taken back: the money is owed again", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token } = await atTheCard(shop);
    const paid = await cash(t, c, 10000);
    await takeBack(t, c, paid);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toMatchObject([{ status: "scheduled" }]);
    expect(got.invoices).toMatchObject([{ status: "open", totals: { paidCents: 0, balanceCents: 20000 } }]);
  });

  it("makes one visit and tells a person when the card went through at the same moment", async () => {
    const shop = await ready(await shopWith(flatSpec()));
    const { t, c } = shop;
    const { token } = await atTheCard(shop);
    stripe.settle([...stripe.state.intents.keys()].at(-1)!, "succeeded");
    await cash(t, c, 10000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.payments.filter((p) => p.status === "succeeded")).toHaveLength(2);
    expect(got.tasks.filter((task) => task.title.startsWith("Two payments"))).toHaveLength(1);
  });
});

describe("cash for the other offers", () => {
  it("books both of two visits sold together", async () => {
    const shop = await ready(await pairShop());
    const { t, c } = shop;
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[0]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    await openForm(t, token);
    await cash(t, c, 16000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    expect((await records(t, c.companyId)).jobs).toHaveLength(2);
  });

  it("gives it to a person when the offer was switched off in between, with nothing chosen any more", async () => {
    const shop = await ready(await pairShop());
    const { t, c } = shop;
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[0]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    await openForm(t, token);
    await saveRules(c, { capabilities: {} });
    vi.advanceTimersByTime(3 * 60 * MINUTE);
    await t.mutation(internal.bookingOps.sweep, {});
    await soon(t);
    expect((await records(t, c.companyId)).sessions[0]!.quote).toBeUndefined();
    await cash(t, c, 16000);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention" });
    const got = await records(t, c.companyId);
    expect(got.jobs).toEqual([]);
    expect(open(got.tasks, "booking-recovery:")).toHaveLength(1);
  });

  it("starts a plan that is paid by link, because no card was saved", async () => {
    const shop = await ready(await planShop(repeatSpec()));
    const { t, c } = shop;
    const token = await toCalendar(t, c, { schedule: "every_14_days" });
    await chooseOn(t, token, await openDay(t, token, 1));
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    await openForm(t, token);
    await cash(t, c, 5000);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
    expect(await t.run((ctx) => ctx.db.query("servicePlans").collect())).toMatchObject([{ state: "active", billing: { collect: "link" } }]);
    expect(await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect())).not.toMatchObject([{ status: "active" }]);
  });
});
