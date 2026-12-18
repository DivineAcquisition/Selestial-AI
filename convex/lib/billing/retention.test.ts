/**
 * The retention offers' arithmetic and rules (convex/lib/billing/retention.ts), without any database or
 * provider: the exact cents for $249, $349 and $699, an early-user year ending inside an offer, and every
 * reason an offer is not made.
 */
import { describe, expect, it } from "vitest";

import { accountProblem, offerVerdict, percentOf, renewalAt, retentionInvoiceOf, schedule, type EligibilityInput, type SubscriptionFacts } from "./retention";

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 2, 1, 12, 0);
const PERIOD_END = Date.UTC(2027, 2, 15, 12, 0);

function facts(fields: Partial<Extract<SubscriptionFacts, { ok: true }>> = {}): SubscriptionFacts {
  return { ok: true, fetchedAt: NOW, livemode: false, stripeCustomerId: "cus_1", subscriptionId: "sub_1", status: "active", currency: "usd", interval: "month", intervalCount: 1, baseItemId: "si_1", basePriceId: "price_1", baseProductId: "prod_1", baseCents: 349_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, discountIds: [], couponIds: [], scheduleId: null, cancelAtPeriodEnd: false, trialEnd: null, ...fields };
}

function input(fields: Partial<EligibilityInput> = {}, account: Partial<NonNullable<EligibilityInput["account"]>> = {}, sub: Partial<Extract<SubscriptionFacts, { ok: true }>> = {}): EligibilityInput {
  return {
    now: NOW,
    billingConnected: true,
    account: { plan: "operate", autumnPlanId: "operate", pastDue: false, periodEnd: PERIOD_END, endsAt: null, scheduledAutumnPlanId: null, ...account },
    locked: false,
    earlyEndsAt: null,
    facts: facts(sub),
    lastAcceptedAt: null,
    inFlight: false,
    acrossPriceChange: false,
    ...fields,
  };
}

describe("retention offer amounts", () => {
  it("takes 10% off one payment: $249 → $224.10, $349 → $314.10", () => {
    const early = schedule("save10_once", { planCents: 249_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: PERIOD_END + 200 * DAY, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(early.renewals).toEqual([{ at: PERIOD_END, baseCents: 249_00, discountCents: 24_90, totalCents: 224_10 }]);
    expect(early).toMatchObject({ savingsCents: 24_90, totalCents: 224_10, resumesCents: 249_00 });
    const standard = schedule("save10_once", { planCents: 349_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: null, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(standard.renewals[0]).toEqual({ at: PERIOD_END, baseCents: 349_00, discountCents: 34_90, totalCents: 314_10 });
    expect(standard.resumesAt).toBe(Date.UTC(2027, 3, 15, 12, 0));
  });

  it("takes 15% off three payments: $249 → $211.65 each ($634.95, saving $112.05), $349 → $296.65 each ($889.95, saving $157.05)", () => {
    const early = schedule("save15_three", { planCents: 249_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: PERIOD_END + 200 * DAY, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(early.renewals.map((row) => row.totalCents)).toEqual([211_65, 211_65, 211_65]);
    expect(early).toMatchObject({ totalCents: 634_95, savingsCents: 112_05, resumesCents: 249_00 });
    const standard = schedule("save15_three", { planCents: 349_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: null, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(standard.renewals.map((row) => row.totalCents)).toEqual([296_65, 296_65, 296_65]);
    expect(standard).toMatchObject({ totalCents: 889_95, savingsCents: 157_05, resumesCents: 349_00 });
    expect(standard.renewals.map((row) => new Date(row.at).toISOString().slice(0, 10))).toEqual(["2027-03-15", "2027-04-15", "2027-05-15"]);
    expect(new Date(standard.resumesAt).toISOString().slice(0, 10)).toBe("2027-06-15");
  });

  it("works for the legacy $699 plan too", () => {
    const expand = schedule("save15_three", { planCents: 699_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: null, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(expand).toMatchObject({ totalCents: 1782_45, savingsCents: 314_55 });
    expect(schedule("save10_once", { planCents: 699_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: null, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW }).renewals[0].totalCents).toBe(629_10);
  });

  it("prices each renewal from its own base: when the early-user year ends inside the offer, later renewals are 15% off $349", () => {
    // The year ends on the second renewal: the first is $249, the next two are $349.
    const endsAt = renewalAt(PERIOD_END, 1, PERIOD_END);
    const preview = schedule("save15_three", { planCents: 249_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: endsAt, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW });
    expect(preview.renewals.map((row) => [row.baseCents, row.discountCents, row.totalCents])).toEqual([
      [249_00, 37_35, 211_65],
      [349_00, 52_35, 296_65],
      [349_00, 52_35, 296_65],
    ]);
    expect(preview).toMatchObject({ totalCents: 804_95, savingsCents: 142_05, resumesCents: 349_00 });
  });

  it("rounds a percentage to the nearest cent, half up, in whole cents only", () => {
    expect(percentOf(249_00, 15)).toBe(37_35);
    expect(percentOf(1_05, 10)).toBe(11);
    expect(percentOf(1_15, 10)).toBe(12);
    expect(() => percentOf(19.9, 10)).toThrow();
  });

  it("keeps renewals on the billing day, at the last day of a shorter month (Stripe's rule)", () => {
    const jan31 = Date.UTC(2027, 0, 31, 9, 0);
    expect([1, 2, 3].map((k) => new Date(renewalAt(jan31, k, jan31)).toISOString().slice(0, 10))).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("gives the same terms a different fingerprint when anything about them changes", () => {
    const base = { planCents: 349_00, periodEnd: PERIOD_END, anchorAt: PERIOD_END, earlyEndsAt: null, currency: "usd", subscriptionId: "sub_1", fetchedAt: NOW };
    const a = schedule("save15_three", base).version;
    expect(schedule("save15_three", { ...base, fetchedAt: NOW + 1000 }).version).toBe(a);
    expect(schedule("save15_three", { ...base, periodEnd: PERIOD_END + DAY, anchorAt: PERIOD_END + DAY }).version).not.toBe(a);
    expect(schedule("save15_three", { ...base, planCents: 249_00 }).version).not.toBe(a);
    expect(schedule("save10_once", base).version).not.toBe(a);
  });
});

describe("who gets an offer", () => {
  it("offers both to an active monthly Operate subscription with nothing else on it", () => {
    expect(accountProblem(input())).toBeNull();
    expect(offerVerdict("save10_once", input())).toMatchObject({ eligible: true, preview: { totalCents: 314_10 } });
    expect(offerVerdict("save15_three", input())).toMatchObject({ eligible: true, preview: { totalCents: 889_95 } });
  });

  it("explains every account it can't make an offer to", () => {
    const cases: [EligibilityInput, string][] = [
      [input({ billingConnected: false }), "billing_off"],
      [input({ account: null }), "no_plan"],
      [input({}, { endsAt: PERIOD_END }), "ending"],
      [input({}, { pastDue: true }), "past_due"],
      [input({ locked: true }), "locked"],
      [input({}, { autumnPlanId: "custom_enterprise" }), "unsupported_plan"],
      [input({}, { scheduledAutumnPlanId: "operate" }), "scheduled_change"],
      [input({ lastAcceptedAt: NOW - 100 * DAY }), "used_recently"],
      [input({ inFlight: true }), "in_progress"],
      [input({ facts: null }), "checking"],
      [input({ facts: { ok: false, fetchedAt: NOW, reason: "stripe_unavailable" } }), "stripe_unavailable"],
      [input({}, {}, { status: "trialing" }), "trial"],
      [input({}, {}, { status: "past_due" }), "not_active"],
      [input({}, {}, { interval: "year" }), "not_monthly"],
      [input({}, {}, { currency: "eur" }), "currency"],
      [input({}, {}, { baseCents: 250_00 }), "price_mismatch"],
      [input({}, {}, { cancelAtPeriodEnd: true }), "ending"],
      [input({}, {}, { discountIds: ["di_promo"] }), "existing_discount"],
      [input({}, { periodEnd: PERIOD_END + 3 * DAY }), "period_mismatch"],
    ];
    for (const [given, reason] of cases) expect([reason, accountProblem(given)]).toEqual([reason, reason]);
  });

  it("allows a new offer once 12 months have passed since the last one", () => {
    expect(accountProblem(input({ lastAcceptedAt: NOW - 366 * DAY }))).toBeNull();
  });

  it("never combines with an existing promotion: a subscription with any discount gets no offer", () => {
    expect(offerVerdict("save15_three", input({}, {}, { discountIds: ["di_1"], couponIds: ["early_promo"] }))).toEqual({ eligible: false, reason: "existing_discount" });
  });

  it("prices the early-user plan from $249 and needs the end of its year", () => {
    const early = input({ earlyEndsAt: PERIOD_END + 200 * DAY }, { autumnPlanId: "operate_early" }, { baseCents: 249_00 });
    expect(offerVerdict("save15_three", early)).toMatchObject({ eligible: true, preview: { totalCents: 634_95 } });
    expect(offerVerdict("save15_three", { ...early, earlyEndsAt: null })).toEqual({ eligible: false, reason: "unsupported_plan" });
  });

  it("holds back an offer that would run past the end of the early-user year until that is verified, and allows it when switched on", () => {
    const crossing = input({ earlyEndsAt: renewalAt(PERIOD_END, 1, PERIOD_END) }, { autumnPlanId: "operate_early" }, { baseCents: 249_00 });
    expect(offerVerdict("save15_three", crossing)).toEqual({ eligible: false, reason: "crosses_price_change" });
    // The 10% offer is on the one renewal before the year ends, so it is still made.
    expect(offerVerdict("save10_once", crossing)).toMatchObject({ eligible: true, preview: { totalCents: 224_10 } });
    expect(offerVerdict("save15_three", { ...crossing, acrossPriceChange: true })).toMatchObject({ eligible: true, preview: { totalCents: 804_95 } });
    // In the 12th period, with the move to $349 already scheduled, the next renewal is at $349.
    const twelfth = input({ earlyEndsAt: PERIOD_END }, { autumnPlanId: "operate_early", scheduledAutumnPlanId: "operate" }, { baseCents: 249_00, scheduleId: "sub_sched_1" });
    expect(offerVerdict("save10_once", twelfth)).toEqual({ eligible: false, reason: "crosses_price_change" });
  });

  it("makes no offer while Stripe has its own scheduled change on the subscription", () => {
    expect(offerVerdict("save10_once", input({}, {}, { scheduleId: "sub_sched_1" }))).toEqual({ eligible: false, reason: "provider_schedule" });
  });
});

describe("Stripe's invoice events for the report", () => {
  it("reads a paid plan invoice's discount and amount paid, and a refund", () => {
    const paid = retentionInvoiceOf(JSON.stringify({ id: "evt_1", type: "invoice.paid", created: 1_800_000_000, data: { object: { id: "in_1", subscription: "sub_1", subtotal: 34900, amount_paid: 26910, total_discount_amounts: [{ amount: 2990, discount: "di_1" }] } } }));
    expect(paid).toMatchObject({ invoiceId: "in_1", subscriptionId: "sub_1", status: "paid", subtotalCents: 34900, discountCents: 2990, paidCents: 26910 });
    const basil = retentionInvoiceOf(JSON.stringify({ id: "evt_2", type: "invoice.payment_failed", data: { object: { id: "in_2", parent: { subscription_details: { subscription: "sub_1" } }, subtotal: 34900, amount_paid: 0 } } }));
    expect(basil).toMatchObject({ subscriptionId: "sub_1", status: "payment_failed", paidCents: 0 });
    expect(retentionInvoiceOf(JSON.stringify({ id: "evt_3", type: "charge.refunded", data: { object: { invoice: "in_1", amount_refunded: 26910 } } }))).toMatchObject({ invoiceId: "in_1", refundedCents: 26910 });
    expect(retentionInvoiceOf(JSON.stringify({ id: "evt_4", type: "customer.updated", data: { object: {} } }))).toBeNull();
    expect(retentionInvoiceOf("not json")).toBeNull();
  });
});
