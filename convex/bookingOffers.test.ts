/**
 * @vitest-environment edge-runtime
 *
 * One booking says one thing everywhere (docs/booking/00-architecture.md, section 10): the amount on the card is the
 * amount accepted and charged, a request never advertises a deposit, a price that only waited for a date reserves the
 * time once there is one, and a plan is never called "One time". Each group failed before its repair. The amounts are
 * the audit's fixtures. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, giveDetails, pickTime, records, saveCoverage, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { busySpec, chooseOn, fillDay, flatSpec, HALF, offerToo, openDay, packageSpec, RULES, shopWith, toCalendar } from "../tests/offerHarness";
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
  vi.unstubAllGlobals();
  setStripeTransportForTests(null);
});

/** Ten cleaners, a 50% deposit through Stripe, and no tax. */
async function shop(spec = busySpec(), options: Parameters<typeof shopWith>[1] & { policy?: typeof HALF | null } = {}) {
  // Each shop is a backend of its own, so it gets a bank of its own too.
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await shopWith(spec, options);
  await connectStripe(c, stripe, () => settle(t));
  if (options.policy !== null) await choosePolicy(c, options.policy ?? HALF);
  return { t, c };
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
describe("the amount on the card is the amount accepted", () => {
  it.each([
    { full: 5, total: 20000, now: 10000 },
    { full: 9, total: 22000, now: 11000 },
  ])("fifty percent down on a day with $full of 10 cleaners booked: $total cents, $now of them now", async ({ full, total, now }) => {
    const { t, c } = await shop();
    const token = await toCalendar(t, c);
    const date = await openDay(t, token, 2);
    await fillDay(t, c, date, full);
    expect((await chooseOn(t, token, date)).result).toMatchObject({ ok: true, preferredOnly: false });
    const split = { grandTotalCents: total, dueNowCents: now, balanceCents: total - now };
    const view = await see(t, token);
    expect(view.quote).toMatchObject(split);
    expect(view.offers[0]).toMatchObject(split);
    await accept(t, token);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ accepted: { grandTotalCents: total, dueNowCents: now }, states: { quote: "firm" } });
    const paymentId = await startPay(t, token);
    const got = await records(t, c.companyId);
    expect(got.invoices).toMatchObject([{ totals: { totalCents: total }, depositCents: now }]);
    expect(got.payments).toMatchObject([{ amountCents: now }]);
    await paid(t, paymentId);
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ totals: { totalCents: total, paidCents: now, balanceCents: total - now } }]);
  });

  it("prices the services beside it for the same day, and says when a price still waits for a date", async () => {
    const { t, c } = await shop(flatSpec());
    const busyKey = await offerToo(c, busySpec());
    const token = await toCalendar(t, c);
    const busy = async () => (await see(t, token)).offers.find((o) => o.serviceKey === busyKey)!;
    expect(await busy()).toMatchObject({ outcome: "estimate", grandTotalCents: 20000, dueNowCents: 0, pendingDate: true });
    const date = await openDay(t, token, 2);
    await fillDay(t, c, date, 9);
    await chooseOn(t, token, date);
    expect(await busy()).toMatchObject({ outcome: "firm", grandTotalCents: 22000, dueNowCents: 11000, balanceCents: 11000, pendingDate: false });
  });

  it("asks again when the day fills after the price was accepted, and never reprices what was paid", async () => {
    const { t, c } = await shop();
    const token = await toCalendar(t, c);
    const date = await openDay(t, token, 2);
    await fillDay(t, c, date, 5);
    await chooseOn(t, token, date);
    await accept(t, token);
    // The day gets a little busier without reaching the threshold: the same price, so nothing to accept again.
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("jobs").first())!._id, { requiredCrew: 6 }));
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ states: { quote: "firm" }, quote: { grandTotalCents: 20000 } });
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("jobs").first())!._id, { requiredCrew: 9 }));
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-busy-0000" })).toMatchObject({ refused: expect.stringContaining("ccept") });
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ states: { quote: "changed" }, quote: { grandTotalCents: 22000, dueNowCents: 11000 }, accepted: { grandTotalCents: 20000 } });
    await accept(t, token);
    const paymentId = await startPay(t, token);
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("jobs").first())!._id, { requiredCrew: 1 }));
    await paid(t, paymentId);
    expect(await see(t, token)).toMatchObject({ status: "confirmed", quote: { grandTotalCents: 22000 }, payment: { paidCents: 11000 } });
  });

  it("asks again when the service changed for another at the very same price", async () => {
    const { t, c } = await shop(flatSpec());
    const twin = await offerToo(c, flatSpec({ name: "Flat clean, no kitchen", included: [{ id: "x", label: "Dust shelves", section: "Living areas", requiresPhoto: false }] }));
    const token = await toCalendar(t, c);
    const { slot } = await chooseOn(t, token, await openDay(t, token, 1));
    await accept(t, token);
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: twin, addOns: [], answers: {} });
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
    await giveDetails(t, token);
    const view = await see(t, token);
    expect(view.quote).toMatchObject({ serviceKey: twin, grandTotalCents: 20000 });
    expect(view.states.quote).toBe("changed");
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-twin-0000" })).toMatchObject({ refused: expect.stringContaining("ccept") });
  });
});

describe("the time accepted is the time booked", () => {
  it("refuses to accept a time that was changed in another tab, a time nobody holds any more, and no time at all", async () => {
    const { t, c } = await shop(flatSpec());
    const token = await toCalendar(t, c);
    const accepts = async (startsAt?: number) => {
      const { quote } = await see(t, token);
      return t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote!.inputHash, grandTotalCents: quote!.grandTotalCents!, dueNowCents: quote!.dueNowCents, ...(startsAt ? { startsAt } : {}) });
    };
    expect(await accepts()).toMatchObject({ ok: false, why: expect.stringContaining("Choose a date and an arrival time") });
    const monday = (await chooseOn(t, token, await openDay(t, token, 1), 2)).slot;
    const other = (await chooseOn(t, token, await openDay(t, token, 2), 1)).slot;
    // The first tab still shows its own time.
    expect(await accepts(monday.startsAt)).toMatchObject({ ok: false, why: expect.stringContaining("time changed") });
    expect((await see(t, token)).accepted).toBeNull();
    expect(await accepts(other.startsAt)).toMatchObject({ ok: true });
    await giveDetails(t, token);
    // Another tab picks another time on the same day after this one was accepted: it has to be accepted too.
    const date = (await see(t, token)).schedule!.date;
    await chooseOn(t, token, date, 3);
    expect((await see(t, token)).states.quote).toBe("changed");
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-tabs-0000" })).toMatchObject({ refused: expect.stringContaining("ccept") });
    // The hold ends before the customer presses Continue.
    const session = (await records(t, c.companyId)).sessions[0]!;
    await t.run(async (ctx) => ctx.db.patch(session.schedule!.holdId!, { status: "expired", expiresAt: NOW - 1 }));
    expect(await accepts(session.schedule!.startsAt)).toMatchObject({ ok: false, why: expect.stringContaining("no longer held") });
  });

  it("keeps the time already held when another can't be", async () => {
    const { t, c } = await shop(flatSpec(), { cleaners: 1 });
    const mine = await toCalendar(t, c, { visitor: "mine" });
    const theirs = await toCalendar(t, c, { visitor: "theirs", email: "lee@example.com" });
    const date = await openDay(t, mine, 1);
    const next = await openDay(t, mine, 2);
    const kept = (await chooseOn(t, mine, date)).slot;
    const wanted = (await t.query(api.bookingSessions.slots, { token: mine, date: next }))!.find((s) => s.available)!;
    expect(await t.mutation(api.bookingSessions.chooseTime, { token: theirs, startsAt: wanted.startsAt })).toMatchObject({ ok: true });
    expect(await t.mutation(api.bookingSessions.chooseTime, { token: mine, startsAt: wanted.startsAt })).toMatchObject({ ok: false });
    expect(await see(t, mine)).toMatchObject({ schedule: { startsAt: kept.startsAt }, states: { capacity: "held" } });
  });
});

describe("a request says it is one, and never advertises a deposit", () => {
  const outcomes = async (t: T, token: string) => {
    const view = await see(t, token);
    return { offer: view.offers[0]!.outcomeFor, booking: view.outcome, view };
  };
  const REQUEST = { kind: "request", dueNowCents: 0, laterCents: 0, reserves: false };

  it.each([
    { name: "nobody has said when they work", setup: { cleaners: 0 }, mode: "capacity" as const },
    { name: "the company takes preferred times", setup: { cleaners: 2 }, mode: "request" as const },
  ])("when $name, before and after a time is chosen", async ({ setup, mode }) => {
    const { t, c } = await shop(flatSpec(), setup);
    await saveRules(c, { scheduling: { ...RULES, mode, payForPreferred: false } });
    const token = await toCalendar(t, c);
    const before = await outcomes(t, token);
    expect(before.offer).toMatchObject({ ...REQUEST, reason: "preferred_time", badge: "Request a time" });
    expect(before.view.offers[0]).toMatchObject({ dueNowCents: 0, request: expect.any(String) });
    expect((await chooseOn(t, token, await openDay(t, token, 1))).result).toMatchObject({ ok: true, preferredOnly: true });
    const after = await outcomes(t, token);
    expect(after.offer).toMatchObject({ ...REQUEST, reason: "preferred_time" });
    expect(after.booking).toMatchObject({ ...REQUEST, reason: "preferred_time" });
    expect(after.view.quote).toMatchObject({ grandTotalCents: 20000, dueNowCents: 0 });
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.sendRequest, { token });
    await t.mutation(api.bookingSessions.sendRequest, { token }).catch(() => undefined);
    const got = await records(t, c.companyId);
    expect([got.jobs, got.invoices, got.payments, got.holds].map((r) => r.length)).toEqual([0, 0, 0, 0]);
    expect(got.tasks.filter((x) => x.key?.startsWith("booking-request:"))).toHaveLength(1);
  });

  it("a staffed day that is full is unavailable, not a request", async () => {
    const { t, c } = await shop(flatSpec(), { cleaners: 1 });
    const mine = await toCalendar(t, c, { visitor: "mine" });
    const date = await openDay(t, mine, 1);
    await fillDay(t, c, date, 1);
    expect((await t.query(api.bookingSessions.slots, { token: mine, date }))!.every((s) => !s.available && !s.preferredOnly)).toBe(true);
    expect((await t.query(api.bookingSessions.days, { token: mine }))!.days.find((d) => d.date === date)).toMatchObject({ available: false });
    expect((await outcomes(t, mine)).offer).toMatchObject({ kind: "book_and_pay", dueNowCents: 10000, laterCents: 10000, conditional: expect.stringContaining("time is held") });
  });

  it("holds pooled capacity without naming a cleaner, and the split stops being conditional", async () => {
    const { t, c } = await shop(flatSpec());
    const token = await toCalendar(t, c);
    await pickTime(t, token);
    const { booking, view } = await outcomes(t, token);
    expect(booking).toMatchObject({ kind: "book_and_pay", dueNowCents: 10000, laterCents: 10000, laterWords: "Invoiced after the visit", reserves: true, conditional: null });
    expect(view.states.capacity).toBe("held");
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
  });

  it("a service with nothing to pay says so, with the company's own terms", async () => {
    const NONE = { id: "later", label: "Pay later", kind: "none" as const, balanceTerms: "We send an invoice on the first of the month." };
    const { t, c } = await shop(flatSpec(), { policy: null });
    await choosePolicy(c, NONE);
    const token = await toCalendar(t, c);
    await pickTime(t, token);
    expect((await outcomes(t, token)).booking).toMatchObject({ kind: "book", badge: "Nothing due today", dueNowCents: 0, laterCents: 20000, laterWords: NONE.balanceTerms });
  });

  it("an address still being checked, and terms nobody approved, are requests with nothing due", async () => {
    const { t, c } = await shop(flatSpec());
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("bookingExperienceVersions").collect()) await ctx.db.patch(row._id, { definition: { ...row.definition, behavior: { ...row.definition.behavior, serviceAgreements: [{ serviceKey: c.serviceKey, state: "NH", agreementId: "terms-nh" }] } } });
    });
    const token = await toCalendar(t, c);
    await pickTime(t, token);
    await giveDetails(t, token);
    expect((await outcomes(t, token)).booking).toMatchObject({ ...REQUEST, reason: "agreement" });
    // What it was holding goes back to the calendar: a request reserves nobody.
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toHaveLength(0);

    const far = await shop(flatSpec());
    await saveCoverage(far.c, { radii: [{ id: "main", label: "Main", lat: 42.3584, lng: -71.0636, miles: 5 }] });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ result: { addressMatches: [] } })));
    const waiting = await toCalendar(far.t, far.c);
    await pickTime(far.t, waiting);
    await giveDetails(far.t, waiting);
    expect((await outcomes(far.t, waiting)).booking).toMatchObject({ ...REQUEST, reason: "area_check" });
  });

  it("reserves and charges for an opening-hours time when the Owner takes bookings without a cleaner", async () => {
    const { t, c } = await shop(flatSpec(), { cleaners: 0 });
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: true } });
    const token = await toCalendar(t, c);
    expect((await outcomes(t, token)).offer).toMatchObject({ kind: "book_and_pay", dueNowCents: 10000 });
    await chooseOn(t, token, await openDay(t, token, 1));
    expect((await outcomes(t, token)).booking).toMatchObject({ kind: "book_and_pay", dueNowCents: 10000, reserves: true });
    expect((await records(t, c.companyId)).holds).toMatchObject([{ status: "held" }]);
    const offers = (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).offers;
    expect(offers[c.serviceKey]).toMatchObject({ kind: "book", why: expect.stringContaining("one visit at a time"), link: { href: "/app/cleaners" } });
  });

  it("tells the Owner which offers become requests, why, and where that is changed", async () => {
    const { c } = await shop(flatSpec(), { cleaners: 0 });
    // The opening hours are booked with a deposit unless the Owner turns that off.
    await saveRules(c, { scheduling: { ...RULES, payForPreferred: false } });
    const said = async (): Promise<unknown> => (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).offers[c.serviceKey];
    expect(await said()).toMatchObject({ kind: "request", badge: "Request a time", why: expect.stringContaining("No ready cleaner has said when they work"), link: { href: "/app/cleaners" } });
    await saveRules(c, { scheduling: { ...RULES, mode: "request" } });
    expect(await said()).toMatchObject({ kind: "request", why: expect.stringContaining("preferred times"), link: { href: expect.stringContaining("panel=rules") } });
    const plan = await offerToo(c, packageSpec());
    expect((await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).offers[plan]).toMatchObject({ kind: "request", why: expect.stringContaining("Monthly plans"), link: { href: "/app/services" } });
  });
});

describe("a price that only waited for a date reserves the time", () => {
  it("holds a real time for a demand-priced service, from the calendar to the visit", async () => {
    const { t, c } = await shop();
    const token = await toCalendar(t, c);
    expect((await see(t, token)).request).toBe(false);
    const days = (await t.query(api.bookingSessions.days, { token }))!;
    expect(days.capacity).toBe(true);
    const date = days.days.filter((d) => d.available)[1]!.date;
    expect((await t.query(api.bookingSessions.slots, { token, date }))!.every((s) => !s.preferredOnly)).toBe(true);
    expect((await chooseOn(t, token, date)).result).toMatchObject({ ok: true, preferredOnly: false });
    expect((await records(t, c.companyId)).holds).toMatchObject([{ status: "held" }]);
    expect(await see(t, token)).toMatchObject({ request: false, quote: { outcome: "firm", dueNowCents: 10000 }, schedule: { preferredOnly: false } });
    await accept(t, token);
    await giveDetails(t, token);
    await paid(t, await startPay(t, token));
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
  });

  it("gives the last crew to one of two customers", async () => {
    const { t, c } = await shop(busySpec(), { cleaners: 1 });
    const a = await toCalendar(t, c, { visitor: "a", email: "a@example.com" });
    const b = await toCalendar(t, c, { visitor: "b", email: "b@example.com" });
    const date = await openDay(t, a, 1);
    const slot = (await t.query(api.bookingSessions.slots, { token: a, date }))!.find((s) => s.available)!;
    const results = await Promise.all([a, b].map((token) => t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })));
    expect(results.filter((r) => "ok" in r && r.ok)).toHaveLength(1);
    expect((await records(t, c.companyId)).holds.filter((h) => h.status === "held")).toHaveLength(1);
  });

  it("keeps a genuine estimate and a walkthrough as requests, whatever the date", async () => {
    const hourly = await shop(flatSpec({ name: "By the hour", pricing: { method: "hourly_per_cleaner", rateCents: 5000, minimumHours: 2, incrementMinutes: 30, estimatedLaborMinutes: 120 } }));
    const visit = await shop(flatSpec({ name: "Seen first", pricing: { method: "custom_quote", fromCents: 50000, laborMinutes: 120 } }));
    for (const [{ t, c }, reason] of [[hourly, "estimated_price"], [visit, "service"]] as const) {
      const token = await toCalendar(t, c);
      expect((await chooseOn(t, token, await openDay(t, token, 1))).result).toMatchObject({ ok: true, preferredOnly: true });
      expect((await see(t, token)).outcome).toMatchObject({ kind: "request", reason, dueNowCents: 0 });
      expect((await records(t, c.companyId)).holds).toHaveLength(0);
    }
  });

  it("lets go of the time when a choice makes it a request, and takes it again when it stops being one", async () => {
    const spec = flatSpec();
    const { t, c } = await shop({ ...spec, modifiers: { ...spec.modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 0 } }] } } });
    const token = await toCalendar(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    const live = async () => (await records(t, c.companyId)).holds.filter((h) => h.status === "held").length;
    expect(await live()).toBe(1);
    // The same length, the same crew, the same price: only the promise is different.
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: "every_14_days", addOns: [], answers: {} });
    expect(await live()).toBe(0);
    expect((await see(t, token)).outcome).toMatchObject({ kind: "request", reason: "recurring" });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    expect(await live()).toBe(1);
    expect(await see(t, token)).toMatchObject({ request: false, schedule: { preferredOnly: false }, outcome: { kind: "book_and_pay" } });
  });
});

describe("how often, and what one price buys", () => {
  const plans = [
    { name: "every 14 days, billed by the month", spec: packageSpec(), schedule: undefined, cadence: { kind: "monthly_schedule", visits: "Every 14 days", price: "per calendar month" } },
    { name: "twice per calendar month, billed by the month", spec: packageSpec({ schedule: "twice_per_month" }), schedule: undefined, cadence: { kind: "monthly_schedule", visits: "Twice per calendar month", price: "per calendar month" } },
    { name: "every 28 days, billed by the visit", spec: { ...flatSpec(), modifiers: { ...flatSpec().modifiers, recurring: { enabled: true, options: [{ schedule: "every_28_days" as const, discount: { kind: "percent" as const, value: 10 } }] } } }, schedule: "every_28_days", cadence: { kind: "per_visit", visits: "Every 28 days", price: "per visit" } },
    { name: "a fixed number of visits a month", spec: packageSpec({ basis: "included", includedVisits: 4 }), schedule: undefined, cadence: { kind: "monthly_visits", visits: "4 visits each calendar month", price: "per calendar month" } },
  ];
  it.each(plans)("$name is said on the review, to Sales and in the note to the customer", async ({ spec, schedule, cadence }) => {
    const { t, c } = await shop(spec, { policy: null });
    const token = await toCalendar(t, c, { schedule });
    await chooseOn(t, token, await openDay(t, token, 1));
    await giveDetails(t, token);
    expect((await see(t, token)).summary).toMatchObject({ frequency: cadence.visits, cadence });
    await t.mutation(api.bookingSessions.sendRequest, { token });
    const got = await records(t, c.companyId);
    const task = got.tasks.find((x) => x.key?.startsWith("booking-request:"))!;
    expect(task.nextAction).toContain(cadence.visits);
    expect(task.nextAction).toContain(cadence.price);
    expect(got.messages.find((m) => m.purpose === "booking_request_received")!.body).toContain(cadence.visits);
    expect(await see(t, token)).toMatchObject({ status: "requested", summary: { cadence } });
  });

  it("says one time only for one visit", async () => {
    const { t, c } = await shop(flatSpec());
    const token = await toCalendar(t, c);
    expect((await see(t, token)).summary).toMatchObject({ frequency: null, cadence: { kind: "one_time", visits: "One time" } });
  });
});
