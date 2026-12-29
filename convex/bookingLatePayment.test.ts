/**
 * @vitest-environment edge-runtime
 *
 * The customer pays, and changes the time in the moment before Stripe's answer reaches Selestial. The checkout was
 * already closed as unpaid. The visit is made, so its invoice has to be a live one: half of it is still owed.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { HALF } from "../tests/offerHarness";
import { api } from "./_generated/api";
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

it("keeps the invoice of a deposit that arrives just after the time was changed", async () => {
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
  stripe.settle([...stripe.state.intents.keys()].at(-1)!, "succeeded");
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
