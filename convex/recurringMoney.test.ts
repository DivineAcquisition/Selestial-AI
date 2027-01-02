/**
 * @vitest-environment edge-runtime
 *
 * Recurring money from the booking page to the ledger, against the brief's own numbers (R01, R02, R07, R08, R14, R15;
 * docs/recurring/05-money.md). What Stripe was asked is counted at the stand-in, apart from what the app says it did.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, records, see } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, refusal, type T } from "../tests/harness";
import { alsoOffer, chooseOn, DEEP, flatSpec, HALF, openDay, planShop, toCalendar } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const DAY = 86_400_000;
let stripe = fakeStripe();
let keys = 0;
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  vi.stubEnv("RECURRING_WORKSPACE", "on");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});
type Shop = Awaited<ReturnType<typeof planShop>>["c"];
const soon = async (t: T, turns = 10) => {
  for (let i = 0; i < turns; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
const pay = async (t: T, token: string, key = `client-key-${(keys += 1)}-0000`) => {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: key });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId as Id<"payments">;
};
const settled = async (t: T, paymentId: Id<"payments">) => {
  stripe.settle((await t.run((ctx) => ctx.db.get(paymentId)))!.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
};
/** What the bank really took, by its own list. */
const taken = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").map((pi) => pi.amount);

/** $185 every 14 days, the first visit a $249 deep clean with $50 down. */
async function enrolled() {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await planShop(flatSpec({ name: "Home clean", pricing: { method: "fixed", amountCents: 18_500, laborMinutes: 120 }, modifiers: { ...flatSpec().modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "fixed", value: 0 } }] } } }));
  await connectStripe(c, stripe, () => t.finishAllScheduledFunctions(vi.runAllTimers));
  await choosePolicy(c, { ...HALF, kind: "deposit_fixed", cents: 5_000 } as never);
  const deep = await alsoOffer(c, DEEP({ pricing: { method: "fixed", amountCents: 24_900, laborMinutes: 240 } }));
  await editForm(c, (def) => void (def.services.offered[0]!.repeat!.firstKey = deep));
  const token = await toCalendar(t, c, { schedule: "every_14_days" });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, schedule: "every_14_days", firstKey: deep, addOns: [], answers: {} });
  await chooseOn(t, token, await openDay(t, token, 1));
  await accept(t, token);
  await giveDetails(t, token);
  await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
  // Two presses with the same key, then the notice, the return and the scheduler again.
  const key = `client-key-${(keys += 1)}-0000`;
  const [a, b] = await Promise.all([pay(t, token, key), pay(t, token, key)]);
  expect(a).toBe(b);
  await settled(t, a);
  await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: a });
  await t.action(internal.financeStripe.syncPayment, { paymentId: a });
  await soon(t);
  const plan = (await t.run((ctx) => ctx.db.query("servicePlans").collect()))[0]!;
  return { t, c, token, plan, ref: `service:${plan._id}` };
}
const visits = async (t: T, c: Shop) => (await records(t, c.companyId)).jobs.filter((job) => job.planId).sort((a, b) => a.startsAt - b.startsAt);
async function finish(t: T, c: Shop, jobId: Id<"jobs">) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  await soon(t);
}
const money = (t: T) => t.run(async (ctx) => ({ invoices: await ctx.db.query("invoices").collect(), payments: await ctx.db.query("payments").collect() }));
/** Each invoice added up here from its own payments, then the company's, and nothing unexplained on any one of them. */
async function agrees(t: T, c: Shop, bank: number) {
  const { invoices, payments } = await money(t);
  for (const invoice of invoices.filter((row) => row.status !== "void")) {
    const on = payments.filter((row) => row.invoiceId === invoice._id && row.status === "succeeded");
    expect(invoice.totals.balanceCents).toBe(invoice.totals.totalCents - invoice.totals.creditedCents - on.reduce((sum, row) => sum + row.amountCents, 0) + invoice.totals.refundedCents);
  }
  expect(payments.filter((row) => row.status === "succeeded").reduce((sum, row) => sum + row.amountCents, 0)).toBe(bank);
  expect(taken().reduce((sum, cents) => sum + cents, 0)).toBe(bank);
  await c.as.mutation(api.recurringMoney.runCheck, { companyId: c.companyId });
  await soon(t, 30);
  const check = await c.as.query(api.recurringMoney.checks, { companyId: c.companyId });
  expect(check.last).toMatchObject({ state: "done", different: 0 });
  expect(check.open).toEqual([]);
}

describe("R01 and R02: a $249 first clean with $50 down, then $185 every two weeks", () => {
  it("is one plan, one first visit and one deposit, and comes to $4,874 over 26 visits", async () => {
    const { t, c, plan, ref } = await enrolled();
    expect(taken()).toEqual([5_000]);
    expect(await t.run(async (ctx) => (await ctx.db.query("servicePlans").collect()).length)).toBe(1);
    expect((await visits(t, c)).filter((job) => job.planDate === plan.startsOn)).toHaveLength(1);
    for (let turn = 0; turn < 26; turn += 1) {
      const next = (await visits(t, c)).find((job) => job.status === "scheduled")!;
      vi.setSystemTime(next.startsAt + 3 * 3_600_000);
      await finish(t, c, next._id);
      // Heard of again: the sweep, the visit's own run, and the daily booking.
      await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
      await t.mutation(internal.servicePlans.bookAll, {});
      await soon(t);
    }
    const bank = taken();
    expect(bank).toHaveLength(27);
    // $50 down and $199 left of the first, then 25 at $185: worked out here, not read from the app.
    expect(bank.slice().sort((a, b) => a - b)).toEqual([5_000, ...Array.from({ length: 25 }, () => 18_500), 19_900]);
    expect(bank.reduce((sum, cents) => sum + cents, 0)).toBe(487_400);
    await agrees(t, c, 487_400);
    const life = (await c.as.query(api.recurringMoney.forPlan, { companyId: c.companyId, ref })).life;
    expect(life).toMatchObject({ collectedCents: 487_400, refundedCents: 0, netCents: 487_400 });
  });

  it("counts what came in once, by day, and gives a refund back in its own", async () => {
    const { t, c } = await enrolled();
    const first = (await visits(t, c))[0]!;
    vi.setSystemTime(first.startsAt + 3 * 3_600_000);
    await finish(t, c, first._id);
    const see = async () => (await c.as.query(api.recurringMoney.series, { companyId: c.companyId, range: "30" })).total;
    expect(await see()).toMatchObject({ collected: 24_900, refunded: 0, net: 24_900 });
    const payment = (await money(t)).payments.find((row) => row.amountCents === 19_900)!;
    const look = await c.as.query(api.finance.refundPreview, { companyId: c.companyId, paymentId: payment._id, amountCents: 5_000, alsoCredit: false });
    expect(look).toBeTruthy();
    const refund = (amountCents: number, clientKey: string) => c.as.mutation(api.finance.requestRefund, { companyId: c.companyId, paymentId: payment._id, amountCents, reason: "Missed the oven", clientKey, alsoCredit: false, bindsTo: look.bindsTo });
    await refund(5_000, "refund-key-00001");
    await refund(5_000, "refund-key-00001").catch(() => undefined);
    await soon(t, 20);
    expect(await refusal(refund(19_900, "refund-key-00002"))).toBeTruthy();
    const after = (await money(t)).invoices.find((row) => row._id === payment.invoiceId)!;
    expect(after.totals.refundedCents).toBe(5_000);
    expect(await see()).toMatchObject({ collected: 24_900, refunded: 5_000, net: 19_900 });
  });
});

describe("When the bank says no, or nothing", () => {
  it("R07: a refused card is one debt and one to-do, never tried again by itself, and is paid once by link", async () => {
    const { t, c, ref } = await enrolled();
    const first = (await visits(t, c))[0]!;
    stripe.state.connected.answer = "declined";
    vi.setSystemTime(first.startsAt + 3 * 3_600_000);
    await finish(t, c, first._id);
    for (let i = 0; i < 4; i += 1) {
      vi.advanceTimersByTime(3_700_000);
      await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
      await soon(t);
    }
    expect(taken()).toEqual([5_000]);
    const { payments } = await money(t);
    expect(payments.filter((row) => row.automatic)).toHaveLength(1);
    const tasks = (await records(t, c.companyId)).tasks.filter((task) => task.key?.startsWith("autopay:"));
    expect(tasks).toHaveLength(1);
    await t.mutation(internal.recurringSweep.refresh, { ref });
    const issues = (await c.as.query(api.recurring.issues, { companyId: c.companyId })).rows.filter((row) => row.code === "payment_failed");
    expect(issues).toHaveLength(1);
    const bill = await c.as.query(api.recurringMoney.bill, { companyId: c.companyId, invoiceId: issues[0]!.invoiceId! });
    expect(bill).toMatchObject({ waiting: false, owedCents: 19_900, can: { sendLink: true, askBank: false } });
    // The customer pays by another way once; what is owed is gone once.
    const now = new Date(Date.now()).toISOString().slice(0, 10);
    const record = (key: string) => c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: issues[0]!.invoiceId!, amountCents: 19_900, method: "check", receivedOn: now, reference: null, note: null, clientKey: key, confirmedReceived: true } as never);
    await record("check-key-000001");
    expect(await refusal(record("check-key-000002"))).toMatch(/already paid/);
    await soon(t);
    await t.mutation(internal.recurringSweep.refresh, { ref });
    expect((await c.as.query(api.recurring.issues, { companyId: c.companyId })).rows.filter((row) => row.code === "payment_failed")).toEqual([]);
  });

  it("R08: an answer that is lost after the bank took the money is one charge, and nothing else can take it meanwhile", async () => {
    const { t, c, ref } = await enrolled();
    const first = (await visits(t, c))[0]!;
    // The bank takes the money and the answer never arrives, and it can't be asked either.
    const real = stripe.fetch;
    let silent = true;
    setStripeTransportForTests((async (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = await real(input as never, init as never);
      if (silent) throw new TypeError("network connection lost");
      return answer;
    }) as never);
    vi.setSystemTime(first.startsAt + 3 * 3_600_000);
    await finish(t, c, first._id);
    vi.advanceTimersByTime(40 * 60_000);
    await soon(t);
    expect(taken().filter((cents) => cents === 19_900)).toHaveLength(1);
    await t.mutation(internal.recurringSweep.refresh, { ref });
    const issue = (await c.as.query(api.recurring.issues, { companyId: c.companyId })).rows.find((row) => row.code === "payment_unknown")!;
    expect(issue).toMatchObject({ urgency: "now" });
    const bill = await c.as.query(api.recurringMoney.bill, { companyId: c.companyId, invoiceId: issue.invoiceId! });
    expect(bill).toMatchObject({ waiting: true, owedCents: 0, onItsWayCents: 19_900, can: { sendLink: false, recordPayment: false, updateCard: false, askBank: true } });
    expect(bill.payments.find((row) => row.automatic)!.receipt).toBe(false);
    expect(await refusal(c.as.mutation(api.recurring.setIssueAside, { companyId: c.companyId, issueId: issue.id, reason: "It's fine" }))).toMatch(/clears by itself/);
    expect(await refusal(c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: issue.invoiceId!, amountCents: 19_900, method: "cash", receivedOn: new Date(Date.now()).toISOString().slice(0, 10), reference: null, note: null, clientKey: "cash-key-000001", confirmedReceived: true } as never))).toMatch(/still owed/);
    silent = false;
    await c.as.mutation(api.recurringMoney.askBank, { companyId: c.companyId, paymentId: bill.payments.find((row) => row.automatic)!.id });
    await soon(t, 20);
    for (let i = 0; i < 3; i += 1) {
      vi.advanceTimersByTime(3_700_000);
      await t.mutation(internal.financeStripe.reconcile, {});
      await soon(t);
    }
    expect(taken().filter((cents) => cents === 19_900)).toHaveLength(1);
    await t.mutation(internal.recurringSweep.refresh, { ref });
    expect((await c.as.query(api.recurring.issues, { companyId: c.companyId })).rows.filter((row) => row.money)).toEqual([]);
    await agrees(t, c, 24_900);
  });

  it("R15: switched off between the visit and the bank, nothing is charged, and it is charged once when it is on again", async () => {
    const { t, c } = await enrolled();
    const first = (await visits(t, c))[0]!;
    vi.setSystemTime(first.startsAt + 3 * 3_600_000);
    const turn = (on: boolean) => c.as.mutation(api.recurringControls.set, { companyId: c.companyId, control: "collect", on, reason: "Looking into something" });
    await t.run((ctx) => ctx.db.patch(first._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: first._id, decision: "close" });
    // The charge is written down and about to be sent when the Owner presses stop.
    vi.advanceTimersByTime(1);
    await turn(false);
    await soon(t);
    expect(taken()).toEqual([5_000]);
    vi.advanceTimersByTime(5 * 3_600_000);
    await soon(t);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t);
    expect(taken()).toEqual([5_000]);
    await turn(true);
    expect(taken()).toEqual([5_000]);
    vi.advanceTimersByTime(2 * 3_600_000);
    await t.mutation(internal.financeAutopay.sweep, { before: Date.now() + DAY });
    await soon(t, 20);
    expect(taken()).toEqual([5_000, 19_900]);
    await agrees(t, c, 24_900);
  });
});

describe("A check that does its own arithmetic", () => {
  it("names each invoice that is wrong, even when two of them cancel out", async () => {
    const { t, c } = await enrolled();
    for (let turn = 0; turn < 2; turn += 1) {
      const next = (await visits(t, c)).find((job) => job.status === "scheduled")!;
      vi.setSystemTime(next.startsAt + 3 * 3_600_000);
      await finish(t, c, next._id);
    }
    const [a, b] = (await money(t)).invoices.filter((row) => row.status === "paid");
    await t.run(async (ctx) => {
      await ctx.db.patch(a!._id, { totals: { ...a!.totals, balanceCents: a!.totals.balanceCents + 700 } });
      await ctx.db.patch(b!._id, { totals: { ...b!.totals, balanceCents: b!.totals.balanceCents - 700 } });
    });
    await c.as.mutation(api.recurringMoney.runCheck, { companyId: c.companyId });
    await soon(t, 30);
    const { open } = await c.as.query(api.recurringMoney.checks, { companyId: c.companyId });
    expect(open.map((row) => [row.kind, row.foundCents - row.expectedCents]).sort((x, y) => Number(x[1]) - Number(y[1]))).toEqual([["totals", -700], ["totals", 700]]);
  });
});
