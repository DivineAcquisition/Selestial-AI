/**
 * @vitest-environment edge-runtime
 *
 * Changing the card on file in Selestial's own page (convex/billingCardUpdate.ts): a SetupIntent on Selestial's Stripe
 * account, filled in by Stripe's Payment Element with the publishable key, and made the default only once Stripe says
 * it succeeded. Also how the card on file is found: Autumn's own record names the Stripe customer, and a card set on
 * the subscription only still counts. Autumn and Stripe are stand-ins (tests/fakeAutumn.ts, tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, loseJob, NOW, refusal, start, sweepAfter, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const account = (t: T) => t.run(async (ctx) => (await ctx.db.query("billingAccounts").first())!);

describe("changing the card on file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY"]) delete process.env[name];
  });

  it("a card whose saving died is the default within half an hour, and a form that never opened says so", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    const status = async (setupId: Id<"billingCardSetups">) => (await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!;

    // The form's own job died: nothing was asked of Stripe and nothing changed.
    const never = await as.mutation(api.billingCardUpdate.start, { companyId });
    await loseJob(t, "billingCardUpdate:create");
    await sweepAfter(t, 15 * 60_000);
    expect(await status(never)).toMatchObject({ status: "failed", problem: expect.stringMatching(/Nothing was changed/) });
    expect(stripe.state.platform.setupIntents.size).toBe(0);

    const setupId = await as.mutation(api.billingCardUpdate.start, { companyId });
    await settle(t);
    const [seti] = [...stripe.state.platform.setupIntents.values()];
    const pm = stripe.completeSetup(seti.id, { brand: "visa", last4: "1881", expMonth: 1, expYear: 2030 });
    await as.mutation(api.billingCardUpdate.confirmed, { companyId, setupId });
    await loseJob(t, "billingCardUpdate:finish");
    expect(await status(setupId)).toMatchObject({ status: "saving" });
    await sweepAfter(t, 15 * 60_000);
    expect(await status(setupId)).toMatchObject({ status: "saved" });
    expect(stripe.state.platform.customers.get(customerId)!.defaultPaymentMethod).toBe(pm);
  });

  it("opens Stripe's card form, and makes the new card the default only after Stripe confirms it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2028 });
    const sub = stripe.planSubscription(companyId, { cents: 29_900, periodEnd: NOW + 10 * 86_400_000 });
    // One Stripe customer for the company: the subscription moves onto the one with the card.
    stripe.state.platform.customers.delete(sub.customer);
    sub.customer = customerId;
    sub.defaultPaymentMethod = [...stripe.state.platform.cards.keys()][0];
    await sync(t, companyId);

    const setupId = await as.mutation(api.billingCardUpdate.start, { companyId });
    await settle(t);
    const form = (await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!;
    expect(form).toMatchObject({ status: "ready", publishableKey: "pk_test_only_key" });
    expect(form.clientSecret).toMatch(/_secret_/);
    const [seti] = [...stripe.state.platform.setupIntents.values()];
    expect(seti).toMatchObject({ customer: customerId, metadata: { selestial_card_setup: setupId } });

    // The browser: Stripe's form takes the card.
    const pm = stripe.completeSetup(seti.id, { brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2030 });
    await as.mutation(api.billingCardUpdate.confirmed, { companyId, setupId });
    await settle(t);

    expect(stripe.state.platform.customers.get(customerId)!.defaultPaymentMethod).toBe(pm);
    // The subscription named its own card, so it moves to the new one too.
    expect(sub.defaultPaymentMethod).toBe(pm);
    expect((await account(t)).card).toMatchObject({ brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2030 });
    const done = (await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!;
    expect(done).toMatchObject({ status: "saved", clientSecret: null });
    // The secret is not kept once the form is closed.
    expect((await t.run((ctx) => ctx.db.get(setupId)))!.clientSecret).toBeUndefined();
  });

  it("changes nothing when the browser says the card was saved but Stripe doesn't", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    const old = stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2028 });
    const setupId = await as.mutation(api.billingCardUpdate.start, { companyId });
    await settle(t);
    await as.mutation(api.billingCardUpdate.confirmed, { companyId, setupId });
    await settle(t);
    expect(stripe.state.platform.customers.get(customerId)!.defaultPaymentMethod).toBe(old);
    expect((await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!.status).toBe("failed");
  });

  it("falls back to the hosted page when there is no Stripe customer yet", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const setupId = await as.mutation(api.billingCardUpdate.start, { companyId });
    await settle(t);
    expect((await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!.status).toBe("fallback");
    expect(stripe.state.platform.setupIntents.size).toBe(0);
  });

  it("falls back when no publishable key is set", async () => {
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    stripe.platformCustomer(companyId);
    const setupId = await as.mutation(api.billingCardUpdate.start, { companyId });
    expect((await as.query(api.billingCardUpdate.setup, { companyId, setupId }))!.status).toBe("fallback");
  });

  it("is the Owner's alone", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    expect(await refusal(manager.mutation(api.billingCardUpdate.start, { companyId }))).toBeTruthy();
  });
});

describe("finding the card on file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("uses the Stripe customer Autumn's record names, even when its metadata doesn't name the company", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    stripe.state.platform.customers.get(customerId)!.metadata = {};
    stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2028 });
    billing.customerFor(`company_${companyId}`).stripeId = customerId;
    await sync(t, companyId);
    expect((await account(t)).card).toMatchObject({ last4: "4242" });
    expect((await account(t)).stripeCustomerId).toBe(customerId);
  });

  it("counts a Stripe Link wallet or bank account saved at checkout", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    stripe.addPaymentMethod(customerId, "link", { email: "pat@alpha.example" });
    await sync(t, companyId);
    expect((await account(t)).card).toMatchObject({ brand: "link", last4: "" });
    const data = await as.query(api.billing.planAndUsage, { companyId });
    expect(data.connected && data.account!.card.status).toBe("valid");
    expect(JSON.stringify(await account(t))).not.toMatch(/pat@alpha/);

    stripe.addPaymentMethod(customerId, "us_bank_account", { last4: "6789", bank_name: "Big Bank" }, true);
    await sync(t, companyId);
    expect((await account(t)).card).toMatchObject({ brand: "bank", last4: "6789" });
  });

  it("prefers the Stripe customer Autumn names over one stored earlier", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const stale = stripe.platformCustomer(companyId);
    await sync(t, companyId);
    expect((await account(t)).stripeCustomerId).toBe(stale);
    const current = stripe.platformCustomer(companyId);
    stripe.addCard(current, { last4: "4444", expMonth: 5, expYear: 2030 });
    billing.customerFor(`company_${companyId}`).stripeId = current;
    await sync(t, companyId);
    expect((await account(t)).card).toMatchObject({ last4: "4444" });
    expect((await account(t)).stripeCustomerId).toBe(current);
  });

  it("reads a card set on the subscription only", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const sub = stripe.planSubscription(companyId, { cents: 29_900, periodEnd: NOW + 10 * 86_400_000 });
    const pm = stripe.addCard(sub.customer, { last4: "1881", expMonth: 3, expYear: 2031 }, false);
    // Not on the customer's card list (a different type there), only on the subscription.
    stripe.state.platform.cards.get(pm)!.customer = "cus_elsewhere";
    sub.defaultPaymentMethod = pm;
    await sync(t, companyId);
    expect((await account(t)).card).toMatchObject({ last4: "1881", expMonth: 3, expYear: 2031 });
  });
});
