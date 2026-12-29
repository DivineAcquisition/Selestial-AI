/**
 * @vitest-environment edge-runtime
 *
 * Many people and many notices at once, on one thing (docs/reliability/44-stress-pass.md): 2, 5 and 20 customers after the
 * last time, cleaners after the last place and managers over one decision; and one payment notice delivered once, 10 and 100
 * times, out of order and beside another customer's own. A second company does its own business the whole time.
 *
 * Mutations run one at a time here, as they do in Convex, so what these races show is what the second and the twentieth
 * request find, and that work scheduled by each of them has one effect. Convex's own conflict retries are not shown here.
 *
 *   STRESS_SEEDS=1,2,3 npx vitest run convex/reliabilityStress.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, BETA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { flush, linkFor, setup } from "../tests/dispatchHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, JOB_END, JOB_START, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { mockOutbox } from "./lib/messaging/provider";

vi.setConfig({ testTimeout: 180_000 });
const SEEDS = (process.env.STRESS_SEEDS ?? "11,12,13").split(",").map(Number);
const CROWD = [2, 5, 20];
const DEPOSIT = { id: "deposit", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function shuffled<V>(rows: V[], next: () => number): V[] {
  const out = [...rows];
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}
const soon = async (t: T, ms = 5) => { for (let i = 0; i < 8; i += 1) { vi.advanceTimersByTime(ms); await t.finishInProgressScheduledFunctions(); } };

let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, MESSAGING_PROVIDER: "mock" })) vi.stubEnv(name, value);
  mockOutbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

async function shop(t: T, input: typeof ALPHA, cleaners = 1): Promise<BookingCompany> {
  const c = await bookingCompany(t, { ...input, cleaners, everyDay: true });
  await connectStripe(c, stripe, () => soon(t));
  await choosePolicy(c, DEPOSIT);
  return c;
}
async function deliver(t: T, intentId: string, type = "payment_intent.succeeded", eventId = `evt_${intentId}_${type}`) {
  const account = stripe.state.intents.get(intentId)!.account;
  const body = JSON.stringify({ id: eventId, type, account, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
  const reply = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": await signForTests(BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!, body, Math.floor(Date.now() / 1000)) }, body });
  expect(reply.status).toBe(200);
}
/** Whatever the customers did: each visit is one confirmed booking's, the company never holds more than it has cleaners for, and every payment is in the books once and in front of somebody. */
async function books(t: T, c: BookingCompany, cleaners: number, account: string) {
  const got = await records(t, c.companyId);
  const live = got.jobs.filter((job) => job.status !== "cancelled");
  for (const job of live) expect(live.filter((other) => other.startsAt < job.endsAt && other.endsAt > job.startsAt).length, "visits at one time").toBeLessThanOrEqual(cleaners);
  const confirmed = got.sessions.filter((row) => row.status === "confirmed");
  expect(new Set(confirmed.map((row) => row.jobId)).size).toBe(confirmed.length);
  expect(live).toHaveLength(confirmed.length);
  const took = [...stripe.state.intents.values()].filter((pi) => pi.account === account && pi.status === "succeeded");
  const paid = got.payments.filter((row) => row.status === "succeeded");
  expect(paid.map((row) => row.amountCents).sort(), "the books and Stripe").toEqual(took.map((pi) => pi.amount).sort());
  for (const payment of paid) {
    const session = got.sessions.find((row) => row.invoiceId === payment.invoiceId);
    expect(["confirmed", "needs_attention"], `a payment behind a booking that is ${session?.status}`).toContain(session?.status);
  }
  return { ...got, confirmed, live, paid };
}

describe("one time left", () => {
  for (const crowd of CROWD) {
    it.each(SEEDS)(`goes to one of ${crowd} customers, and the others are told, not charged (seed %i)`, async (seed) => {
      const next = random(seed);
      const t = start();
      const c = await shop(t, ALPHA);
      const account = [...stripe.state.accounts.keys()][0]!;
      const other = await shop(t, BETA);
      const otherAccount = [...stripe.state.accounts.keys()][1]!;
      // Everybody has the page open on the same day before anybody chooses.
      const people: string[] = [];
      for (let i = 0; i < crowd; i += 1) {
        const token = await startBooking(t, c, "02108", `visitor-${i}`);
        await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: `Whitfield ${i}`, email: `dana${i}@example.com`, phone: `(617) 555-${String(1000 + i)}`, textOk: false });
        await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
        await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
        people.push(token);
      }
      const date = (await t.query(api.bookingSessions.days, { token: people[0]! }))!.days.find((day) => day.available)!.date;
      const { startsAt } = (await t.query(api.bookingSessions.slots, { token: people[0]!, date }))!.find((row) => row.available)!;
      const chose = await Promise.all(shuffled(people, next).map(async (token) => ({ token, out: await t.mutation(api.bookingSessions.chooseTime, { token, startsAt }) })));
      const winners = chose.filter((row) => "ok" in row.out && row.out.ok);
      expect(winners).toHaveLength(1);
      // Each of the others is told in words, and can still take another time.
      for (const row of chose.filter((item) => item !== winners[0])) expect(JSON.stringify(row.out)).toMatch(/time|taken|open|available/i);
      const loser = chose.find((row) => row !== winners[0])!.token;
      const elsewhere = (await t.query(api.bookingSessions.days, { token: loser }))!.days.filter((day) => day.available);
      expect(elsewhere.length).toBeGreaterThan(0);

      // The winner presses Pay on two tabs while the other company's customer pays too.
      const token = winners[0]!.token;
      const quote = (await see(t, token)).quote!;
      await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote.inputHash, grandTotalCents: quote.grandTotalCents!, dueNowCents: quote.dueNowCents });
      await giveDetails(t, token);
      const theirs = await startBooking(t, other, "02108", "visitor-other");
      await toAccepted(t, other, theirs);
      await giveDetails(t, theirs);
      const pressed = await Promise.all([t.mutation(api.bookingSessions.startPayment, { token, clientKey: `tab-one-${seed}-0000` }), t.mutation(api.bookingSessions.startPayment, { token, clientKey: `tab-two-${seed}-0000` }), t.mutation(api.bookingSessions.startPayment, { token: theirs, clientKey: `other-${seed}-0000` })]);
      expect(pressed.every((row) => "paymentId" in row)).toBe(true);
      await soon(t);
      for (const pi of shuffled([...stripe.state.intents.values()].filter((row) => row.status === "requires_payment_method"), next)) {
        const known = await t.run(async (ctx) => (await ctx.db.query("payments").collect()).find((row) => row.stripe?.paymentIntentId === pi.id));
        if (known?.status !== "awaiting_customer") continue;
        stripe.settle(pi.id, "succeeded");
        await deliver(t, pi.id);
        await soon(t);
      }
      const mine = await books(t, c, 1, account);
      expect(mine.live).toMatchObject([{ startsAt }]);
      expect(mine.paid).toHaveLength(1);
      expect((await books(t, other, 1, otherAccount)).live).toHaveLength(1);
    });
  }
});

describe("one place left on a visit", () => {
  for (const crowd of CROWD) {
    it(`goes to one of ${crowd} cleaners who all press Accept, and nobody else is told they have it`, async () => {
      const s = await setup(["Lena"]);
      const cleaners: { cleanerId: Id<"cleaners">; phone: string }[] = [];
      for (let i = 0; i < crowd; i += 1) {
        const cleanerId = await dispatchCleaner(s.as, s.companyId, `Cleaner ${i}`);
        const phone = `+1555020${String(1000 + i)}`;
        await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId, phone });
        cleaners.push({ cleanerId, phone });
      }
      const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
      for (const { cleanerId } of cleaners) await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId, respondBy: JOB_START - 60 * 60_000, payCents: 6000 });
      await flush(s.t);
      const answers = await Promise.allSettled(cleaners.map(({ phone }) => s.t.mutation(api.links.acceptOffer, { token: linkFor(phone, "offer") })));
      await flush(s.t);
      expect(answers.filter((row) => row.status === "fulfilled" && row.value.jobToken)).toHaveLength(1);
      // Somebody who was too late is refused in words, and their page says the visit was filled.
      const late = answers.findIndex((row) => row.status === "rejected");
      expect((await s.t.query(api.links.offer, { token: linkFor(cleaners[late]!.phone, "offer") })).state).toBe("filled");
      const { assignments } = await s.job(jobId);
      expect(assignments.filter((row) => row.status === "accepted")).toHaveLength(1);
      expect(assignments.filter((row) => row.status === "offered")).toHaveLength(0);
      // One confirmation, to the one who has it.
      const told = mockOutbox.filter((row) => /you're confirmed/i.test(row.body)).map((row) => row.to);
      expect(told).toHaveLength(1);
      // Pressing again changes nothing for anybody.
      await Promise.all(cleaners.map(({ phone }) => s.t.mutation(api.links.acceptOffer, { token: linkFor(phone, "offer") }).catch(() => null)));
      await flush(s.t);
      expect((await s.job(jobId)).assignments.filter((row) => row.status === "accepted")).toHaveLength(1);
      expect(mockOutbox.filter((row) => /you're confirmed/i.test(row.body))).toHaveLength(1);
    });
  }
});

describe("one decision", () => {
  for (const crowd of CROWD) {
    it(`is carried out once when ${crowd} managers approve and skip it together`, async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const place = await dispatchPlace(as, companyId);
      await dispatchCleaner(as, companyId, "Rosa");
      await dispatchJob(as, companyId, place, { startsAt: JOB_START, endsAt: JOB_END });
      const managers = [as];
      for (let i = 1; i < crowd; i += 1) managers.push(await addMember(t, as, companyId, `manager-${i}`, "manager"));
      const [approval] = await as.query(api.approvals.list, { companyId });
      const before = await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).length);
      const out = await Promise.allSettled(managers.map((who, i) => who.mutation(api.approvals.decide, i % 3 === 2 ? { companyId, approvalId: approval!._id, decision: "skipped", note: "Not her" } : { companyId, approvalId: approval!._id, decision: "approved" })));
      expect(out.filter((row) => row.status === "fulfilled")).toHaveLength(1);
      for (const row of out) if (row.status === "rejected") expect((row.reason as { data?: { message?: string } }).data?.message).toMatch(/already approved/);
      await flush(t);
      expect(await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((row) => row.status === "offered").length)).toBe(1);
      expect(await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).length)).toBe(before + 1);
    });
  }
});

describe("the same notice again and again", () => {
  for (const times of [1, 10, 100]) {
    it.each(SEEDS)(`takes each of two real payments once when every notice comes ${times}× in any order, with older ones after it (seed %i)`, async (seed) => {
      const next = random(seed);
      const t = start();
      const c = await shop(t, ALPHA, 2);
      const account = [...stripe.state.accounts.keys()][0]!;
      const ids: string[] = [];
      for (const [i, email] of ["dana@example.com", "omar@example.com"].entries()) {
        const token = await startBooking(t, c, "02108", `visitor-${i}`);
        await toAccepted(t, c, token, { email });
        await giveDetails(t, token);
        const paying = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `pay-${seed}-${i}-0000` });
        if (!("paymentId" in paying)) throw new Error(JSON.stringify(paying));
        await soon(t);
        ids.push(stripe.intentsFor(paying.paymentId)[0]!.id);
      }
      for (const id of ids) stripe.settle(id, "succeeded");
      // Every notice Stripe could still be holding for these two, each many times: the success, and what came before it.
      const queue = shuffled(ids.flatMap((id) => ["payment_intent.succeeded", "payment_intent.processing", "payment_intent.payment_failed"].flatMap((type) => Array.from({ length: times }, () => ({ id, type })))), next);
      for (const [n, row] of queue.entries()) {
        await deliver(t, row.id, row.type);
        // Now and then the work a notice scheduled runs before the next arrives; otherwise it piles up, as after a restart.
        if (next() < 0.2 || n === queue.length - 1) await soon(t);
        if (next() < 0.02) { vi.advanceTimersByTime(11 * 60_000); await t.action(internal.financeStripe.reconcile, {}).catch(() => t.mutation(internal.financeStripe.reconcile as never, {} as never)); }
      }
      await soon(t, 60_000);
      const got = await books(t, c, 2, account);
      expect(got.paid).toHaveLength(2);
      expect(got.live).toHaveLength(2);
      expect(got.invoices.map((row) => row.totals.paidCents), "each invoice has its own deposit").toEqual(got.invoices.map((row) => row.depositCents));
      const confirmations = got.messages.filter((row) => row.purpose === "booking_confirmation");
      expect(new Set(confirmations.map((row) => row.dedupeKey)).size, "one confirmation for each customer").toBe(2);
      expect(confirmations).toHaveLength(2);
      const received = await t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "payment.succeeded").length);
      expect(received, "each payment is received once in the history").toBe(2);
    });
  }
});
