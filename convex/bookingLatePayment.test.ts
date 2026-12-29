/**
 * @vitest-environment edge-runtime
 *
 * Money that arrives in a way nobody planned: just after the customer changed the time, or with the second card on a form
 * whose first card was declined, when Stripe's notice never comes.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { HALF } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import { setStripeTransportForTests } from "./lib/finance/stripe";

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

/** A customer with the card form for their deposit open. */
async function atTheCard() {
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const t = start();
  const soon = async () => { for (let i = 0; i < 6; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  const c = await bookingCompany(t, { ...ALPHA, cleaners: 3, everyDay: true });
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, HALF);
  const token = await startBooking(t, c);
  await toAccepted(t, c, token);
  await giveDetails(t, token);
  await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "late-notice-key-0000" });
  await soon();
  return { t, c, token, stripe, soon, intent: [...stripe.state.intents.keys()].at(-1)! };
}

it("keeps the invoice of a deposit that arrives just after the time was changed", async () => {
  const { t, c, token, stripe, soon, intent } = await atTheCard();
  stripe.settle(intent, "succeeded");
  const { schedule } = await see(t, token);
  const other = (await t.query(api.bookingSessions.slots, { token, date: schedule!.date }))!.find((s) => s.available && s.startsAt !== schedule!.startsAt)!;
  await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: other.startsAt });
  await soon();

  expect((await see(t, token)).status).toBe("confirmed");
  const { jobs, invoices } = await records(t, c.companyId);
  expect(jobs).toMatchObject([{ startsAt: other.startsAt }]);
  expect(invoices).toMatchObject([{ status: "open", jobId: jobs[0]!._id, totals: { totalCents: 14000, paidCents: 7000, balanceCents: 7000 } }]);
  await c.as.mutation(api.finance.requestBalance, { companyId: c.companyId, invoiceId: invoices[0]!._id, dueDate: null });
});

it("finds out that a second card worked when the first was declined and no notice came", async () => {
  const { t, c, token, stripe, soon, intent } = await atTheCard();
  const payment = (await records(t, c.companyId)).payments[0]!;
  stripe.settle(intent, "declined");
  await t.action(internal.financeStripe.syncPayment, { paymentId: payment._id });
  expect((await records(t, c.companyId)).payments[0]!.status).toBe("failed");

  stripe.settle(intent, "succeeded");
  vi.advanceTimersByTime(25 * 60_000);
  await t.mutation(internal.financeStripe.reconcile, {});
  await soon();
  expect((await see(t, token)).payment.state).toBe("succeeded");
  const { payments, invoices } = await records(t, c.companyId);
  expect(payments).toMatchObject([{ status: "succeeded", amountCents: 7000 }]);
  expect(invoices).toMatchObject([{ totals: { paidCents: 7000 } }]);
});
