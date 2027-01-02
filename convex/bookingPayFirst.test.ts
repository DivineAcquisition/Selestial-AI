/**
 * @vitest-environment edge-runtime
 *
 * Paid bookings for a company with no active cleaner (`scheduling.payForPreferred`): its opening hours are booked one
 * visit at a time, and paying the deposit confirms the time. Off, such a booking is a request that takes no money. Stripe is a stand-in: this proves Selestial's handling, not that Stripe took a card.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ADDRESS, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, deepSpec, connectStripe, editForm, giveDetails, records, saveRules, see, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { dispatchCleaner, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import type { Spec } from "./lib/services/spec";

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
  await saveRules(c, { scheduling: { ...RULES, mode: options.mode ?? "capacity", payForPreferred: options.payFirst !== false } });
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

const taken = async (t: T, token: string, startsAt: number) => t.mutation(api.bookingSessions.chooseTime, { token, startsAt });

describe("paid bookings with no active cleaner", () => {
  it("takes the deposit without anyone choosing it, and gives no visit away on a form that lets customers pay later", async () => {
    const { t, c } = await shop();
    await saveRules(c, { scheduling: RULES });
    expect(await see(t, await toCheckout(t, c))).toMatchObject({ request: false, payment: { required: true }, quote: { dueNowCents: 7000 } });
    await choosePolicy(c, null);
    expect(await see(t, await toCheckout(t, c, "later"))).toMatchObject({ request: true, payment: { required: false }, schedule: { preferredOnly: true } });
  });

  it("is a request that takes no money when the Owner turns this off", async () => {
    const { t, c } = await shop({ payFirst: false });
    const token = await toCheckout(t, c);
    expect(await see(t, token)).toMatchObject({ request: true, payment: { required: false } });
    expect(await refusal(begin(t, token))).toContain("sent as a request");
  });

  it("holds the time, takes the deposit, and confirms the visit by itself", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    expect(await see(t, token)).toMatchObject({ request: false, payment: { required: true, canPayByCard: true }, quote: { dueNowCents: 7000 }, states: { capacity: "held" }, blockers: ["The payment hasn't been received."], schedule: { preferredOnly: false, windowLabel: expect.stringMatching(/^Arrives/) } });
    expect(await refusal(t.mutation(api.bookingSessions.confirm, { token }))).toContain("needs its payment first");
    const paymentId = await begin(t, token);
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId })).toEqual({ ok: true });
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
    await settlePayment(t, paymentId);

    // The provider's notice again changes nothing.
    await t.mutation(internal.bookingOps.finalize, { sessionId: (await session(t, c))._id });
    const got = await records(t, c.companyId);
    expect(await see(t, token)).toMatchObject({ status: "confirmed", payment: { paidCents: 7000 } });
    expect(got.jobs).toMatchObject([{ status: "scheduled", startsAt: got.sessions[0]!.schedule!.startsAt }]);
    expect(got.invoices).toMatchObject([{ jobId: got.jobs[0]!._id, totals: { totalCents: 14000, paidCents: 7000 } }]);
    expect(got.messages.filter((m) => m.bookingSessionId)).toMatchObject([{ purpose: "booking_confirmation" }]);
    // Nobody is on it yet, and the office is told so.
    expect(got.tasks.filter((x) => x.about?.id === got.jobs[0]!._id).length).toBeGreaterThan(0);
  });

  it("books one visit at a time: a held or booked time is offered to nobody else", async () => {
    const { t, c } = await shop();
    const [first, second] = [await toCheckout(t, c, "dana"), await startBooking(t, c, "02108", "lee")];
    const at = (await see(t, first)).schedule!.startsAt;
    await toAccepted(t, c, second, { email: "lee@example.com" });
    await giveDetails(t, second);
    expect((await see(t, second)).schedule!.startsAt).not.toBe(at);
    expect(await taken(t, second, at)).toMatchObject({ ok: false });
    await settlePayment(t, await begin(t, first));
    // Booked now, not only held: still nobody else's, nor is a time that would run into it.
    for (const start of [at, at + 60 * 60_000]) expect(await taken(t, second, start)).toMatchObject({ ok: false });
    await settlePayment(t, await begin(t, second));
    const { jobs } = await records(t, c.companyId);
    expect(jobs).toHaveLength(2);
    const [a, b] = [...jobs].sort((x, y) => x.startsAt - y.startsAt);
    expect(b!.startsAt).toBeGreaterThanOrEqual(a!.endsAt);
  });

  it("gives way to a cleaner's own hours as soon as one is active", async () => {
    const { t, c } = await shop();
    const cleanerId = await dispatchCleaner(c.as, c.companyId, "Cleaner 1", { areas: ["02108"] });
    await c.as.mutation(api.availability.setWeek, { companyId: c.companyId, cleanerId, windows: [{ weekday: 3, startMinute: 9 * 60, endMinute: 13 * 60 }] });
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    const { schedule } = await see(t, token);
    expect(new Date(`${schedule!.date}T12:00:00Z`).getUTCDay()).toBe(3);
    // Where that cleaner doesn't work, nobody ever could: the opening hours are booked, not a calendar full for good.
    const elsewhere = await startBooking(t, c, "02109", "elsewhere");
    await toAccepted(t, c, elsewhere, { email: "else@example.com" });
    expect(await see(t, elsewhere)).toMatchObject({ request: false, states: { capacity: "held" }, payment: { required: true } });
  });

  async function deep(t: T, extra: Spec["questions"] = [], patch: Record<string, unknown> = {}) {
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1, everyDay: true, spec: deepSpec(extra) });
    await connectStripe(c, stripe, () => settle(t));
    await choosePolicy(c, HALF);
    await saveRules(c, { scheduling: { ...RULES, ...patch } });
    const token = await startBooking(t, c);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, sizeKey: "area-0-1000" });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    return { c, token };
  }
  const openDays = async (t: T, token: string) => (await t.query(api.bookingSessions.days, { token }))!.days.filter((day) => day.available);

  it("goes from the service straight to a date and a time, with the size already given and a crew bigger than the team", async () => {
    const t = start();
    const { c, token } = await deep(t);
    expect(await see(t, token)).toMatchObject({ request: false, quote: { outcome: "firm", grandTotalCents: 22000, dueNowCents: 11000 } });
    const day = (await openDays(t, token))[0]!;
    const slot = (await t.query(api.bookingSessions.slots, { token, date: day.date }))!.find((s) => s.available)!;
    expect(slot).toMatchObject({ preferredOnly: false });
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })).toMatchObject({ ok: true });
    // The size isn't asked again, and the way in is the form's own private question.
    expect((await see(t, token)).questions.map((q) => q.id)).toEqual(["pets", "parking", "access"]);
    const priced = (await see(t, token)).quote!;
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: priced.inputHash, grandTotalCents: priced.grandTotalCents!, dueNowCents: priced.dueNowCents });
    await giveDetails(t, token);
    await settlePayment(t, await begin(t, token));
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
    const words = (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items.map((i) => i.message).join(" ");
    expect(words).toContain('"Deep clean" needs 2 cleaners, and only 1 fits. Customers who choose it book your opening hours');
  });

  it("asks for a preferred time, not a calendar full for good, when the Owner takes no bookings without a crew", async () => {
    const t = start();
    const { token } = await deep(t, [], { payForPreferred: false });
    const day = (await openDays(t, token))[0]!;
    expect((await t.query(api.bookingSessions.slots, { token, date: day.date }))!.some((s) => s.available && s.preferredOnly)).toBe(true);
  });

  it("asks what else the service must know with the address, and sends a booking a person must see as a request", async () => {
    const t = start();
    const { token } = await deep(t, [{ id: "empty", label: "Will the home be empty", kind: "yes_no", required: true, options: [], walkthroughIf: { equals: "no" } }]);
    expect((await see(t, token)).questions.at(-1)).toMatchObject({ id: "service:empty", type: "yes_no", required: true });
    const send = (answers: Record<string, string | boolean>) => t.mutation(api.bookingSessions.setDetails, { token, address: ADDRESS, answers: { pets: "No pets", ...answers } });
    expect(await send({})).toMatchObject({ complete: false });
    expect(await send({ "service:empty": true })).toMatchObject({ complete: true });
    expect(await see(t, token)).toMatchObject({ request: false });
    await send({ "service:empty": false });
    expect(await see(t, token)).toMatchObject({ request: true, requestWords: expect.stringContaining("see the property first"), payment: { required: false } });
  });

  it("asks a person for a time when the one they paid for was taken, and makes one visit on the paid invoice", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    const paymentId = await begin(t, token);
    // The hold ended while they were paying, and somebody else took the time.
    const mine = await session(t, c);
    await t.run((ctx) => ctx.db.patch(mine.schedule!.holdId!, { status: "expired", expiresAt: Date.now() - 1 }));
    const other = await startBooking(t, c, "02108", "lee");
    await toAccepted(t, c, other, { email: "lee@example.com" });
    expect((await see(t, other)).schedule!.startsAt).toBe(mine.schedule!.startsAt);
    await settlePayment(t, paymentId);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention", payment: { paidCents: 7000 } });
    const row = (await c.as.query(api.bookingExperiences.sessions, { companyId: c.companyId })).find((r) => r.id === mine._id)!;
    expect(row.confirmTime).toEqual({ date: mine.schedule!.date, minute: expect.any(Number) });

    expect(await refusal(confirm(c, mine._id, "2020-01-01", 600))).toContain("hasn't passed");
    expect(await refusal(confirm(c, mine._id, "not a day", 600))).toContain("Choose a date");
    const rival = await bookingCompany(t, { ...ALPHA, owner: "owner-other", handle: "other-clean", cleaners: 0 });
    expect(await refusal(confirm(rival, mine._id, row.confirmTime!.date, 600))).not.toBeNull();
    const { jobId } = await confirm(c, mine._id, row.confirmTime!.date, 15 * 60);
    expect(await refusal(confirm(c, mine._id, row.confirmTime!.date, 15 * 60))).toContain("no time waiting");
    await soon(t);

    const got = await records(t, c.companyId);
    const job = got.jobs.find((j) => j._id === jobId)!;
    expect(got.jobs).toHaveLength(1);
    expect(got.sessions.find((x) => x._id === mine._id)).toMatchObject({ status: "confirmed", jobId, schedule: { startsAt: job.startsAt } });
    expect(got.invoices.find((x) => x.bookingSessionId === mine._id)).toMatchObject({ jobId, dueAt: job.startsAt, totals: { paidCents: 7000 } });
    expect(got.tasks.find((x) => x.key === `booking-recovery:${mine._id}`)).toMatchObject({ status: "done" });
    expect(got.messages.filter((m) => m.bookingSessionId === mine._id && m.purpose === "booking_confirmation")).toHaveLength(1);
  });

  it("makes no visit for a payment that was refunded", async () => {
    const { t, c } = await shop();
    await settlePayment(t, await begin(t, await toCheckout(t, c)));
    const row = await session(t, c);
    await t.run(async (ctx) => {
      await ctx.db.patch(row._id, { status: "needs_attention", timeToConfirm: true, jobId: undefined });
      await ctx.db.patch(row.paymentId!, { refundedCents: 7000 });
    });
    expect(await refusal(confirm(c, row._id, row.schedule!.date, 600))).toContain("refunded");
  });

  it("takes the time of a booking paid while it was still a preference", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    const paymentId = await begin(t, token);
    // As one release left them: no hold, and a payment started all the same.
    const row = await session(t, c);
    await t.run(async (ctx) => {
      await ctx.db.patch(row.schedule!.holdId!, { status: "released" });
      await ctx.db.patch(row._id, { payBeforeTime: true, schedule: { ...row.schedule!, preferredOnly: true, holdId: undefined } });
    });
    await settlePayment(t, paymentId);
    expect(await see(t, token)).toMatchObject({ status: "confirmed", schedule: { preferredOnly: false } });
  });

  it("keeps a time already held when the Owner turns this off, and offers no more", async () => {
    const { t, c } = await shop();
    const paid = await begin(t, await toCheckout(t, c, "paid"));
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: false } });
    await settlePayment(t, paid);
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
    expect(await see(t, await toCheckout(t, c, "later"))).toMatchObject({ request: true, payment: { required: false } });
  });

  it("still takes no money for preferred times the Owner confirms, or an estimate", async () => {
    const { t, c } = await shop({ mode: "request" });
    expect(await see(t, await toCheckout(t, c))).toMatchObject({ request: true, payment: { required: false }, schedule: { preferredOnly: true } });
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: true } });
    await editForm(c, (def) => { def.behavior.mode = "estimate_request"; def.behavior.paymentPolicyId = null; });
    expect(await see(t, await toCheckout(t, c, "estimate"))).toMatchObject({ request: true, payment: { required: false } });
  });

  it("waits for the details of someone who paid first, then confirms", async () => {
    const { t, c } = await shop();
    await editForm(c, (def) => { def.behavior.detailsTiming = "after_payment"; });
    const token = await startBooking(t, c, "02108", "early");
    await toAccepted(t, c, token);
    await settlePayment(t, await begin(t, token));
    expect(await session(t, c)).toMatchObject({ status: "active", paymentState: "succeeded" });
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ status: "confirmed" });
  });

  it("keeps the saved access note when the details are sent again without it, and drops it for another address", async () => {
    const { t, c } = await shop();
    const token = await toCheckout(t, c);
    expect((await session(t, c)).accessNotes).toContain("4471");
    await t.mutation(api.bookingSessions.setDetails, { token, address: ADDRESS, answers: { pets: "No pets" } });
    expect(await session(t, c)).toMatchObject({ answersState: "complete", accessNotes: expect.stringContaining("4471") });
    await t.mutation(api.bookingSessions.setDetails, { token, address: { ...ADDRESS, line1: "99 Other St" }, answers: { pets: "No pets" } });
    expect((await session(t, c)).accessNotes).toBeUndefined();
  });

  it("gives a test booking what Stripe's form needs, and a customer's booking none of it", async () => {
    const { t, c } = await shop();
    const { token } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    expect((await see(t, token)).payment.testForm).toEqual({ publishableKey: "pk_test_fake", accountId: expect.stringMatching(/^acct_/) });
    expect((await see(t, await startBooking(t, c))).payment.testForm).toBeNull();
  });

  it("tells the Owner on the form's checklist what this means", async () => {
    const { c } = await shop();
    const words = async () => (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items.map((i) => i.message).join(" ");
    expect(await words()).toContain("Assign a cleaner to each visit in Dispatch");
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: false } });
    expect(await words()).toContain("Payment is skipped until open times are available");
  });
});

describe("a form published before every form took a deposit", () => {
  const older = async (t: T, cards: boolean) => {
    const c = await bookingCompany(t, { ...ALPHA, everyDay: true });
    if (cards) await connectStripe(c, stripe, () => settle(t));
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("bookingSettings").collect()) await ctx.db.patch(row._id, { paymentPolicies: [] });
      for (const row of await ctx.db.query("bookingExperienceVersions").collect()) await ctx.db.patch(row._id, { definition: { ...row.definition, behavior: { ...row.definition.behavior, paymentPolicyId: null } } });
    });
    return c;
  };

  it("takes the default deposit once cards are ready", async () => {
    const t = start();
    const token = await toCheckout(t, await older(t, true));
    expect(await see(t, token)).toMatchObject({ request: false, payment: { required: true }, quote: { dueNowCents: 3500 } });
  });

  it("takes requests until then, so nobody is stuck at a checkout and no visit is made without its deposit", async () => {
    const t = start();
    const c = await older(t, false);
    const token = await toCheckout(t, c);
    expect(await see(t, token)).toMatchObject({ request: true, requestWords: expect.stringContaining("Nothing is charged now"), payment: { required: false }, offers: [{ dueNowCents: 0, request: expect.any(String) }] });
    expect(await t.mutation(api.bookingSessions.sendRequest, { token })).toMatchObject({ ok: true });
    const got = await records(t, c.companyId);
    expect([got.jobs.length, got.payments.length, got.sessions[0]?.status]).toEqual([0, 0, "requested"]);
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
    // The hold ended while they were paying, and somebody else took the time: a person has to agree another.
    const mine = await session(t, c);
    await t.run((ctx) => ctx.db.patch(mine.schedule!.holdId!, { status: "expired", expiresAt: Date.now() - 1 }));
    await toAccepted(t, c, await startBooking(t, c, "02108", "lee"), { email: "lee@example.com" });
    await settlePayment(t, paymentId);
    const mineNow = async () => (await records(t, c.companyId)).sessions.find((x) => x._id === mine._id)!;
    // Part of it back changes nothing: they still have a paid booking.
    await refund(t, c, paymentId, 2000);
    expect(await mineNow()).toMatchObject({ status: "needs_attention", timeToConfirm: true });
    await refund(t, c, paymentId, 5000);

    const got = await records(t, c.companyId);
    expect(await mineNow()).toMatchObject({ status: "cancelled", confirmationState: "cancelled" });
    expect((await mineNow()).timeToConfirm).toBeUndefined();
    expect(got.invoices.find((x) => x.bookingSessionId === mine._id)).toMatchObject({ status: "void" });
    expect(got.tasks.find((x) => x.key === `booking-recovery:${mine._id}`)).toMatchObject({ status: "done" });
    expect((await c.as.query(api.bookingExperiences.overview, { companyId: c.companyId })).needsAttention).toBe(0);
    expect((await c.as.query(api.bookingExperiences.sessions, { companyId: c.companyId })).find((x) => x.id === mine._id)).toMatchObject({ status: "cancelled", confirmTime: null });
    expect(await see(t, token)).toMatchObject({ status: "cancelled" });
    expect(await refusal(confirm(c, mine._id, mine.schedule!.date, 600))).toContain("no time waiting");
    // A late notice about the payment opens nothing again.
    await t.mutation(internal.bookingOps.finalize, { sessionId: mine._id });
    expect((await mineNow()).status).toBe("cancelled");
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
