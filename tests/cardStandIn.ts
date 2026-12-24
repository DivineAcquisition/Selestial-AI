/**
 * A test-mode Stripe stand-in where every company already has a valid saved card (tests/fakeStripe.ts
 * `cardForEveryCompany`), for suites that start Recruiter but are about something else. A new Recruiter start is never
 * attached without a passed $1.00 card check (convex/billingCardCheck.ts coveredStart), so these suites need a card the
 * check can read, as production has. Nothing reaches a real card.
 */
import { afterEach, beforeEach } from "vitest";

import { setStripeTransportForTests } from "../convex/lib/finance/stripe";
import { fakeStripe } from "./fakeStripe";

export function useCardStandIn() {
  let stripe = fakeStripe({ cardForEveryCompany: true });
  beforeEach(() => {
    stripe = fakeStripe({ cardForEveryCompany: true });
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_PUBLISHABLE_KEY;
  });
  return () => stripe;
}
