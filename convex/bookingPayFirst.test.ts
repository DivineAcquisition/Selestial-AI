/**
 * @vitest-environment edge-runtime
 *
 * Taking the payment before the time is confirmed (`scheduling.payForPreferred`): a company whose cleaners can't be
 * held for a time still takes its deposit, and a person confirms the time afterwards. Off, such a booking is a request
 * that takes no money, as before. Stripe is a stand-in: this proves Selestial's handling, not that Stripe took a card.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, editForm, giveDetails, pickTime, records, saveCoverage, saveRules, see, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { dispatchCleaner, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const soon = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
const HALF = { id: "half", label: "Deposit", kind: "deposit_percent" as const, percent: 50, balanceTerms: "Invoiced after the visit" };
const RULES = { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 };
let stripe = fakeStripe();
let keys = 0;
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  vi.stubEnv("EMAIL_PROVIDER", "mock");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

/** A company with a 50% deposit and nobody to hold a time for, as the first operator had. */
async function shop(options: { payFirst?: boolean; cleaners?: number; mode?: "capacity" | "request" } = {}) {
  const t = start();
  const c = await bookingCompany(t, { ...ALPHA, cleaners: options.cleaners ?? 0 });
  await connectStripe(c, stripe, () => settle(t));
  await saveRules(c, { scheduling: { ...RULES, mode: options.mode ?? "capacity", ...(options.payFirst === false ? {} : { payForPreferred: true }) } });
  await choosePolicy(c, HALF);
  return { t, c };
}
async function toCheckout(t: T, c: BookingCompany, who = "dana") {
  const token = await startBooking(t, c, "02108", who);
  await toAccepted(t, c, token, { email: `${who}@example.com` });
  await giveDetails(t, token);
  return token;
}
async function begin(t: T, token: string): Promise<Id<"payments">> {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId;
}
async function settlePayment(t: T, paymentId: Id<"payments">) {
  const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
}
const session = async (t: T, c: BookingCompany) => (await records(t, c.companyId)).sessions[0]!;
const confirm = (c: BookingCompany, sessionId: Id<"bookingSessions">, date: string, minute: number) => c.as.mutation(api.bookingExperiences.confirmTime, { companyId: c.companyId, sessionId, date, minute });

describe("a deposit before the time is confirmed", () => {
  it("stays a request that takes no money until the Owner chooses this", async () => {
    const { t, c } = await shop({ payFirst: false });
    const token = await toCheckout(t, c);
    expect(await see(t, token)).toMatchObject({ request: true, timeToConfirm: false, payment: { required: false }, scheduling: { payForPreferred: false } });
    expect(await refusal(begin(t, token))).toContain("sent as a request");
  });

  it.each([{ mode: "capacity" as const, cleaners: 0 }, { mode: "request" as const, cleaners: 2 }])("takes the deposit, promises no time, and makes no visit ($mode, $cleaners cleaners)", async (options) => {
    const { t, c } = await shop(options);
    const token = await toCheckout(t, c);
    expect(await see(t, token)).toMatchObject({ request: false, timeToConfirm: true, payment: { required: true, canPayByCard: true }, quote: { dueNowCents: 7000 }, blockers: ["The payment hasn't been received."], schedule: { preferredOnly: true, windowLabel: expect.stringMatching(/^About \d+:\d\d [AP]M, once the team confirms it$/) } });
    // It can't be sent or confirmed without paying.
    expect(await refusal(t.mutation(api.bookingSessions.confirm, { token }))).toContain("needs its payment first");
    expect(await refusal(t.mutation(api.bookingSessions.sendRequest, { token }))).toContain("confirmed directly");

    const paymentId = await begin(t, token);
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId })).toEqual({ ok: true });
    await settlePayment(t, paymentId);

    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(0);
    expect(got.payments.map((p) => [p.status, p.amountCents])).toEqual([["succeeded", 7000]]);
    expect(got.sessions[0]).toMatchObject({ status: "requested", timeToConfirm: true, confirmationState: "requested" });
    expect(got.tasks.filter((x) => x.key === `booking-time:${got.sessions[0]!._id}`)).toMatchObject([{ status: "open", nextAction: expect.stringContaining("$70.00 was received") }]);
    expect(got.messages.filter((m) => m.bookingSessionId)).toMatchObject([{ purpose: "booking_request_received", subject: expect.stringContaining("isn't confirmed yet"), body: expect.stringContaining("$70.00") }]);
    expect(await see(t, token)).toMatchObject({ status: "requested", timeToConfirm: true, payment: { paidCents: 7000 } });
    expect((await c.as.query(api.bookingExperiences.overview, { companyId: c.companyId })).needsAttention).toBe(1);

    // The provider's notice again, and the customer coming back: nothing is made twice or turned into a problem.
    await t.mutation(internal.bookingOps.finalize, { sessionId: got.sessions[0]!._id });
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId });
    await soon(t);
    expect(await session(t, c)).toMatchObject({ status: "requested", timeToConfirm: true });
    expect(await refusal(begin(t, token))).not.toBeNull();
    expect((await records(t, c.companyId)).payments).toHaveLength(1);
  });

  it("makes one visit on the paid invoice when a person confirms, at the time asked for or another", async () => {
    const { t, c } = await shop();
    for (const who of ["dana", "lee"]) await settlePayment(t, await begin(t, await toCheckout(t, c, who)));
    const rows = (await c.as.query(api.bookingExperiences.sessions, { companyId: c.companyId })).filter((r) => r.confirmTime);
    expect(rows).toHaveLength(2);
    const [asked, other] = rows;
    const first = await confirm(c, asked!.id, asked!.confirmTime!.date, asked!.confirmTime!.minute);
    expect(await refusal(confirm(c, asked!.id, asked!.confirmTime!.date, asked!.confirmTime!.minute))).toContain("no time waiting");
    const next = await confirm(c, other!.id, asked!.confirmTime!.date, 15 * 60);

    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(2);
    for (const [row, made] of [[asked!, first], [other!, next]] as const) {
      const saved = got.sessions.find((s) => s._id === row.id)!;
      const job = got.jobs.find((j) => j._id === made.jobId)!;
      const invoice = got.invoices.find((i) => i._id === saved.invoiceId)!;
      expect(saved).toMatchObject({ status: "confirmed", jobId: job._id, schedule: { startsAt: job.startsAt, preferredOnly: false } });
      expect(saved.timeToConfirm).toBeUndefined();
      expect(invoice).toMatchObject({ jobId: job._id, dueAt: job.startsAt, totals: { totalCents: 14000, paidCents: 7000 } });
      expect(got.tasks.find((x) => x.key === `booking-time:${row.id}`)).toMatchObject({ status: "done" });
      expect(got.messages.filter((m) => m.bookingSessionId === row.id && m.purpose === "booking_confirmation")).toHaveLength(1);
    }
    expect(got.invoices).toHaveLength(2);
    expect((await c.as.query(api.bookingExperiences.overview, { companyId: c.companyId })).needsAttention).toBe(0);
  });

  it("confirms nothing in the past, for a refunded payment, or for another company", async () => {
    const { t, c } = await shop();
    await settlePayment(t, await begin(t, await toCheckout(t, c)));
    const row = await session(t, c);
    expect(await refusal(confirm(c, row._id, "2020-01-01", 600))).toContain("hasn't passed");
    expect(await refusal(confirm(c, row._id, "not a day", 600))).toContain("Choose a date");
    const other = await bookingCompany(t, { ...ALPHA, owner: "owner-other", handle: "other-clean", cleaners: 0 });
    expect(await refusal(confirm(other, row._id, row.schedule!.date, 600))).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(row.paymentId!, { refundedCents: 7000 }));
    expect(await refusal(confirm(c, row._id, row.schedule!.date, 600))).toContain("refunded");
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
  });

  it("stops an open card form when the Owner turns this off, and keeps its word to someone who already paid", async () => {
    const { t, c } = await shop();
    const stopped = await toCheckout(t, c, "stopped");
    const open = await begin(t, stopped);
    const late = await toCheckout(t, c, "late");
    const sent = await begin(t, late);
    await saveRules(c, { scheduling: RULES });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token: stopped, paymentId: open })).toMatchObject({ ok: false });
    // This card was already on its way when the setting changed.
    await settlePayment(t, sent);
    expect(await see(t, late)).toMatchObject({ status: "requested", timeToConfirm: true, payment: { paidCents: 7000 } });
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
  });

  it("holds a real time as soon as a cleaner can be held, and books it on payment", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    const cleanerId = await dispatchCleaner(c.as, c.companyId, "Cleaner 1", { areas: ["02108"] });
    await c.as.mutation(api.availability.setWeek, { companyId: c.companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 7 * 60, endMinute: 20 * 60 })) });
    await pickTime(t, token);
    await accept(t, token);
    expect(await see(t, token)).toMatchObject({ timeToConfirm: false, schedule: { preferredOnly: false }, payment: { required: true } });
    await settlePayment(t, await begin(t, token));
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
  });

  it("never takes money for what has no firm price, or a place that isn't served", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    const paymentId = await begin(t, token);
    await saveCoverage(c, { serviceAreas: ["02109"] });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId })).toMatchObject({ ok: false });
    await saveCoverage(c, { serviceAreas: ["02108"] });
    await editForm(c, (def) => { def.behavior.mode = "estimate_request"; def.behavior.paymentPolicyId = null; });
    const estimate = await startBooking(t, c, "02108", "estimate");
    await toAccepted(t, c, estimate, { email: "estimate@example.com" });
    await giveDetails(t, estimate);
    expect(await see(t, estimate)).toMatchObject({ request: true, timeToConfirm: false, payment: { required: false } });
  });

  it("waits for the details of someone who paid first, then asks the office for the time", async () => {
    const { t, c } = await shop();
    await editForm(c, (def) => { def.behavior.detailsTiming = "after_payment"; });
    const token = await startBooking(t, c, "02108", "early");
    await toAccepted(t, c, token);
    await settlePayment(t, await begin(t, token));
    expect(await session(t, c)).toMatchObject({ status: "active", paymentState: "succeeded" });
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ status: "requested", timeToConfirm: true });
  });

  it("tells the Owner on the form's checklist what this means", async () => {
    const { c } = await shop();
    const words = async () => (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items.map((i) => i.message).join(" ");
    expect(await words()).toContain("customers pay for a time that isn't confirmed yet");
    await saveRules(c, { scheduling: RULES });
    expect(await words()).toContain("Payment is skipped until open times are available");
  });
});

describe("a payment refunded before there is a visit", () => {
  /** The Owner's refund in Revenue, carried out by Stripe. */
  async function refund(t: T, c: BookingCompany, paymentId: Id<"payments">, amountCents: number) {
    const args = { companyId: c.companyId, paymentId, amountCents, alsoCredit: false };
    const plan = await c.as.query(api.finance.refundPreview, args);
    await c.as.mutation(api.finance.requestRefund, { ...args, reason: "We can't cover that day", bindsTo: plan.bindsTo, clientKey: `refund-key-${(keys += 1)}-0000` });
    await soon(t);
  }

  it("closes the booking for the office and the customer, once all of it is back", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    const paymentId = await begin(t, token);
    await settlePayment(t, paymentId);
    // Part of it back changes nothing: they still have a paid booking.
    await refund(t, c, paymentId, 2000);
    expect(await session(t, c)).toMatchObject({ status: "requested", timeToConfirm: true });
    await refund(t, c, paymentId, 5000);

    const got = await records(t, c.companyId);
    expect(got.sessions[0]).toMatchObject({ status: "cancelled", confirmationState: "cancelled" });
    expect(got.sessions[0]!.timeToConfirm).toBeUndefined();
    expect(got.invoices).toMatchObject([{ status: "void" }]);
    expect(got.tasks.find((x) => x.key === `booking-time:${got.sessions[0]!._id}`)).toMatchObject({ status: "done" });
    expect((await c.as.query(api.bookingExperiences.overview, { companyId: c.companyId })).needsAttention).toBe(0);
    expect((await c.as.query(api.bookingExperiences.sessions, { companyId: c.companyId }))[0]).toMatchObject({ status: "cancelled", confirmTime: null });
    expect(await see(t, token)).toMatchObject({ status: "cancelled", timeToConfirm: false });
    expect(await refusal(confirm(c, got.sessions[0]!._id, got.sessions[0]!.schedule!.date, 600))).toContain("no time waiting");
    // A late notice about the payment opens nothing again.
    await t.mutation(internal.bookingOps.finalize, { sessionId: got.sessions[0]!._id });
    expect((await session(t, c)).status).toBe("cancelled");
  });

  it("never becomes a free visit when the customer adds their details afterwards", async () => {
    const { t, c } = await shop({ cleaners: 2 });
    await editForm(c, (def) => { def.behavior.detailsTiming = "after_payment"; });
    const token = await startBooking(t, c, "02108", "early");
    await toAccepted(t, c, token);
    const paymentId = await begin(t, token);
    await settlePayment(t, paymentId);
    expect(await session(t, c)).toMatchObject({ status: "active", paymentState: "succeeded" });
    await refund(t, c, paymentId, 7000);
    await giveDetails(t, token).catch(() => null);
    await t.mutation(internal.bookingOps.finalize, { sessionId: (await session(t, c))._id });
    await settle(t);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(0);
    expect(got.sessions[0]).toMatchObject({ status: "cancelled" });
    expect(await t.run(async (ctx) => (await ctx.db.query("bookingHolds").collect()).filter((hold) => hold.status === "held"))).toEqual([]);
  });

  it("leaves a booking that already has its visit alone", async () => {
    const { t, c } = await shop({ cleaners: 2 });
    const token = await toCheckout(t, c);
    const paymentId = await begin(t, token);
    await settlePayment(t, paymentId);
    expect(await session(t, c)).toMatchObject({ status: "confirmed" });
    await refund(t, c, paymentId, 7000);
    const got = await records(t, c.companyId);
    expect([got.sessions[0]!.status, got.jobs.length, got.invoices[0]!.status]).toEqual(["confirmed", 1, "open"]);
  });
});
