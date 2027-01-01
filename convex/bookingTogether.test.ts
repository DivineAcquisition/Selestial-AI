/**
 * @vitest-environment edge-runtime
 *
 * Everything the booking page can do, switched on at once (docs/booking/00-architecture.md, sections 10 to 15): a test of a
 * form still leaves nothing behind, a walkthrough is still only a request and a turnover still books once, a company that
 * switched nothing on sees nothing new, a closed link opens none of it, and switching it all off again never touches
 * what a customer already paid for. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ADDRESS, ALPHA, BETA, bookingCompany, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, publishForm, records, saveRules, see, startBooking, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start, type T } from "../tests/harness";
import { alsoOffer, chooseOn, DEEP, ENDING, FRESH_START, HALF, openDay, repeatSpec, STANDARD, toCalendar } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { blankSpec, type Spec } from "./lib/services/spec";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import schema from "./schema";

vi.setConfig({ testTimeout: 40_000 });
const ALL = { pairs: true, plans: true, auto_balance: true, credits: true, referrals: true };
let stripe = fakeStripe();
let keys = 0;
const soon = async (t: T) => {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

/** One company with every switch on and every kind of offer on its form, taking half today. */
async function everything(t: T, input = ALPHA): Promise<BookingCompany> {
  const c = await bookingCompany(t, { ...input, spec: repeatSpec(), cleaners: 10, everyDay: true });
  await connectStripe(c, stripe, () => t.finishAllScheduledFunctions(vi.runAllTimers));
  await choosePolicy(c, { ...HALF, offerAutopay: true } as typeof HALF);
  const [deep, standard] = [await alsoOffer(c, DEEP()), await alsoOffer(c, STANDARD())];
  await saveRules(c, { capabilities: ALL, referrals: { rewardCents: 2500 } });
  await editForm(c, (def) => {
    const own = def.services.offered.find((row) => row.serviceKey === c.serviceKey)!;
    for (const serviceKey of [deep, standard]) def.services.offered.push({ ...def.services.offered[0]!, serviceKey });
    own.repeat = { collect: "card", cancellation: ENDING };
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: deep }, second: { serviceKey: standard, off: { kind: "percent", value: 50 } } }];
  });
  return c;
}
/** How many rows every table holds, so nothing new can go unnoticed. */
const tally = (t: T) => t.run(async (ctx) => Object.fromEntries(await Promise.all(Object.keys(schema.tables).map(async (table) => [table, (await ctx.db.query(table as "jobs").collect()).length] as const))));
const customers = (t: T, c: BookingCompany, email: string) => t.run((ctx) => ctx.db.insert("customers", { companyId: c.companyId, name: "Dana Whitfield", kind: "home", email, status: "active", source: "manual", createdAt: Date.now(), updatedAt: Date.now() } as never)) as Promise<Id<"customers">>;
const lastCode = (t: T) => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).flatMap((row) => ((row.args[0] as { code?: string })?.code ? [(row.args[0] as { code: string }).code] : [])).at(-1)!);

describe("a test of a form with everything on", () => {
  it("leaves nothing behind but its own session and marked events", async () => {
    const t = start();
    const c = await everything(t);
    const dana = await customers(t, c, "dana@example.com");
    await c.as.mutation(api.clientBilling.addCredit, { companyId: c.companyId, customerId: dana, amountCents: 5000, reason: "Thanks." });
    await soon(t);
    const before = await tally(t);
    const { token } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02108" });
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: "every_14_days", addOns: [], answers: {} });
    await chooseOn(t, token, await openDay(t, token, 1));
    expect(await t.mutation(api.bookingSessions.askCreditCode, { token })).toMatchObject({ ok: true, words: expect.stringContaining("In a test, none is sent") });
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    await t.mutation(api.bookingSessions.simulatePayment, { token });
    expect(await see(t, token)).toMatchObject({ status: "confirmed", test: true, confirmation: { visits: [], share: null, savedCard: null } });
    expect(await t.mutation(api.bookingSessions.shareCode, { token })).toEqual({ code: null });
    await soon(t);
    const after = await tally(t);
    const grew = Object.keys(after).filter((table) => after[table] !== before[table]);
    expect(grew.filter((table) => !["bookingSessions", "bookingEvents", "bookingHolds", "events", "rateLimits", /* who started the test */ "auditEntries"].includes(table))).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("bookingEvents").collect()).every((row) => row.test))).toBe(true);
    // Its pretend visit takes nobody's time from a real customer.
    expect(await t.run(async (ctx) => (await ctx.db.query("bookingHolds").collect()).filter((hold) => hold.status === "held" || hold.status === "committed"))).toEqual([]);
    expect(stripe.state.intents.size).toBe(0);
  });
});

describe("other kinds of work, with everything on", () => {
  async function another(kind: "commercial" | "short_term_rental", spec: Spec) {
    const t = start();
    const c = await everything(t);
    const serviceKey = await alsoOffer(c, spec);
    const experienceId = await c.as.mutation(api.bookingExperiences.create, { companyId: c.companyId, kind, name: kind === "commercial" ? "Offices" : "Turnovers" });
    const form = { ...c, experienceId, serviceKey };
    await editForm(form, (def) => {
      def.services.offered = [{ ...def.services.offered[0]!, serviceKey }];
      if (kind === "short_term_rental") def.behavior.paymentPolicyId = HALF.id;
    }, false);
    await publishForm(form);
    const slug = (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId })).experience.slug;
    return { t, c: { ...form, slug } };
  }

  it("a commercial walkthrough is still a request: no visit, hold, charge, plan or credit", async () => {
    const { t, c } = await another("commercial", { ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices.", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } } as Spec);
    const token = await startBooking(t, c, "02108", "visitor-office");
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Omar", lastName: "Reed", email: "omar@example.com", phone: "(617) 555-0133", textOk: false });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    const view = await see(t, token);
    expect(view).toMatchObject({ request: true, credit: null, plan: null, pair: null, autopay: null });
    await t.mutation(api.bookingSessions.setDetails, { token, address: ADDRESS, answers: { facility_type: "Office", operating_hours: "8 to 6 weekdays" } });
    await t.mutation(api.bookingSessions.sendRequest, { token });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got).toMatchObject({ jobs: [], invoices: [], payments: [], holds: [] });
    expect(got.tasks.some((task) => task.key?.startsWith("booking-request:"))).toBe(true);
    expect((await see(t, token)).confirmation).toMatchObject({ visits: [], share: null, money: null });
  });

  it("a turnover still books by its beds, once, with its deposit", async () => {
    const turnover = repeatSpec({ ...blankSpec("short_term_rental"), name: "Turnover", summary: "Between guests.", category: "short_term_rental", pricing: { method: "fixed", amountCents: 9000, laborMinutes: 120 } } as Partial<Spec>);
    const { t, c } = await another("short_term_rental", turnover);
    const token = await startBooking(t, c, "02108", "visitor-str");
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Sal", lastName: "Host", email: "sal@example.com", phone: "(617) 555-0134", textOk: false });
    if ((await see(t, token)).size.needed) await t.mutation(api.bookingSessions.setHome, { token, beds: 4 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    await chooseOn(t, token, await openDay(t, token, 1));
    const { quote, request, questions } = await see(t, token);
    expect(request).toBe(false);
    expect(quote).toMatchObject({ outcome: "firm", grandTotalCents: 9000, dueNowCents: 4500 });
    await accept(t, token);
    await t.mutation(api.bookingSessions.setDetails, { token, address: ADDRESS, answers: Object.fromEntries(questions.map((q) => [q.id, q.type === "yes_no" ? true : q.type === "number" ? 2 : q.type === "choice" ? q.options[0]! : "See the host notes."])) });
    await payFor(t, token);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ totals: { totalCents: 9000, paidCents: 4500 } }]);
  });
});

async function payFor(t: T, token: string) {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `together-key-${(keys += 1)}-0000` });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
  const row = (await t.run((ctx) => ctx.db.get(started.paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId });
  await soon(t);
}

describe("two companies, two settings", () => {
  it("one with everything on changes nothing for one that switched nothing on", async () => {
    const t = start();
    const alpha = await everything(t);
    const beta = await bookingCompany(t, { ...BETA, spec: repeatSpec(), cleaners: 10, everyDay: true });
    const there = await toCalendar(t, beta, { schedule: "every_14_days" });
    const theirs = await see(t, there);
    // A repeating schedule is the request it always was.
    expect(theirs).toMatchObject({ request: true, credit: null, referral: null, plan: null, pair: null, autopay: null });
    expect(theirs.requestWords).toContain("set up by the team");
    expect(theirs.offers.every((offer) => offer.pair === null && offer.plan === null && offer.firsts.length === 0)).toBe(true);
    const here = await see(t, await toCalendar(t, alpha, { schedule: "every_14_days" }));
    expect(here).toMatchObject({ request: false, plan: { kind: "per_visit" } });
    expect(here.offers.some((offer) => offer.pair !== null)).toBe(true);
  });
});

describe("letting go of it", () => {
  it("a revoked link opens none of it, and says nothing about the booking", async () => {
    const t = start();
    const c = await everything(t);
    const token = await toCalendar(t, c);
    const [session] = (await records(t, c.companyId)).sessions;
    await c.as.mutation(api.bookingExperiences.revokeLink, { companyId: c.companyId, sessionId: session!._id });
    expect(await t.query(api.bookingSessions.view, { token })).toEqual({ ended: true, company: "Alpha Cleaning Holdings LLC" });
    const calls = [
      () => t.mutation(api.bookingSessions.askCreditCode, { token }),
      () => t.mutation(api.bookingSessions.enterCreditCode, { token, code: "123456" }),
      () => t.mutation(api.bookingSessions.useCredit, { token, use: true }),
      () => t.mutation(api.bookingSessions.enterReferral, { token, code: "ABCDEFGH" }),
      () => t.mutation(api.bookingSessions.shareCode, { token }),
      () => t.mutation(api.bookingSessions.stopCard, { token }),
      () => t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: "x" }),
    ];
    for (const call of calls) await expect(call()).rejects.toThrow(/link has ended|not found|isn't available/i);
  });

  it("switching everything off keeps a plan and a credit already being paid for, and only stops new ones", async () => {
    const t = start();
    const c = await everything(t);
    const dana = await customers(t, c, "dana@example.com");
    await c.as.mutation(api.clientBilling.addCredit, { companyId: c.companyId, customerId: dana, amountCents: 2000, reason: "Thanks." });
    const token = await toCalendar(t, c, { schedule: "every_14_days" });
    await chooseOn(t, token, await openDay(t, token, 1));
    await t.mutation(api.bookingSessions.askCreditCode, { token });
    expect(await t.mutation(api.bookingSessions.enterCreditCode, { token, code: await lastCode(t) })).toEqual({ ok: true });
    expect((await see(t, token)).quote).toMatchObject({ grandTotalCents: 10000, creditCents: 2000, dueNowCents: 4000 });
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "together-rollback-0001" });
    if (!("paymentId" in started)) throw new Error("refused");
    await soon(t);
    const row = (await t.run((ctx) => ctx.db.get(started.paymentId)))!;
    // The bank has the money before the company, or Selestial, switches it all off.
    stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
    await saveRules(c, { capabilities: {} });
    vi.stubEnv("BOOKING_CAPABILITIES_OFF", "pairs,plans,auto_balance,credits,referrals");
    await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId });
    await soon(t);
    const got = await records(t, c.companyId);
    expect((await see(t, token)).status).toBe("confirmed");
    expect(got.payments.filter((p) => p.status === "succeeded")).toMatchObject([{ amountCents: 4000 }]);
    expect(got.invoices.filter((i) => i.status !== "void")).toMatchObject([{ totals: { totalCents: 10000, creditedCents: 2000, paidCents: 4000, balanceCents: 4000 } }]);
    const plans = await t.run((ctx) => ctx.db.query("servicePlans").collect());
    expect(plans).toMatchObject([{ state: "active" }]);
    expect(await t.run(async (ctx) => (await ctx.db.query("creditUses").collect()).filter((use) => use.status === "applied"))).toMatchObject([{ cents: 2000 }]);
    // Nobody new is offered any of it.
    const next = await see(t, await toCalendar(t, c, { schedule: "every_14_days", visitor: "visitor-after", email: "new@example.com" }));
    expect(next).toMatchObject({ request: true, plan: null, credit: null, referral: null });
  });
});
