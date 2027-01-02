/**
 * A company whose clients sign up online for $185 every two weeks, the first visit a $249 deep clean with $50 down, with Stripe
 * as a stand-in that keeps its own list of what it took (docs/recurring/07-testing.md). Everything is made the way a client
 * and the office make it.
 */
import { expect, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setStripeTransportForTests } from "../convex/lib/finance/stripe";
import { accept, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, records, see } from "./bookingHarness";
import { fakeStripe } from "./fakeStripe";
import { NOW, type T } from "./harness";
import { alsoOffer, chooseOn, DEEP, flatSpec, HALF, openDay, planShop, toCalendar } from "./offerHarness";

export const DAY = 86_400_000;
export let stripe = fakeStripe();
let keys = 0;
/** At a fixed moment, with Recurring on. Returns what puts it back. */
export function moneyEnv() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
  vi.stubEnv("RECURRING_WORKSPACE", "on");
  return () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    setStripeTransportForTests(null);
  };
}
export type Shop = Awaited<ReturnType<typeof planShop>>["c"];
export const soon = async (t: T, turns = 10) => {
  for (let i = 0; i < turns; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
export const pay = async (t: T, token: string, key = `client-key-${(keys += 1)}-0000`) => {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: key });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId as Id<"payments">;
};
export const settled = async (t: T, paymentId: Id<"payments">) => {
  stripe.settle((await t.run((ctx) => ctx.db.get(paymentId)))!.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
};
/** What the bank really took, by its own list. */
export const taken = () => [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").map((pi) => pi.amount);

/** $185 every 14 days, the first visit a $249 deep clean with $50 down. */
export async function enrolled() {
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
export const visits = async (t: T, c: Shop) => (await records(t, c.companyId)).jobs.filter((job) => job.planId).sort((a, b) => a.startsAt - b.startsAt);
export async function finish(t: T, c: Shop, jobId: Id<"jobs">) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  await soon(t);
}
export const money = (t: T) => t.run(async (ctx) => ({ invoices: await ctx.db.query("invoices").collect(), payments: await ctx.db.query("payments").collect() }));
/** Each invoice added up here from its own payments, then the company's, and nothing unexplained on any one of them. */
export async function agrees(t: T, c: Shop, bank: number) {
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
