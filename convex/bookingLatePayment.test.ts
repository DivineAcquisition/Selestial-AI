/**
 * @vitest-environment edge-runtime
 *
 * Money that arrives in a way nobody planned: just after the customer changed the time, or with the second card on a form
 * whose first card was declined, when Stripe's notice never comes.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start } from "../tests/harness";
import { chooseOn, DEEP, HALF, offerToo, openDay, shopWith, STANDARD, toCalendar } from "../tests/offerHarness";
import { api, internal } from "./_generated/api";
import { payToken } from "./lib/finance/payLinks";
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

// Found by bookingJourneyFuzz seed 5080: the booking was confirmed on the first payment, and the second invoice went on asking for
// the same deposit. The customer paid it again, and nobody was told.
it("keeps a deposit the bank finished on the first checkout after another was opened, and closes the second", async () => {
  const { t, c, token, stripe, soon, intent } = await atTheCard();
  const first = (await records(t, c.companyId)).payments[0]!;
  // A bank payment is under way at Stripe, and its notice hasn't come: they change the time and open the card form again.
  stripe.settle(intent, "processing");
  const { schedule } = await see(t, token);
  const other = (await t.query(api.bookingSessions.slots, { token, date: schedule!.date }))!.find((s) => s.available && s.startsAt !== schedule!.startsAt)!;
  await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: other.startsAt });
  await accept(t, token);
  await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "late-notice-key-0002" });
  await soon();
  const opened = await records(t, c.companyId);
  expect(opened.invoices.map((row) => row.status)).toEqual(["void", "open"]);
  const again = await t.run(async (ctx) => payToken((await ctx.db.get(opened.invoices[1]!._id))!));
  stripe.settle(intent, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId: first._id });
  await soon();

  expect((await see(t, token)).status).toBe("confirmed");
  const { jobs, invoices, payments } = await records(t, c.companyId);
  expect(jobs).toMatchObject([{ startsAt: other.startsAt }]);
  expect(invoices).toMatchObject([
    { status: "open", jobId: jobs[0]!._id, totals: { totalCents: 14000, paidCents: 7000, balanceCents: 7000 } },
    { status: "void", totals: { paidCents: 0 } },
  ]);
  // Nothing of the second checkout can still be paid: not its card form, not its link.
  expect(payments.map((row) => row.status)).toEqual(["succeeded", "canceled"]);
  expect([...stripe.state.intents.values()].map((row) => row.status)).toEqual(["succeeded", "canceled"]);
  await expect(t.mutation(api.pay.start, { token: again!, amountCents: 7000, clientKey: "late-notice-key-0003" })).rejects.toThrow();
  // What is left is asked for once, on the invoice that holds the money.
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

it.each([["is still open", false], ["was closed too", true]])("bills the visit on the invoice that was paid when a newer card form %s", async (_words, changedAgain) => {
  const { t, c, token, stripe, soon, intent } = await atTheCard();
  const another = async () => {
    const { schedule } = await see(t, token);
    const slot = (await t.query(api.bookingSessions.slots, { token, date: schedule!.date }))!.find((s) => s.available && s.startsAt !== schedule!.startsAt)!;
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
    await accept(t, token);
  };
  // Stripe is asked to close the first form, and the answer hasn't come when the second one is opened.
  await another();
  await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "late-notice-key-0002" });
  if (changedAgain) await another();
  stripe.settle(intent, "succeeded");
  await soon();

  expect((await see(t, token)).status).toBe("confirmed");
  const { jobs, invoices, payments } = await records(t, c.companyId);
  expect(jobs).toHaveLength(1);
  expect(payments.filter((p) => p.status === "succeeded")).toHaveLength(1);
  const live = invoices.filter((i) => i.status !== "void");
  expect(live).toMatchObject([{ jobId: jobs[0]!._id, totals: { totalCents: 14000, paidCents: 7000, balanceCents: 7000 } }]);
});
