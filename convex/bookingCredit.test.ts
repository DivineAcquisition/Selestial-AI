/**
 * @vitest-environment edge-runtime
 *
 * Customer credit, referrals and what a finished booking shows (docs/booking/00-architecture.md, section 15). A balance is
 * the customer's own money with the company: only somebody who reads the email on that record may see or use it, each part
 * of it is used once whatever happens at the same moment, and it comes back when the booking isn't made. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ADDRESS, ALPHA, BETA, bookingCompany, BOOKING_ENV, choosePolicy, connectStripe, giveDetails, PUBLIC_SECRET, records, saveRules, see, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, flatSpec, HALF, openDay, pairShop, secondDaysOpen, shopWith, toCalendar, toPair } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultModifiers, type Spec } from "./lib/services/spec";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const DAY = 24 * 60 * 60_000;
const MINUTE = 60_000;
const DANA = "dana@example.com";
let stripe = fakeStripe();
let keys = 0;
vi.setConfig({ testTimeout: 30_000 });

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
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ACTION_LINK_SECRET: "a".repeat(40), EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

/** A $200 clean with a half deposit, and one customer who has credit. */
async function creditShop(credits: number[] = [5000], spec: Spec = flatSpec()): Promise<{ t: T; c: BookingCompany; dana: Id<"customers"> }> {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await shopWith(spec);
  await connectStripe(c, stripe, () => t.finishAllScheduledFunctions(vi.runAllTimers));
  await choosePolicy(c, HALF);
  await saveRules(c, { capabilities: { credits: true } });
  const dana = await client(t, c, DANA);
  for (const amountCents of credits) await c.as.mutation(api.clientBilling.addCredit, { companyId: c.companyId, customerId: dana, amountCents, reason: "Sorry about last time." });
  return { t, c, dana };
}
const client = (t: T, c: BookingCompany, email: string, extra: Record<string, unknown> = {}) =>
  t.run((ctx) => ctx.db.insert("customers", { companyId: c.companyId, name: "Dana Whitfield", kind: "home", email, status: "active", source: "manual", createdAt: Date.now(), updatedAt: Date.now(), ...extra } as never)) as Promise<Id<"customers">>;

/** Every code on its way to be sent, newest last. It is only in the scheduled call, never in the message. */
const codes = (t: T) => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).flatMap((row) => ((row.args[0] as { code?: string })?.code ? [(row.args[0] as { code: string }).code] : [])));
const uses = (t: T) => t.run(async (ctx) => (await ctx.db.query("creditUses").collect()).filter((use) => use.status !== "released").map(({ status, cents }) => ({ status, cents })));
const left = async (c: BookingCompany, customerId: Id<"customers">) => (await c.as.query(api.clientBilling.credit, { companyId: c.companyId, customerId })).availableCents;

async function prove(t: T, token: string) {
  const asked = await t.mutation(api.bookingSessions.askCreditCode, { token });
  const code = (await codes(t)).at(-1)!;
  expect(await t.mutation(api.bookingSessions.enterCreditCode, { token, code })).toEqual({ ok: true });
  return asked;
}
async function toReview(t: T, c: BookingCompany, options: { visitor?: string; email?: string; day?: number } = {}) {
  const token = await toCalendar(t, c, { email: options.email ?? DANA, visitor: options.visitor });
  await chooseOn(t, token, await openDay(t, token, options.day ?? 1));
  return token;
}
async function finishPaying(t: T, token: string) {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `credit-key-${(keys += 1)}-0000` });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
  const row = (await t.run((ctx) => ctx.db.get(started.paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId });
  await soon(t);
  return started.paymentId;
}

describe("whose credit it is", () => {
  it("says nothing to somebody who only typed the email, and the same thing whether or not there is any", async () => {
    const { t, c } = await creditShop();
    const known = await toReview(t, c, { visitor: "visitor-known" });
    const unknown = await toReview(t, c, { visitor: "visitor-unknown", email: "nobody@example.com" });
    expect((await see(t, known)).credit).toEqual({ verified: false, use: false, availableCents: null, usedCents: 0 });
    const answer = await t.mutation(api.bookingSessions.askCreditCode, { token: known });
    expect(await t.mutation(api.bookingSessions.askCreditCode, { token: unknown })).toEqual(answer);
    expect((await see(t, known)).credit).toEqual((await see(t, unknown)).credit);
    // One code, to the address on the customer's own record, and not in what is stored.
    expect(await codes(t)).toHaveLength(1);
    const messages = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose === "booking_code"));
    expect(messages).toMatchObject([{ to: DANA, channel: "email", body: expect.stringContaining("{code}") }]);
    expect(JSON.stringify([messages, await t.run((ctx) => ctx.db.query("bookingCodes").collect())])).not.toContain((await codes(t))[0]);
  });

  it("takes the right code for that booking only, a few tries, and ten minutes", async () => {
    const { t, c } = await creditShop();
    const token = await toReview(t, c);
    const other = await toReview(t, c, { visitor: "visitor-other", day: 2 });
    await t.mutation(api.bookingSessions.askCreditCode, { token });
    const [code] = await codes(t);
    const wrong = code === "000000" ? "000001" : "000000";
    expect(await t.mutation(api.bookingSessions.enterCreditCode, { token: other, code: code! })).toMatchObject({ ok: false });
    for (let i = 0; i < 5; i += 1) expect(await t.mutation(api.bookingSessions.enterCreditCode, { token, code: wrong })).toMatchObject({ ok: false });
    // Used up: even the right one is refused now.
    expect(await t.mutation(api.bookingSessions.enterCreditCode, { token, code: code! })).toMatchObject({ ok: false });
    await t.mutation(api.bookingSessions.askCreditCode, { token });
    const second = (await codes(t)).at(-1)!;
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    expect(await t.mutation(api.bookingSessions.enterCreditCode, { token, code: second })).toMatchObject({ ok: false });
    expect((await see(t, token)).credit).toMatchObject({ verified: false, availableCents: null });
    expect(await uses(t)).toEqual([]);
  });

  it("stops asking for codes after a few, and lets the credit go with the email it was proven for", async () => {
    const { t, c } = await creditShop();
    const token = await toReview(t, c);
    await prove(t, token);
    expect((await see(t, token)).credit).toEqual({ verified: true, use: true, availableCents: 5000, usedCents: 5000 });
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Eve", lastName: "Other", email: "eve@example.com", phone: "(617) 555-0142", textOk: false });
    expect((await see(t, token)).credit).toEqual({ verified: false, use: false, availableCents: null, usedCents: 0 });
    expect(await uses(t)).toEqual([]);
    for (let i = 0; i < 2; i += 1) await t.mutation(api.bookingSessions.askCreditCode, { token });
    expect(await t.mutation(api.bookingSessions.askCreditCode, { token })).toMatchObject({ ok: false });
  });

  it("never reaches another company's customer, and isn't there where it is switched off or in a test", async () => {
    const t = start();
    const alpha = await bookingCompany(t, { ...ALPHA, spec: flatSpec(), cleaners: 10, everyDay: true });
    const beta = await bookingCompany(t, { ...BETA, spec: flatSpec(), cleaners: 10, everyDay: true });
    for (const c of [alpha, beta]) await saveRules(c, { capabilities: { credits: true } });
    const dana = await client(t, alpha, DANA);
    await alpha.as.mutation(api.clientBilling.addCredit, { companyId: alpha.companyId, customerId: dana, amountCents: 5000, reason: "Thanks." });
    const there = await toReview(t, beta);
    await t.mutation(api.bookingSessions.askCreditCode, { token: there });
    expect(await codes(t)).toEqual([]);
    await expect(beta.as.query(api.clientBilling.credit, { companyId: beta.companyId, customerId: dana })).rejects.toThrow();
    // No way to send a code: nothing is offered, rather than a wait for an email that never comes.
    vi.stubEnv("EMAIL_PROVIDER", "");
    const waiting = await toReview(t, alpha, { visitor: "visitor-no-email", day: 2 });
    expect((await see(t, waiting)).credit).toBeNull();
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    await saveRules(alpha, { capabilities: {} });
    const here = await toReview(t, alpha);
    expect((await see(t, here)).credit).toBeNull();
    await expect(t.mutation(api.bookingSessions.askCreditCode, { token: here })).rejects.toThrow("can't be used online");
  });
});

describe("using it", () => {
  it("comes off what is paid, not off the price, and is used once however often the payment is told", async () => {
    const { t, c, dana } = await creditShop();
    const token = await toReview(t, c);
    expect((await see(t, token)).quote).toMatchObject({ grandTotalCents: 20000, dueNowCents: 10000 });
    await prove(t, token);
    // Half of what is left: $75 now and $75 later. The price and its lines are what they were.
    expect((await see(t, token)).quote).toMatchObject({ grandTotalCents: 20000, creditCents: 5000, dueNowCents: 7500, balanceCents: 7500 });
    await accept(t, token);
    await giveDetails(t, token);
    const paymentId = await finishPaying(t, token);
    for (let i = 0; i < 3; i += 1) await t.action(internal.financeStripe.syncPayment, { paymentId });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.invoices).toMatchObject([{ customerId: dana, totals: { totalCents: 20000, creditedCents: 5000, paidCents: 7500, balanceCents: 7500 } }]);
    expect(got.jobs).toMatchObject([{ customerId: dana, priceCents: 20000 }]);
    expect(await uses(t)).toEqual([{ status: "applied", cents: 5000 }]);
    expect(await left(c, dana)).toBe(0);
    // Nothing to pay yet: a link now would open a page that asks for nothing. It is there once the balance is asked for.
    expect((await see(t, token)).confirmation.money).toMatchObject({ totalCents: 20000, creditCents: 5000, paidCents: 7500, leftCents: 7500, askedCents: 0, payUrl: null });
    await t.run((ctx) => ctx.db.patch(got.invoices[0]!._id, { balanceRequestedAt: Date.now() }));
    expect((await see(t, token)).confirmation.money).toMatchObject({ leftCents: 7500, askedCents: 7500, payUrl: expect.stringContaining("/c/pay/") });
  });

  it("can pay for all of it: nothing is charged, and it still has its invoice", async () => {
    const { t, c, dana } = await creditShop([15000, 9000]);
    const token = await toReview(t, c);
    await prove(t, token);
    expect((await see(t, token)).quote).toMatchObject({ creditCents: 20000, dueNowCents: 0, balanceCents: 0 });
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.confirm, { token });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.payments).toEqual([]);
    expect(got.invoices).toMatchObject([{ status: "paid", totals: { totalCents: 20000, creditedCents: 20000, paidCents: 0, balanceCents: 0 } }]);
    expect(got.jobs).toHaveLength(1);
    expect(await left(c, dana)).toBe(4000);
  });

  it("never leaves an amount too small to charge", async () => {
    const { t, c } = await creditShop([19980]);
    const token = await toReview(t, c);
    await prove(t, token);
    // Twenty cents can't be charged, so a little less credit is used and all that is left is paid today.
    const quote = (await see(t, token)).quote!;
    expect(quote.dueNowCents).toBeGreaterThanOrEqual(50);
    expect(quote).toMatchObject({ creditCents: 20000 - quote.dueNowCents, balanceCents: 0 });
    await accept(t, token);
    await giveDetails(t, token);
    await finishPaying(t, token);
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ status: "paid", totals: { balanceCents: 0, creditedCents: quote.creditCents, paidCents: quote.dueNowCents } }]);
    expect(await uses(t)).toEqual([{ status: "applied", cents: quote.creditCents }]);
  });

  it("two bookings at the same moment can't use the same dollar", async () => {
    const { t, c, dana } = await creditShop([15000]);
    const one = await toReview(t, c, { visitor: "visitor-one" });
    const two = await toReview(t, c, { visitor: "visitor-two", day: 2 });
    await t.mutation(api.bookingSessions.askCreditCode, { token: one });
    await t.mutation(api.bookingSessions.askCreditCode, { token: two });
    const [first, second] = await codes(t);
    await Promise.all([t.mutation(api.bookingSessions.enterCreditCode, { token: one, code: first! }), t.mutation(api.bookingSessions.enterCreditCode, { token: two, code: second! })]);
    const used = [(await see(t, one)).quote!.creditCents, (await see(t, two)).quote!.creditCents];
    expect(used.sort()).toEqual([0, 15000]);
    expect((await uses(t)).reduce((sum, use) => sum + use.cents, 0)).toBe(15000);
    // Not wanted here after all: the other booking has it as soon as it asks.
    const winner = (await see(t, one)).quote!.creditCents ? one : two;
    const loser = winner === one ? two : one;
    await t.mutation(api.bookingSessions.useCredit, { token: winner, use: false });
    await t.mutation(api.bookingSessions.useCredit, { token: loser, use: true });
    expect([(await see(t, winner)).quote!.creditCents, (await see(t, loser)).quote!.creditCents]).toEqual([0, 15000]);
    expect(await left(c, dana)).toBe(0);
  });

  it("goes back when the booking is left, but stays with one whose payment is on its way", async () => {
    const { t, c, dana } = await creditShop();
    const token = await toReview(t, c);
    await prove(t, token);
    expect(await left(c, dana)).toBe(0);
    vi.setSystemTime(Date.now() + 3 * 60 * MINUTE);
    await t.mutation(internal.bookingOps.sweep, {});
    expect(await uses(t)).toEqual([]);
    expect(await left(c, dana)).toBe(5000);

    const paying = await toReview(t, c, { visitor: "visitor-bank" });
    await prove(t, paying);
    await accept(t, paying);
    await giveDetails(t, paying);
    const started = await t.mutation(api.bookingSessions.startPayment, { token: paying, clientKey: "credit-key-bank-0001" });
    if (!("paymentId" in started)) throw new Error("refused");
    await soon(t);
    const row = (await t.run((ctx) => ctx.db.get(started.paymentId)))!;
    stripe.settle(row.stripe!.paymentIntentId!, "processing");
    await t.action(internal.financeStripe.syncPayment, { paymentId: started.paymentId });
    vi.setSystemTime(Date.now() + 4 * DAY);
    await t.mutation(internal.bookingOps.sweep, {});
    expect(await uses(t)).toEqual([{ status: "reserved", cents: 5000 }]);
    expect(await left(c, dana)).toBe(0);
  });

  it("comes back with a voided invoice or a reversed credit, once, and never past its last day", async () => {
    const { t, c, dana } = await creditShop([]);
    await c.as.mutation(api.clientBilling.addCredit, { companyId: c.companyId, customerId: dana, amountCents: 20000, reason: "Thanks.", days: 30 });
    const book = async (visitor: string, day: number) => {
      const token = await toReview(t, c, { visitor, day });
      await prove(t, token);
      await accept(t, token);
      await giveDetails(t, token);
      await t.mutation(api.bookingSessions.confirm, { token });
      return (await records(t, c.companyId)).invoices.at(-1)!;
    };
    const invoice = await book("visitor-void", 1);
    expect(await left(c, dana)).toBe(0);
    const credit = (await t.run((ctx) => ctx.db.query("invoiceCredits").collect()))[0]!;
    expect(credit).toMatchObject({ customerCredit: true, amountCents: 20000 });
    await c.as.mutation(api.finance.reverseCredit, { companyId: c.companyId, creditId: credit._id, reason: "Booked by mistake." });
    await c.as.mutation(api.finance.reverseCredit, { companyId: c.companyId, creditId: credit._id, reason: "Again." });
    expect(await left(c, dana)).toBe(20000);
    expect((await t.run((ctx) => ctx.db.get(invoice._id)))!.totals).toMatchObject({ creditedCents: 0, balanceCents: 20000 });
    vi.setSystemTime(Date.now() + 31 * DAY);
    expect(await left(c, dana)).toBe(0);
    const late = await toReview(t, c, { visitor: "visitor-late" });
    // Nothing to use, so no code goes, and the answer doesn't say so.
    const sent = (await codes(t)).length;
    expect(await t.mutation(api.bookingSessions.askCreditCode, { token: late })).toMatchObject({ ok: true });
    expect(await codes(t)).toHaveLength(sent);
  });

  it("a request uses none, and a withdrawn credit is gone from an open booking", async () => {
    const { t, c } = await creditShop();
    const token = await toReview(t, c);
    await prove(t, token);
    const [row] = await t.run((ctx) => ctx.db.query("customerCredits").collect());
    await c.as.mutation(api.clientBilling.withdrawCredit, { companyId: c.companyId, creditId: row!._id });
    await t.mutation(api.bookingSessions.useCredit, { token, use: true });
    expect((await see(t, token)).quote).toMatchObject({ creditCents: 0, dueNowCents: 10000 });
    expect(await uses(t)).toEqual([]);
  });
});

const PROMO = (approved = true, patch: { startsOn?: string | null; endsOn?: string | null } = {}): Spec =>
  flatSpec({ modifiers: { ...defaultModifiers(), promotions: [{ id: "friend", label: "10% off for new customers", discount: { kind: "percent", value: 10 }, startsOn: null, endsOn: null, ...patch, approved }] } });

/** Olive has booked before and shares her code. */
async function referralShop(spec: Spec = PROMO(), referrals: Record<string, unknown> = { rewardCents: 2500, rewardDays: 90, friendPromotionId: "friend" }) {
  const { t, c } = await shopWith(spec);
  await saveRules(c, { capabilities: { referrals: true, credits: true }, referrals });
  const olive = await client(t, c, "olive@example.com", { name: "Olive Hart", phone: "+16175550111" });
  await t.run((ctx) => ctx.db.insert("properties", { companyId: c.companyId, customerId: olive, address: { line1: "9 Elm St", city: "Boston", region: "MA", postalCode: "02108" }, kind: "home", status: "active", createdAt: Date.now() }));
  await t.run((ctx) => ctx.db.insert("referralCodes", { companyId: c.companyId, customerId: olive, code: "ABCDEFGH", createdAt: Date.now() }));
  return { t, c, olive };
}
const arrive = async (t: T, c: BookingCompany, visitorKey: string, ref?: string) => {
  const started = await t.mutation(api.bookingPublic.start, { secret: PUBLIC_SECRET, handle: c.handle, slug: c.slug, postalCode: "02108", attribution: { source: "newsletter", medium: "", campaign: "", referrer: "", landing: "" }, visitorKey, ...(ref ? { wanted: { ref } } : {}) });
  if (!("token" in started)) throw new Error("refused");
  return started.token as string;
};
async function bookAs(t: T, c: BookingCompany, token: string, who: { email: string; phone?: string; line1?: string }, day = 1) {
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Fern", lastName: "New", email: who.email, phone: who.phone ?? "(617) 555-0177", textOk: false });
  await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
  await chooseOn(t, token, await openDay(t, token, day));
  await giveDetails(t, token, { ...ADDRESS, line1: who.line1 ?? "77 Oak St" });
  await accept(t, token);
}
const confirm = async (t: T, token: string) => {
  await t.mutation(api.bookingSessions.confirm, { token });
  await soon(t);
  return (await see(t, token)).status;
};
const referrals = (t: T) => t.run((ctx) => ctx.db.query("referrals").collect());
const finish = async (t: T, c: BookingCompany, jobId: Id<"jobs">) => {
  await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
};

describe("referrals", () => {
  it("are apart from the campaign, take off only what Services approved, and thank the referrer once after the visit", async () => {
    const { t, c, olive } = await referralShop();
    const token = await arrive(t, c, "visitor-fern", "abcdefgh");
    await bookAs(t, c, token, { email: "fern@example.com" });
    const view = await see(t, token);
    expect(view.referral).toEqual({ given: true, code: "ABCDEFGH", open: false });
    expect(view.quote).toMatchObject({ grandTotalCents: 18000, lines: expect.arrayContaining([expect.objectContaining({ kind: "discount", amountCents: -2000 })]) });
    expect(await confirm(t, token)).toBe("confirmed");
    const [row] = await referrals(t);
    expect(row).toMatchObject({ referrerId: olive, status: "pending", rewardCents: 2500 });
    expect(await left(c, olive)).toBe(0);
    const session = (await records(t, c.companyId)).sessions[0]!;
    expect(session.attribution).toMatchObject({ source: "newsletter" });
    await finish(t, c, row!.jobId);
    await t.mutation(internal.bookingOps.settleReferrals, {});
    await t.mutation(internal.bookingOps.settleReferrals, {});
    expect(await left(c, olive)).toBe(2500);
    expect(await t.run((ctx) => ctx.db.query("customerCredits").collect())).toHaveLength(1);
    vi.setSystemTime(Date.now() + 91 * DAY);
    expect(await left(c, olive)).toBe(0);
  });

  it("say nothing about a discount that isn't approved or has ended", async () => {
    for (const spec of [PROMO(false), PROMO(true, { endsOn: "2020-01-31" })]) {
      const { t, c } = await referralShop(spec);
      const token = await arrive(t, c, "visitor-plain", "ABCDEFGH");
      await bookAs(t, c, token, { email: "fern@example.com" });
      const view = await see(t, token);
      expect(view.quote).toMatchObject({ grandTotalCents: 20000 });
      expect(view.offers[0]!.savings).toBeNull();
      await confirm(t, token);
      expect((await see(t, token)).confirmation.share).toMatchObject({ friend: null });
    }
  });

  it("don't count for the referrer themselves, by email, phone or home, or for somebody already served or counted", async () => {
    const { t, c } = await referralShop();
    const tries: { email: string; phone?: string; line1?: string }[] = [{ email: "Olive@Example.com" }, { email: "olive2@example.com", phone: "617-555-0111" }, { email: "olive3@example.com", line1: "9  elm st" }];
    for (const [i, who] of tries.entries()) {
      const token = await arrive(t, c, `visitor-self-${i}`, "ABCDEFGH");
      await bookAs(t, c, token, who, i + 1);
      expect((await see(t, token)).referral).toMatchObject({ code: null });
      expect((await see(t, token)).quote).toMatchObject({ grandTotalCents: 20000 });
      await confirm(t, token);
    }
    expect(await referrals(t)).toEqual([]);
    const first = await arrive(t, c, "visitor-fern-1", "ABCDEFGH");
    await bookAs(t, c, first, { email: "fern@example.com", phone: "(617) 555-0188", line1: "31 Pine Ave" }, 5);
    await confirm(t, first);
    const again = await arrive(t, c, "visitor-fern-2", "ABCDEFGH");
    await bookAs(t, c, again, { email: "fern@example.com", phone: "(617) 555-0188", line1: "31 Pine Ave" }, 6);
    expect((await see(t, again)).quote).toMatchObject({ grandTotalCents: 20000 });
    await confirm(t, again);
    expect(await referrals(t)).toHaveLength(1);
    // Another email doesn't make a customer new: their phone is already on file.
    const renamed = await arrive(t, c, "visitor-fern-3", "ABCDEFGH");
    await bookAs(t, c, renamed, { email: "fern.new@example.com", phone: "617-555-0188", line1: "8 Birch Rd" }, 7);
    expect((await see(t, renamed)).referral).toMatchObject({ code: null });
    expect((await see(t, renamed)).quote).toMatchObject({ grandTotalCents: 20000 });
  });

  it("earn nothing for a visit that was cancelled, and wait for one that isn't reviewed", async () => {
    const { t, c, olive } = await referralShop();
    const token = await arrive(t, c, "visitor-fern", "ABCDEFGH");
    await bookAs(t, c, token, { email: "fern@example.com" });
    await confirm(t, token);
    const [row] = await referrals(t);
    await t.mutation(internal.bookingOps.settleReferrals, {});
    expect(await referrals(t)).toMatchObject([{ status: "pending" }]);
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: row!.jobId, reason: "Moved away." });
    await t.mutation(internal.bookingOps.settleReferrals, {});
    expect(await referrals(t)).toMatchObject([{ status: "void" }]);
    expect(await left(c, olive)).toBe(0);
  });

  it("can be typed once, mean nothing at another company, and can't be changed for a better one", async () => {
    const { t, c } = await referralShop();
    const token = await arrive(t, c, "visitor-typed");
    expect(await t.mutation(api.bookingSessions.enterReferral, { token, code: "ZZZZZZZZ" })).toMatchObject({ ok: false });
    expect(await t.mutation(api.bookingSessions.enterReferral, { token, code: "abcd-efgh" })).toEqual({ ok: true });
    expect(await t.mutation(api.bookingSessions.enterReferral, { token, code: "ABCDEFGH" })).toMatchObject({ ok: false, why: expect.stringContaining("already") });
    const beta = await bookingCompany(t, { ...BETA, spec: PROMO(), cleaners: 10, everyDay: true });
    await saveRules(beta, { capabilities: { referrals: true }, referrals: { rewardCents: 2500, friendPromotionId: "friend" } });
    const there = await arrive(t, beta, "visitor-beta", "ABCDEFGH");
    expect((await see(t, there)).referral).toEqual({ given: false, code: null, open: true });
    expect(await t.mutation(api.bookingSessions.enterReferral, { token: there, code: "ABCDEFGH" })).toMatchObject({ ok: false });
  });
});

describe("what a finished booking shows", () => {
  it("a confirmed one has its visits, its money and a link to share with nothing of theirs in it", async () => {
    const { t, c } = await referralShop();
    const token = await arrive(t, c, "visitor-fern");
    await bookAs(t, c, token, { email: "fern@example.com" });
    expect((await see(t, token)).confirmation).toMatchObject({ visits: [], share: null });
    expect(await t.mutation(api.bookingSessions.askCreditCode, { token })).toMatchObject({ ok: true });
    await confirm(t, token);
    const { confirmation } = await see(t, token);
    expect(confirmation).toMatchObject({ visits: [{ visit: 1, of: 1 }], share: { path: `/b/${c.handle}/${c.slug}`, rewardCents: 2500, rewardDays: 90, friend: "10% off for new customers" } });
    const { code } = (await t.mutation(api.bookingSessions.shareCode, { token })) as { code: string };
    expect(await t.mutation(api.bookingSessions.shareCode, { token })).toEqual({ code });
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(`${confirmation.share!.path}?ref=${code}`).not.toMatch(/fern|bk_|oak/i);
    // Moved by the office: the page and the calendar follow the visit.
    const [job] = (await records(t, c.companyId)).jobs;
    await t.run((ctx) => ctx.db.patch(job!._id, { startsAt: job!.startsAt + DAY, endsAt: job!.endsAt + DAY }));
    const moved = await see(t, token);
    expect(moved.confirmation.visits[0]!.startsAt).toBe(job!.startsAt + DAY);
    expect(moved.schedule!.startsAt).toBe(job!.startsAt + DAY);
    // A cancelled visit isn't put in a calendar.
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: job!._id, reason: "Not needed." });
    expect((await see(t, token)).confirmation.visits).toEqual([]);
  });

  it("two visits are two entries of one purchase, and a request has none", async () => {
    const { t, c } = await pairShop();
    await saveRules(c, { capabilities: { pairs: true, referrals: true } });
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 1));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[0]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    if ((await see(t, token)).quote!.dueNowCents > 0) throw new Error("This company takes nothing today.");
    await t.mutation(api.bookingSessions.confirm, { token });
    expect((await see(t, token)).confirmation.visits).toMatchObject([{ visit: 1, of: 2 }, { visit: 2, of: 2 }]);
    const events = (await records(t, c.companyId)).sessions[0]!._id;
    const rows = await t.run(async (ctx) => (await ctx.db.query("bookingEvents").collect()).filter((e) => e.sessionId === events));
    expect(rows.filter((e) => e.type === "booking_confirmed")).toMatchObject([{ visits: 2, detail: "two_visits" }]);
    expect(rows.filter((e) => e.type === "bundle_confirmed")).toHaveLength(1);
  });
});

describe("results", () => {
  it("count requests, purchases and visits apart, leave tests out, and hold nothing a customer gave", async () => {
    const { t, c } = await referralShop();
    const token = await arrive(t, c, "visitor-fern", "ABCDEFGH");
    await bookAs(t, c, token, { email: "fern@example.com" });
    await t.mutation(api.bookingSessions.updateAccess, { token, notes: "Key under the blue pot." });
    await confirm(t, token);
    // Same page, now taking requests only.
    await saveRules(c, { scheduling: { mode: "request", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 } });
    const asks = await arrive(t, c, "visitor-asks");
    await bookAs(t, c, asks, { email: "gale@example.com" }, 2);
    await t.mutation(api.bookingSessions.sendRequest, { token: asks });
    const { token: test } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    expect(test).toBeTruthy();
    const results = await c.as.query(api.bookingExperiences.analytics, { companyId: c.companyId, experienceId: c.experienceId, days: 30, test: false });
    expect(results).toMatchObject({ started: 2, confirmed: 1, visits: 1, requests: 1, held: 1, bundles: 0, plans: 0, offers: [{ kind: "service", chosen: 2, confirmed: 1 }], reasons: [{ reason: "preferred_time", count: 1 }] });
    const stored = JSON.stringify(await t.run((ctx) => ctx.db.query("bookingEvents").collect()));
    expect(stored).not.toMatch(/fern|gale|oak|blue pot|555|ABCDEFGH|bk_/i);
  });
});
