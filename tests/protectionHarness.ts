/**
 * The $300 cleaning Payment Protection is judged by (docs/finance/payment-protection.md): a residential visit priced at
 * exactly $300, a 25% deposit ($75) and $225 left. One made-up company, its own Stripe account at the stand-in, one
 * customer. No request leaves the machine.
 */
import { expect, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { PaymentPolicy } from "../convex/lib/booking/schema";
import { accept, choosePolicy, connectStripe, giveDetails, records, saveRules, see } from "./bookingHarness";
import type { fakeStripe } from "./fakeStripe";
import type { T } from "./harness";
import { chooseOn, flatSpec, openDay, shopWith, toCalendar } from "./offerHarness";

export const PROTECT_ENV: Record<string, string> = { ACTION_LINK_SECRET: "a".repeat(40), PAYMENT_HOLDS: "test" };
export const QUARTER: PaymentPolicy = { id: "quarter", label: "Deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Collected after the visit." };

let keys = 0;
export type Shop = Awaited<ReturnType<typeof shopWith>>["c"];
export type Booked = Awaited<ReturnType<typeof bookTheDeposit>>;

export const settleAll = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Lets what was scheduled for right now run, without moving the clock to anything later. */
export async function soon(t: T) {
  for (let i = 0; i < 10; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
}

/** A company selling one $300 visit, paid through its own Stripe account. */
export async function shop300(stripe: ReturnType<typeof fakeStripe>, policy: PaymentPolicy, capabilities: Record<string, boolean>) {
  const { t, c } = await shopWith(flatSpec({ pricing: { ...flatSpec().pricing, amountCents: 30000 } as never }));
  await connectStripe(c, stripe, () => settleAll(t));
  await choosePolicy(c, policy);
  await saveRules(c, { capabilities });
  return { t, c };
}

/** To the review, details given, nothing paid. */
export async function toCheckout(t: T, c: Shop, day = 1) {
  const token = await toCalendar(t, c);
  await chooseOn(t, token, await openDay(t, token, day));
  await accept(t, token);
  await giveDetails(t, token);
  return token;
}

export async function startDeposit(t: T, token: string) {
  const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in started)) throw new Error(started.refused);
  await soon(t);
  return started.paymentId;
}

export async function payDeposit(stripe: ReturnType<typeof fakeStripe>, t: T, paymentId: Id<"payments">) {
  const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
}

/** The $300 booking with its $75 paid and the visit made. `autopay`: the older box, to charge the rest after the visit. */
export async function bookTheDeposit(stripe: ReturnType<typeof fakeStripe>, options: { autopay?: boolean; policy?: Partial<PaymentPolicy>; capabilities?: Record<string, boolean>; day?: number; tick?: boolean } = {}) {
  const { t, c } = await shop300(stripe, { ...QUARTER, ...(options.autopay ? { offerAutopay: true } : {}), ...options.policy }, options.capabilities ?? { auto_balance: true });
  const token = await toCheckout(t, c, options.day);
  const offer = (await see(t, token)).autopay;
  if (options.tick !== false && offer) await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: offer.hash });
  const paymentId = await startDeposit(t, token);
  await payDeposit(stripe, t, paymentId);
  const got = await records(t, c.companyId);
  expect(got.invoices[0]!.totals).toMatchObject({ totalCents: 30000, paidCents: 7500, balanceCents: 22500 });
  return { t, c, token, paymentId, invoiceId: got.invoices[0]!._id, jobId: got.jobs[0]!._id, startsAt: got.jobs[0]!.startsAt, endsAt: got.jobs[0]!.endsAt, soon: () => soon(t), records: () => records(t, c.companyId) };
}

export const HOLD = { leadHours: 48 as const, declined: "pay_link" as const };
export const HOUR = 3_600_000;
/** Nothing paid today: the card is saved on its own form. */
export const ON_FILE: PaymentPolicy = { id: "on-file", label: "Card on file", kind: "none", balanceTerms: "Collected after the visit." };

/** The $300 booking with Payment Protection agreed to: $75 paid, $225 to be held 48 hours before arrival. `day`: which open day. */
export async function bookProtected(stripe: ReturnType<typeof fakeStripe>, options: { policy?: Partial<PaymentPolicy>; hold?: Partial<NonNullable<PaymentPolicy["hold"]>>; day?: number; capabilities?: Record<string, boolean> } = {}) {
  const { t, c } = await shop300(stripe, { ...QUARTER, hold: { ...HOLD, ...options.hold }, ...options.policy }, options.capabilities ?? { holds: true });
  const token = await toCheckout(t, c, options.day ?? 8);
  await agreeHold(t, token);
  const paymentId = await startDeposit(t, token);
  await payDeposit(stripe, t, paymentId);
  return booked(t, c, token);
}

export async function agreeHold(t: T, token: string) {
  const offer = (await see(t, token)).hold;
  if (!offer) throw new Error("no hold is offered");
  await t.mutation(api.bookingSessions.agreeHold, { token, allow: true, hash: offer.hash });
}

/** A card saved with nothing paid today, and the booking it makes. */
export async function bookOnFile(stripe: ReturnType<typeof fakeStripe>, options: { day?: number; hold?: Partial<NonNullable<PaymentPolicy["hold"]>> } = {}) {
  const { t, c } = await shop300(stripe, { ...ON_FILE, hold: { ...HOLD, ...options.hold } }, { holds: true });
  const token = await toCheckout(t, c, options.day ?? 8);
  await agreeHold(t, token);
  await saveCardForBooking(stripe, t, token);
  return booked(t, c, token);
}

export async function saveCardForBooking(stripe: ReturnType<typeof fakeStripe>, t: T, token: string) {
  const opened = await t.mutation(api.bookingSessions.startCardForm, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("formId" in opened) || !opened.formId) throw new Error("refused" in opened ? opened.refused : "no form");
  await soon(t);
  const form = (await t.run((ctx) => ctx.db.get(opened.formId!)))!;
  stripe.saveCard(form.intentId!);
  await t.mutation(api.bookingSessions.cardReturned, { token, formId: opened.formId });
  await soon(t);
  return opened.formId;
}

export async function booked(t: T, c: Shop, token: string) {
  const got = await records(t, c.companyId);
  const session = got.sessions.at(-1)!;
  const invoice = got.invoices.find((row) => row._id === session.invoiceId)!;
  const job = got.jobs.find((row) => row._id === session.jobId)!;
  if (!job) throw new Error(`not booked: ${session.blockers.join(" ")}`);
  const b = {
    t, c, token, sessionId: session._id, invoiceId: invoice?._id, jobId: job._id, startsAt: job.startsAt, endsAt: job.endsAt,
    soon: () => soon(t),
    records: () => records(t, c.companyId),
    hold: () => t.run(async (ctx) => (await ctx.db.query("paymentHolds").collect()).find((row) => row.jobId === job._id) ?? null),
    invoice: () => t.run(async (ctx) => (await ctx.db.get(invoice._id))!),
    operations: () => t.run((ctx) => ctx.db.query("holdOperations").collect()),
    /** Moves the clock to a moment, running every alarm on the way the way the deployment would, and the ten-minute sweep there. */
    async to(at: number) {
      const wait = at - Date.now();
      if (wait > 0) vi.advanceTimersByTime(wait);
      await soon(t);
      await t.mutation(internal.paymentHolds.sweep, {});
      await soon(t);
    },
  };
  return b;
}
export type Protected = Awaited<ReturnType<typeof booked>>;

/** Paid, held and owed as the ledger and the provider each say, in cents. Read apart, so one can't cover for the other. */
export async function moneyOf(b: Protected, stripe: ReturnType<typeof fakeStripe>) {
  const { totals } = await b.invoice();
  const books = stripe.holdBooks();
  const deposits = [...stripe.state.intents.values()].filter((pi) => !pi.manual && pi.status === "succeeded").reduce((sum, pi) => sum + pi.amount, 0);
  return { paid: totals.paidCents, owed: totals.balanceCents, atStripe: { taken: deposits + books.taken.reduce((a, x) => a + x, 0), reserved: books.reserved.reduce((a, x) => a + x, 0) } };
}

/** The crew reported the visit done; the Owner reviews and closes it. */
export async function finishVisit(b: Pick<Booked, "t" | "c" | "jobId">, review = true) {
  await b.t.run((ctx) => ctx.db.patch(b.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  if (review) await b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: b.jobId, decision: "close" });
  else await b.c.as.mutation(api.jobs.closeWithoutReview, { companyId: b.c.companyId, jobId: b.jobId, reason: "The crew's phone was off all day." });
}
