/**
 * @vitest-environment edge-runtime
 *
 * The $1.00 card check at the start of the Operate trial (convex/billingCardCheck.ts): a hold on the trial's card,
 * released at once; a declined card ends the trial. Autumn and Stripe are stand-ins (tests/fakeAutumn.ts, tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const checks = (t: T) => t.run((ctx) => ctx.db.query("billingCardChecks").collect());
const holdCalls = () => stripe.state.calls.filter((call) => call.method === "POST" && call.path === "/v1/payment_intents" && call.account === null);

/** A self-serve company with a card saved in Stripe, which then starts the 14-day Operate trial. */
async function trialWithCard(t: T, subject: string, answer?: "insufficient_funds" | "authentication_required") {
  const owner = await company(t, subject, "Trial Cleaning");
  const customerId = stripe.platformCustomer(owner.companyId);
  const pm = stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2030 });
  if (answer) stripe.state.platform.cardAnswers.set(pm, answer);
  billing.seed(owner.companyId, { plan: null, cardOnFile: true });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "operate" });
  await settle(t);
  await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
  await settle(t);
  return { ...owner, customerId, pm };
}

describe("the trial's $1.00 card check", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    process.env.OPERATE_TRIAL = "on";
    delete process.env.EARLY_OFFER;
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "OPERATE_TRIAL", "TRIAL_CARD_CHECK"]) delete process.env[name];
  });

  it("holds $1.00 on the trial's card, releases it at once, and keeps the trial", async () => {
    const t = start();
    const owner = await trialWithCard(t, "owner-ok");
    const [check] = await checks(t);
    expect(check).toMatchObject({ status: "passed", cents: 100, stripeCustomerId: owner.customerId });
    const [hold] = [...stripe.state.platform.holds.values()];
    // Authorized, never captured, then released: nothing is charged.
    expect(hold).toMatchObject({ amount: 100, payment_method: owner.pm, status: "canceled", metadata: { selestial_card_check: check._id } });
    expect(holdCalls()).toHaveLength(1);
    expect(holdCalls()[0].key).toBe(`card-check:${check._id}`);
    const usage = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
    expect(usage).toMatchObject({ plan: "operate", account: { cardCheck: { status: "passed", cents: 100 } } });
    // Later syncs don't check again.
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
    await settle(t);
    expect(holdCalls()).toHaveLength(1);
  });

  it("ends the trial when the card is declined, before any Operate work, and tells the Owner", async () => {
    const t = start();
    const owner = await trialWithCard(t, "owner-declined", "insufficient_funds");
    const [check] = await checks(t);
    expect(check).toMatchObject({ status: "trial_ended", problem: "Your card has insufficient funds." });
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.update").at(-1)!.body).toMatchObject({ plan_id: "operate", cancel_action: "cancel_immediately" });
    const usage = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
    expect(usage.plan).toBeNull();
    expect(usage.connected && usage.account?.notices.find((notice) => notice.kind === "card_check_declined")?.text).toMatch(/declined for a \$1\.00 check/);
    expect((await t.run((ctx) => ctx.db.get(owner.companyId)))!.plan).toBeFalsy();
  });

  it("keeps the trial when the bank wants the Owner to approve the hold", async () => {
    const t = start();
    const owner = await trialWithCard(t, "owner-3ds", "authentication_required");
    expect((await checks(t))[0]).toMatchObject({ status: "needs_authentication" });
    expect((await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId })).plan).toBe("operate");
  });

  it("places one hold, not two, when Stripe's answer is lost", async () => {
    const t = start();
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    await trialWithCard(t, "owner-lost");
    expect((await checks(t))[0]).toMatchObject({ status: "passed" });
    expect(stripe.state.platform.holds.size).toBe(1);
    expect(new Set(holdCalls().map((call) => call.key)).size).toBe(1);
  });

  it("does nothing when switched off", async () => {
    process.env.TRIAL_CARD_CHECK = "off";
    const t = start();
    const owner = await trialWithCard(t, "owner-off");
    expect(await checks(t)).toHaveLength(0);
    expect(stripe.state.platform.holds.size).toBe(0);
    expect((await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId })).plan).toBe("operate");
  });
});
