/**
 * @vitest-environment edge-runtime
 *
 * Where a second collection could first happen, on the $300 booking (docs/finance/payment-protection.md, "The first
 * second collection"). $75 is paid, the card is saved, and $225 is reserved at Stripe: the payment is `requires_capture`.
 * Money that is reserved is neither declined nor waiting for the customer. Read as either, the rest is asked for again by
 * link while the bank still holds it. Written before Payment Protection, and failing then.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BOOKING_ENV } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW } from "../tests/harness";
import { bookTheDeposit, finishVisit, PROTECT_ENV } from "../tests/protectionHarness";
import { internal } from "./_generated/api";
import { amountRequested } from "./lib/finance/invoiceState";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 60_000 });
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

it("never asks the customer for money the bank is already holding for this visit", async () => {
  const b = await bookTheDeposit(stripe, { autopay: true });
  await finishVisit(b);
  await b.soon();
  // The saved card is asked for the rest, and Stripe answers that the money is reserved but not taken.
  const charge = (await b.records()).payments.find((p) => p.automatic)!;
  const pi = stripe.state.intents.get(charge.stripe!.paymentIntentId!)!;
  Object.assign(pi, { status: "requires_capture" });
  await b.t.run((ctx) => ctx.db.patch(charge._id, { status: "processing", succeededAt: undefined }));
  await b.t.action(internal.financeStripe.syncPayment, { paymentId: charge._id });
  await b.soon();
  const { invoices, payments, tasks } = await b.records();
  expect(payments.find((p) => p._id === charge._id)!.status).toBe("processing");
  expect(amountRequested(invoices[0]!)).toBe(0);
  expect(tasks.filter((x) => x.key?.startsWith("autopay:"))).toEqual([]);
});
