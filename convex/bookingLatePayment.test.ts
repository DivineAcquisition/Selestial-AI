/**
 * @vitest-environment edge-runtime
 *
 * The customer pays, and changes the time in the moment before Stripe's answer reaches Selestial. The checkout was
 * already closed as unpaid. The visit is made, so its invoice has to be a live one: half of it is still owed.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { chooseOn, DEEP, HALF, offerToo, openDay, shopWith, STANDARD, toCalendar } from "../tests/offerHarness";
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

// The same $40 is due for both services, so only the price says that it was paid for something else.
it("gives a deposit to a person when the service changed to one with another price, and never bills the old one", async () => {
  const stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await shopWith(DEEP(), { cleaners: 3 });
  const soon = async () => { for (let i = 0; i < 8; i += 1) { vi.advanceTimersByTime(5); await t.finishInProgressScheduledFunctions(); } };
  await connectStripe(c, stripe, soon);
  await choosePolicy(c, { id: "forty", label: "Deposit", kind: "deposit_fixed", cents: 4000, balanceTerms: "Invoiced after the visit" });
  const standard = await offerToo(c, STANDARD());
  const token = await toCalendar(t, c);
  await chooseOn(t, token, await openDay(t, token, 1));
  await accept(t, token);
  await giveDetails(t, token);
  await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "late-notice-key-0001" });
  await soon();
  stripe.settle([...stripe.state.intents.keys()].at(-1)!, "succeeded");
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: standard, addOns: [], answers: {} });
  await accept(t, token);
  await soon();

  expect(await see(t, token)).toMatchObject({ status: "needs_attention", quote: { grandTotalCents: 16000 } });
  const { jobs, invoices, payments, tasks } = await records(t, c.companyId);
  expect(jobs).toEqual([]);
  expect(invoices).toMatchObject([{ status: "void", totals: { totalCents: 24000, paidCents: 4000 } }]);
  expect(payments).toMatchObject([{ status: "succeeded", amountCents: 4000 }]);
  expect(tasks.map((task) => task.title)).toContain("Paid booking needs a person: Dana Whitfield");
});
