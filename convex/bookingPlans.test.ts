/**
 * @vitest-environment edge-runtime
 *
 * Plans that start from the booking page (docs/booking/00-architecture.md, section 14): one enrollment is one plan and one
 * first visit however often anything is asked again, later visits and months are charged once and only as agreed, and what a
 * company hasn't set up stays a request. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, records, saveRules, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { alsoOffer, chooseOn, DEEP, ENDING, flatSpec, HALF, openDay, packageSpec, planShop, repeatSpec, toCalendar } from "../tests/offerHarness";
import { PAY_LATER } from "../tests/payLater";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { nextMonth } from "./lib/booking/repeat";
import { amountRequested } from "./lib/finance/invoiceState";
import { liveInvoiceForJob, paidByFee } from "./lib/finance/ledger";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import type { Spec } from "./lib/services/spec";

const DAY = 24 * 60 * 60_000;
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
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

type Shop = Awaited<ReturnType<typeof planShop>>["c"];
async function shop(spec: Spec, repeat?: Parameters<typeof planShop>[1], policy: Parameters<typeof choosePolicy>[1] = HALF) {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await planShop(spec, repeat);
  await connectStripe(c, stripe, () => settle(t));
  await choosePolicy(c, policy);
  return { t, c };
}
const every14 = { schedule: "every_14_days" };
/** Everything before the payment, with the plan's terms agreed to. */
async function ready(t: T, c: Shop, options: { schedule?: string; day?: number; firstKey?: string } = {}) {
  const token = await toCalendar(t, c, { schedule: options.schedule });
  if (options.firstKey) await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: options.schedule, firstKey: options.firstKey, addOns: [], answers: {} });
  await chooseOn(t, token, await openDay(t, token, options.day ?? 1));
  await accept(t, token);
  await giveDetails(t, token);
  const { autopay } = await see(t, token);
  await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: autopay!.hash });
  return token;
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
const plans = (t: T) => t.run((ctx) => ctx.db.query("servicePlans").collect());
const visits = async (t: T, c: Shop) => (await records(t, c.companyId)).jobs.filter((j) => j.planId).sort((a, b) => a.startsAt - b.startsAt);
const taken = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").map((pi) => pi.amount);
async function finish(t: T, c: Shop, jobId: Id<"jobs">) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  await soon(t);
}
async function enrolled(spec: Spec, options: Parameters<typeof ready>[2] = {}, repeat?: Parameters<typeof planShop>[1], policy?: Parameters<typeof choosePolicy>[1]) {
  const { t, c } = await shop(spec, repeat, policy);
  const token = await ready(t, c, options);
  await paid(t, await startPay(t, token));
  const [plan] = await plans(t);
  return { t, c, token, plan: plan! };
}
const shown = async (c: Shop, planId: Id<"servicePlans">, from: string) => (await c.as.query(api.servicePlans.affected, { companyId: c.companyId, planId, from })).visits.map((v) => v.id);

describe("what is still a request", () => {
  it("is everything a company hasn't set up: the switch, a payment to save a card with, or a schedule the calendar can follow", async () => {
    const { t, c } = await shop(repeatSpec());
    const reason = async (token: string) => (await see(t, token)).outcome;
    const token = await toCalendar(t, c, every14);
    expect(await reason(token)).toMatchObject({ kind: "book_and_pay", dueNowCents: 5000 });
    await saveRules(c, { capabilities: {} });
    expect(await reason(token)).toMatchObject({ kind: "request", reason: "recurring", dueNowCents: 0 });
    await saveRules(c, { capabilities: { plans: true } });
    await editForm(c, (def) => void (def.behavior.paymentPolicyId = PAY_LATER.id));
    const other = await toCalendar(t, c, { ...every14, visitor: "no-policy" });
    expect(await reason(other)).toMatchObject({ kind: "request", reason: "recurring" });
    expect(await plans(t)).toEqual([]);

    // A number of visits a month without days: there is nothing to book ahead.
    const loose = await shop(packageSpec({ basis: "included", includedVisits: 4 }));
    expect((await see(loose.t, await toCalendar(loose.t, loose.c))).outcome).toMatchObject({ kind: "request", reason: "recurring" });
  });

  it("collects nothing and starts nothing, whatever is sent", async () => {
    const { t, c } = await shop(repeatSpec());
    await saveRules(c, { capabilities: {} });
    const token = await toCalendar(t, c, every14);
    await chooseOn(t, token, await openDay(t, token, 1));
    await giveDetails(t, token);
    await expect(t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-req-0000" })).rejects.toThrow("request");
    await t.mutation(api.bookingSessions.sendRequest, { token });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got).toMatchObject({ jobs: [], invoices: [], payments: [] });
    expect(got.tasks[0]!.nextAction).toContain("How often: Every 14 days");
    expect(await plans(t)).toEqual([]);
  });
});

describe("agreeing to a plan", () => {
  it("names the service, the schedule, today's rest, each later amount and how it ends, and waits for the box", async () => {
    const { t, c } = await shop(repeatSpec());
    const token = await toCalendar(t, c, every14);
    await chooseOn(t, token, "2027-03-05");
    await accept(t, token);
    await giveDetails(t, token);
    const view = await see(t, token);
    expect(view.autopay).toMatchObject({ required: true, accepted: false });
    expect(view.autopay!.words).toBe(`I'm starting a plan with Alpha Cleaning: Home clean, every 14 days, from March 5, 2027. I allow Alpha Cleaning to save the card I pay with today and charge it the rest of today's booking, $50.00, after the first visit, then $100.00 after each finished visit, until the plan ends. Stripe keeps the card, only for this plan. To end it: ${ENDING}`);
    expect(view.blockers).toContain("The plan's terms haven't been agreed to.");
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-terms-00" })).toMatchObject({ refused: expect.stringContaining("plan's terms") });
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: view.autopay!.hash });
    // Another day is another plan: agreed to again.
    await chooseOn(t, token, "2027-03-08");
    expect((await see(t, token)).autopay).toMatchObject({ accepted: false, words: expect.stringContaining("from March 8, 2027") });
  });

  it("says a month's fee by its date, and that a longer month costs the same", async () => {
    const { t, c } = await shop(packageSpec());
    const token = await toCalendar(t, c);
    await chooseOn(t, token, "2027-03-05");
    expect((await see(t, token)).autopay!.words).toContain("then $300.00 on the 5th of each month, starting April 5, 2027, the same whether a month has 2 or 3 visits, until the plan ends");
    expect((await see(t, token)).offers.find((o) => o.serviceKey === c.serviceKey)).toMatchObject({ plan: { then: "Then $300.00 each month, with visits every 14 days" } });
  });
});

describe("one enrollment", () => {
  it("is one plan and one first visit on its day, whatever is asked again", async () => {
    const { t, c } = await shop(repeatSpec());
    const token = await ready(t, c, every14);
    const paymentId = await startPay(t, token);
    await paid(t, paymentId);
    const sessionId = (await records(t, c.companyId)).sessions[0]!._id;
    // The notice again, the scheduler again, the customer's page again, and the daily booking twice.
    await t.action(internal.financeStripe.syncPayment, { paymentId });
    await t.mutation(internal.bookingOps.finalize, { sessionId });
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId });
    for (let i = 0; i < 2; i += 1) await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t);
    const rows = await plans(t);
    expect(rows).toHaveLength(1);
    const got = await records(t, c.companyId);
    const first = got.sessions[0]!;
    expect(rows[0]).toMatchObject({ state: "active", cadence: "every_14_days", startsOn: first.schedule!.date, priceCents: 10000, customerId: first.customerId, propertyId: first.propertyId, billing: { kind: "per_visit", cents: 10000, collect: "card", sessionId, words: expect.stringContaining(ENDING) } });
    expect(first).toMatchObject({ status: "confirmed", planId: rows[0]!._id });
    const made = await visits(t, c);
    // Four weeks ahead: the first visit and the two after it, 14 days apart, not twice a calendar month.
    expect(made.map((j) => j.planDate)).toEqual([0, 14, 28].map((n) => new Date(Date.parse(`${rows[0]!.startsOn}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10)).slice(0, made.length));
    expect(made.length).toBeGreaterThanOrEqual(2);
    expect(made.filter((j) => j._id === first.jobId)).toHaveLength(1);
    expect(got.invoices).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect())).toMatchObject([{ status: "active", maxCents: 10000, firstMaxCents: 5000, scope: { kind: "plan", planId: rows[0]!._id } }]);
  });

  it("starts with another service at its own price, and never makes that one again", async () => {
    const { t, c } = await shop(repeatSpec());
    const deep = await alsoOffer(c, DEEP());
    await editForm(c, (def) => void (def.services.offered[0]!.repeat!.firstKey = deep));
    const token = await ready(t, c, { ...every14, firstKey: deep });
    const view = await see(t, token);
    expect(view.quote).toMatchObject({ grandTotalCents: 24000, dueNowCents: 12000 });
    expect(view.offers[0]).toMatchObject({ firsts: [{ serviceKey: deep, name: "Deep clean" }], plan: { first: deep, then: "Then $100.00 for each visit, every 14 days" } });
    expect(view.summary).toMatchObject({ name: "Home clean", firstName: "Deep clean" });
    await paid(t, await startPay(t, token));
    const made = await visits(t, c);
    expect(made.map((j) => [j.serviceType, j.priceCents])).toEqual([["Deep clean", 24000], ...made.slice(1).map(() => ["Home clean", 10000])]);
    expect(await expectRefusal(t.mutation(api.bookingSessions.selectService, { token: await toCalendar(t, c, { visitor: "x" }), serviceKey: c.serviceKey, schedule: "every_14_days", firstKey: "something-else", addOns: [], answers: {} }))).toContain("isn't offered");
  });

  it("keeps extras to the first visit, and every later one at the price agreed", async () => {
    const { t, c } = await shop(repeatSpec({ addOns: [{ id: "oven", label: "Inside the oven", priceCents: 2500, laborMinutes: 30, per: "visit", maxQuantity: 1 }] }));
    const token = await toCalendar(t, c, every14);
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: "every_14_days", addOns: [{ id: "oven", quantity: 1 }], answers: {} });
    await chooseOn(t, token, await openDay(t, token, 1));
    expect((await see(t, token)).autopay!.words).toContain("then $100.00 after each finished visit");
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    await paid(t, await startPay(t, token));
    expect((await visits(t, c)).map((j) => j.priceCents)).toEqual([12500, ...(await visits(t, c)).slice(1).map(() => 10000)]);
    expect(JSON.parse((await plans(t))[0]!.quoteInput)).not.toHaveProperty("addOns");
  });

  it("starts with nothing paid when later visits are paid by link, and saves no card", async () => {
    const { t, c } = await shop(repeatSpec(), { collect: "link" }, null);
    const token = await ready(t, c, every14);
    expect((await see(t, token)).autopay!.words).toContain("I pay $100.00 after each finished visit, with a link Alpha Cleaning sends me");
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    await soon(t);
    expect(await plans(t)).toMatchObject([{ billing: { collect: "link" } }]);
    expect(await t.run((ctx) => ctx.db.query("paymentAuthorizations").collect())).toEqual([]);
    const made = await visits(t, c);
    await finish(t, c, made[0]!._id);
    const got = await records(t, c.companyId);
    expect(got.payments).toEqual([]);
    expect(got.invoices).toMatchObject([{ status: "open", jobId: made[0]!._id, totals: { totalCents: 10000 } }]);
    expect(amountRequested(got.invoices[0]!)).toBe(10000);
  });

  it("a test of the draft starts no plan", async () => {
    const { t, c } = await shop(repeatSpec());
    const { token } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02108" });
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Test", lastName: "Run", email: "test@example.com", phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: "every_14_days", addOns: [], answers: {} });
    await chooseOn(t, token, await openDay(t, token, 1));
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    await t.mutation(api.bookingSessions.simulatePayment, { token });
    expect(await see(t, token)).toMatchObject({ status: "confirmed", test: true });
    expect(await plans(t)).toEqual([]);
    expect(await records(t, c.companyId)).toMatchObject({ jobs: [], invoices: [], payments: [] });
  });
});

describe("later visits charged one by one", () => {
  it("charges the rest of the first, then each finished visit once, on an invoice of its own", async () => {
    const { t, c } = await enrolled(repeatSpec(), every14);
    const made = await visits(t, c);
    await finish(t, c, made[0]!._id);
    await finish(t, c, made[1]!._id);
    for (const invoice of (await records(t, c.companyId)).invoices) await t.mutation(internal.financeAutopay.run, { invoiceId: invoice._id });
    await soon(t);
    expect(taken()).toEqual([5000, 5000, 10000]);
    const got = await records(t, c.companyId);
    expect(got.invoices).toMatchObject([{ status: "paid", totals: { totalCents: 10000 } }, { status: "paid", totals: { totalCents: 10000 }, jobId: made[1]!._id, servicePlan: { planId: made[1]!.planId } }]);
  });

  // Before the repair the paid first visit was cancelled and made again without its invoice: $50 was paid online, $100 more was
  // taken from the card for the same visit, and the invoice still asked for the other $50.
  it.each([
    ["is moved to another time of day", "2027-03-01", { startTime: "11:00" }, "11", "2027-03-17"],
    ["comes more often from that visit on", "2027-03-03", { cadence: "every_7_days" as const }, "08", "2027-03-10"],
  ])("charges a first visit already paid for once when its series %s", async (_how, from, change, hour, next) => {
    const { t, c, token, plan } = await enrolled(repeatSpec(), every14);
    const before = await visits(t, c);
    expect(before[0]).toMatchObject({ planDate: "2027-03-03" });
    await c.as.mutation(api.servicePlans.changeSeries, { companyId: c.companyId, planId: plan._id, expectedRevision: plan.revision, from, shown: await shown(c, plan._id, from), ...change });
    await soon(t);
    const [first, second] = (await visits(t, c)).filter((j) => j.status === "scheduled");
    // The very visit they paid for, moved with the rest, and the only one on its day.
    expect(first).toMatchObject({ _id: before[0]!._id, planDate: "2027-03-03", priceCents: 10000 });
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }).format(new Date(first!.startsAt))).toBe(hour);
    expect(second!.planDate).toBe(next);
    // Their own page shows the visit at its new time, not a cancelled one.
    expect((await see(t, token)).confirmation.visits).toMatchObject([{ startsAt: first!.startsAt }]);
    await finish(t, c, first!._id);
    for (const invoice of (await records(t, c.companyId)).invoices) await t.mutation(internal.financeAutopay.run, { invoiceId: invoice._id });
    await soon(t);
    expect(taken()).toEqual([5000, 5000]);
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ status: "paid", jobId: first!._id, totals: { totalCents: 10000, paidCents: 10000 } }]);
  });

  it("refuses a series change that would take the paid first visit somewhere it can't go, and changes nothing", async () => {
    const { t, c, plan } = await enrolled(repeatSpec(), every14);
    await t.run(async (ctx) => {
      const company = (await ctx.db.get(c.companyId))!;
      await ctx.db.patch(c.companyId, { businessSettings: { ...company.businessSettings!, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 420, endMinute: 1080 })) } });
    });
    const before = await visits(t, c);
    expect(await expectRefusal(c.as.mutation(api.servicePlans.changeSeries, { companyId: c.companyId, planId: plan._id, expectedRevision: plan.revision, from: "2027-03-01", shown: await shown(c, plan._id, "2027-03-01"), startTime: "19:00" }))).toMatch(/already sold to the client.*outside the company's operating hours/);
    expect(await visits(t, c)).toEqual(before);
  });

  it("asks nobody to pay the first visit's rest by link when the plan's card pays it", async () => {
    const { t, c } = await enrolled(repeatSpec(), every14);
    await finish(t, c, (await visits(t, c))[0]!._id);
    expect(taken()).toEqual([5000, 5000]);
    expect(await t.run((ctx) => ctx.db.query("financeMessages").collect())).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "invoice.balance_requested"))).toEqual([]);
  });

  it("stops with a pause and with the end, and charges what was already done", async () => {
    const { t, c, plan } = await enrolled(repeatSpec(), every14);
    const made = await visits(t, c);
    await finish(t, c, made[0]!._id);
    const from = made[1]!.planDate!;
    await c.as.mutation(api.servicePlans.pause, { companyId: c.companyId, planId: plan._id, expectedRevision: (await plans(t))[0]!.revision, from, shown: await shown(c, plan._id, from) });
    await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t);
    expect((await visits(t, c)).filter((j) => j.status === "scheduled")).toEqual([]);
    expect(taken()).toEqual([5000, 5000]);
    // Far enough on for a day the pause didn't already skip.
    vi.setSystemTime(Date.now() + 16 * DAY);
    await c.as.mutation(api.servicePlans.resume, { companyId: c.companyId, planId: plan._id, expectedRevision: (await plans(t))[0]!.revision });
    const again = (await visits(t, c)).filter((j) => j.status === "scheduled");
    expect(again.length).toBeGreaterThan(0);
    const last = again[0]!.planDate!;
    await c.as.mutation(api.servicePlans.end, { companyId: c.companyId, planId: plan._id, expectedRevision: (await plans(t))[0]!.revision, from: last, shown: await shown(c, plan._id, last), reason: "The customer moved." });
    await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t);
    expect((await visits(t, c)).filter((j) => j.status === "scheduled")).toEqual([]);
    expect(taken()).toEqual([5000, 5000]);
  });

  it.each([["declined"], ["authentication_required"]] as const)("sends a card the bank answers %s to the link, once, and goes on with the plan", async (answer) => {
    const { t, c } = await enrolled(repeatSpec(), every14);
    const made = await visits(t, c);
    await finish(t, c, made[0]!._id);
    stripe.state.connected.answer = answer;
    await finish(t, c, made[1]!._id);
    const got = await records(t, c.companyId);
    const invoice = got.invoices.find((i) => i.servicePlan)!;
    expect(invoice).toMatchObject({ status: "open", totals: { balanceCents: 10000, processingCents: 0 } });
    expect(amountRequested(invoice)).toBe(10000);
    expect(got.payments.filter((p) => p.invoiceId === invoice._id)).toMatchObject([{ automatic: true, status: "failed" }]);
    expect(got.tasks.filter((x) => x.key === `autopay:${invoice._id}`)).toMatchObject([{ nextAction: expect.stringContaining("visits go on unless you pause it") }]);
    expect(await plans(t)).toMatchObject([{ state: "active" }]);
    expect(taken()).toEqual([5000, 5000]);
  });

  it("asks by link for a visit that came to more than was agreed", async () => {
    const { t, c } = await enrolled(repeatSpec(), every14);
    const made = await visits(t, c);
    await t.run((ctx) => ctx.db.patch(made[1]!._id, { priceCents: 15000 }));
    await finish(t, c, made[1]!._id);
    expect((await records(t, c.companyId)).tasks.filter((x) => x.key?.startsWith("autopay:"))).toMatchObject([{ nextAction: expect.stringContaining("$150.00 is more than the $100.00") }]);
    expect(taken()).toEqual([5000]);
  });

  it("books the days it can and asks once about the ones it can't", async () => {
    const { t, c } = await shop(repeatSpec());
    const token = await ready(t, c, every14);
    const first = (await see(t, token)).schedule!.date;
    const weekday = new Date(`${first}T12:00:00Z`).getUTCDay();
    const paymentId = await startPay(t, token);
    // The company stops working on that weekday after the first visit was sold.
    await t.run(async (ctx) => {
      const company = (await ctx.db.get(c.companyId))!;
      await ctx.db.patch(c.companyId, { businessSettings: { ...company.businessSettings!, hours: [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== weekday).map((d) => ({ weekday: d, startMinute: 420, endMinute: 1200 })) } });
    });
    await paid(t, paymentId);
    for (let i = 0; i < 2; i += 1) await t.mutation(internal.servicePlans.bookAll, {});
    await soon(t);
    const got = await records(t, c.companyId);
    // The paid first visit stands, whatever happens to the ones after it.
    expect(got.sessions[0]).toMatchObject({ status: "confirmed" });
    expect(await visits(t, c)).toHaveLength(1);
    expect(got.tasks.filter((x) => x.key?.startsWith("plan.booking:"))).toHaveLength(1);
  });
});

describe("a month's fee", () => {
  const weekly = () => packageSpec({ schedule: "every_7_days", monthlyCents: 40000 });
  it("is charged once a month on its date, the same in a month with a fifth visit, and never by the visit", async () => {
    const { t, c, plan } = await enrolled(weekly(), {}, undefined, { ...HALF, percent: 25 });
    expect(plan).toMatchObject({ cadence: "every_7_days", priceCents: Math.round((40000 * 12) / (365.25 / 7)), billing: { kind: "monthly", cents: 40000, nextOn: nextMonth(plan.startsOn, Number(plan.startsOn.slice(8))) } });
    const made = await visits(t, c);
    expect(made.length).toBeGreaterThanOrEqual(4);
    await finish(t, c, made[0]!._id);
    expect(taken()).toEqual([10000, 30000]);
    for (const job of made.slice(1)) {
      await finish(t, c, job._id);
      expect(await t.run((ctx) => paidByFee(ctx, job))).toBe(true);
      expect(await t.run((ctx) => liveInvoiceForJob(ctx, job))).toBeNull();
    }
    expect(taken()).toEqual([10000, 30000]);
    // The date comes: one invoice for the month, however often the sweep runs that day.
    vi.setSystemTime(Date.parse(`${plan.billing!.nextOn}T18:00:00Z`));
    for (let i = 0; i < 3; i += 1) {
      await t.mutation(internal.servicePlans.billMonths, {});
      await soon(t);
    }
    expect(taken()).toEqual([10000, 30000, 40000]);
    const month = (await records(t, c.companyId)).invoices.filter((i) => i.servicePlan?.month);
    expect(month).toMatchObject([{ status: "paid", totals: { totalCents: 40000 }, servicePlan: { month: { from: plan.billing!.nextOn } } }]);
    expect((await plans(t))[0]!.billing!.nextOn).toBe(nextMonth(plan.billing!.nextOn!, plan.billing!.anchorDay!));
  });

  // Malik's decision, December 29, 2026. Before: a company restored after 65 days had a saved card charged three months' fees on
  // three days running, for months with no visits.
  it.each([
    ["is a draft for each month missed, and a charge only for the one just begun", 3, 2, [40000]],
    ["is a draft for every month that had gone by too far", 15, 3, []],
  ] as const)("after a company was suspended for months, %s", async (_how, daysIn, drafted, charged) => {
    const { t, c, plan } = await enrolled(weekly(), {}, undefined, { ...HALF, percent: 25 });
    const [first, anchor] = [plan.billing!.nextOn!, plan.billing!.anchorDay!];
    const third = nextMonth(nextMonth(first, anchor), anchor);
    const before = taken();
    const sweep = async () => {
      await t.mutation(internal.servicePlans.billMonths, {});
      await soon(t);
    };
    await t.run((ctx) => ctx.db.patch(c.companyId, { suspendedAt: Date.now() }));
    vi.setSystemTime(Date.parse(`${third}T18:00:00Z`) + (daysIn - 1) * DAY);
    await sweep();
    expect((await records(t, c.companyId)).invoices.filter((i) => i.servicePlan?.month)).toEqual([]);

    await t.run((ctx) => ctx.db.patch(c.companyId, { suspendedAt: undefined }));
    for (let day = 0; day < 5; day += 1) {
      vi.setSystemTime(Date.now() + DAY);
      await sweep();
    }
    const months = (await records(t, c.companyId)).invoices.filter((i) => i.servicePlan?.month);
    expect(months.map((i) => i.servicePlan!.month!.from)).toEqual([first, nextMonth(first, anchor), third]);
    expect(months.map((i) => i.status)).toEqual([...Array<string>(drafted).fill("draft"), ...charged.map(() => "paid")]);
    expect(taken()).toEqual([...before, ...charged]);
    expect((await plans(t))[0]!.billing!.nextOn).toBe(nextMonth(third, anchor));
    // The Owner is told once, and decides: nothing reaches the customer until a draft is issued.
    const tasks = (await records(t, c.companyId)).tasks.filter((x) => x.key?.startsWith("missed-months:"));
    expect(tasks).toMatchObject([{ title: expect.stringContaining("weren't billed"), nextAction: expect.stringContaining("Nothing was charged") }]);
    // The month after is an ordinary one.
    vi.setSystemTime(Date.parse(`${nextMonth(third, anchor)}T18:00:00Z`));
    await sweep();
    expect(taken()).toEqual([...before, ...charged, 40000]);
  });

  it("is still charged when its day was missed by a few days only", async () => {
    const { t, plan } = await enrolled(weekly(), {}, undefined, { ...HALF, percent: 25 });
    const before = taken();
    vi.setSystemTime(Date.parse(`${plan.billing!.nextOn}T18:00:00Z`) + 6 * DAY);
    await t.mutation(internal.servicePlans.billMonths, {});
    await soon(t);
    expect(taken()).toEqual([...before, 40000]);
  });

  it("isn't charged for a month that begins in a pause or after the end", async () => {
    const paused = await enrolled(weekly());
    const on = paused.plan.billing!.nextOn!;
    await paused.c.as.mutation(api.servicePlans.pause, { companyId: paused.c.companyId, planId: paused.plan._id, expectedRevision: 1, from: "2027-03-15", shown: await shown(paused.c, paused.plan._id, "2027-03-15") });
    vi.setSystemTime(Date.parse(`${on}T18:00:00Z`));
    await paused.t.mutation(internal.servicePlans.billMonths, {});
    await soon(paused.t);
    expect((await records(paused.t, paused.c.companyId)).invoices).toHaveLength(1);
    expect((await plans(paused.t))[0]!.billing!.nextOn! > on).toBe(true);
    const row = (await plans(paused.t))[0]!;
    await paused.c.as.mutation(api.servicePlans.end, { companyId: paused.c.companyId, planId: row._id, expectedRevision: row.revision, from: on, shown: await shown(paused.c, row._id, on), reason: "Moved away." });
    vi.setSystemTime(Date.parse(`${row.billing!.nextOn}T18:00:00Z`));
    await paused.t.mutation(internal.servicePlans.billMonths, {});
    await soon(paused.t);
    expect((await records(paused.t, paused.c.companyId)).invoices).toHaveLength(1);
    expect((await plans(paused.t))[0]!.billing!.nextOn).toBeUndefined();
  });

  it("keeps the day the plan began on through short months", () => {
    let day = "2027-01-31";
    const seen = Array.from({ length: 4 }, () => (day = nextMonth(day, 31)));
    expect(seen).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(nextMonth("2027-12-15", 15)).toBe("2028-01-15");
  });

  it("set up by a manager prices a visit as its part of the month, never as the whole fee, and drafts the month for the Owner", async () => {
    const { t, c } = await shop(flatSpec());
    const key = await alsoOffer(c, packageSpec());
    const { customerId, propertyId, serviceId } = await t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", { companyId: c.companyId, name: "Pat Lane", kind: "home", status: "active", createdAt: Date.now() });
      const propertyId = await ctx.db.insert("properties", { companyId: c.companyId, customerId, address: { line1: "5 Elm St", city: "Boston", region: "MA", postalCode: "02108" }, kind: "home", status: "active", createdAt: Date.now() });
      return { customerId, propertyId, serviceId: (await ctx.db.query("services").collect()).find((s) => s.key === key)!._id };
    });
    const input = { companyId: c.companyId, propertyId, serviceId, kind: "recurring" as const, cadence: "every_14_days" as const, startsOn: "2027-03-08", quoteInput: {} };
    const average = Math.round((30000 * 12) / (365.25 / 14));
    expect(await c.as.query(api.servicePlans.preview, input)).toMatchObject({ monthlyCents: 30000, perVisitCents: average });
    await c.as.mutation(api.servicePlans.create, { ...input, customerId, startTime: "10:00", arrivalWindowMinutes: 30, start: true });
    expect((await visits(t, c)).every((j) => j.priceCents === average)).toBe(true);
    vi.setSystemTime(Date.parse("2027-03-08T18:00:00Z"));
    await t.mutation(internal.servicePlans.billMonths, {});
    await soon(t);
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ status: "draft", totals: { totalCents: 30000 } }]);
    await expect(c.as.query(api.servicePlans.preview, { ...input, cadence: "every_7_days" })).rejects.toThrow("every 14 days");
  });

  it("bills the first month of a plan that was set up first and started later, from the day it starts", async () => {
    const { t, c } = await shop(flatSpec());
    const key = await alsoOffer(c, packageSpec());
    const { customerId, propertyId, serviceId } = await t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", { companyId: c.companyId, name: "Pat Lane", kind: "home", status: "active", createdAt: Date.now() });
      const propertyId = await ctx.db.insert("properties", { companyId: c.companyId, customerId, address: { line1: "5 Elm St", city: "Boston", region: "MA", postalCode: "02108" }, kind: "home", status: "active", createdAt: Date.now() });
      return { customerId, propertyId, serviceId: (await ctx.db.query("services").collect()).find((s) => s.key === key)!._id };
    });
    const { planId } = await c.as.mutation(api.servicePlans.create, { companyId: c.companyId, propertyId, serviceId, customerId, kind: "recurring", cadence: "every_14_days", startsOn: "2027-03-08", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: {}, start: false });
    const daily = async (day: string) => {
      vi.setSystemTime(Date.parse(`${day}T18:00:00Z`));
      await t.mutation(internal.servicePlans.billMonths, {});
      await soon(t);
    };
    const billed = async () => (await records(t, c.companyId)).invoices.map((i) => i.servicePlan?.month?.from);
    // The first day comes and goes with nobody starting it: no service, no bill.
    await daily("2027-03-08");
    expect(await billed()).toEqual([]);
    vi.setSystemTime(Date.parse("2027-03-20T18:00:00Z"));
    await c.as.mutation(api.servicePlans.start, { companyId: c.companyId, planId, expectedRevision: (await plans(t))[0]!.revision });
    expect((await visits(t, c))[0]!.planDate).toBe("2027-03-20");
    await daily("2027-03-21");
    expect(await billed()).toEqual(["2027-03-20"]);
    await daily("2027-04-08");
    expect(await billed()).toEqual(["2027-03-20"]);
    await daily("2027-04-20");
    expect(await billed()).toEqual(["2027-03-20", "2027-04-20"]);
  });
});

async function expectRefusal(promise: Promise<unknown>): Promise<string> {
  return promise.then(() => "", (error: Error) => error.message);
}
