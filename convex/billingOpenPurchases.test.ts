/**
 * @vitest-environment edge-runtime
 *
 * Purchases stuck at "Checking payment", and "Manage billing in Stripe". Autumn and Stripe are stand-ins
 * (tests/fakeAutumn.ts, tests/fakeStripe.ts) that answer the way the real APIs do: Autumn's customer record carries
 * invoices only when they are asked for, and only its invoice list carries each purchase's order id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { portalConfiguration, stripePortalUrl } from "./lib/billing/portal";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const DAY = 86_400_000;

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await sync(t, owner.companyId);
  process.env.BILLING_TOP_UP_PACKS = "on";
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

const view = async (s: S, intentId: Id<"billingIntents">) => (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;

async function buyPack(s: S) {
  const intentId = await s.as.mutation(api.billing.startTopUp, { companyId: s.companyId, origin: "usage", credits: 185 });
  await settle(s.t);
  const shown = await view(s, intentId);
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: shown.checkout.methodKey });
  return intentId;
}

describe("open purchases", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reads invoices from Autumn's invoice list, so a paid pack is matched by its order id and leaves the list", async () => {
    const s = await setup();
    const intentId = await buyPack(s);
    await settle(s.t);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", invoice: { status: "paid" } });
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
    // The record is asked for its invoices, and the list (which carries the order id) is read too.
    const record = billing.state.calls.find((call) => call.path === "/v1/customers.get_or_create")!;
    expect(record.body.expand).toEqual(["invoices"]);
    expect(billing.state.calls.some((call) => call.path === "/v1/invoices.list")).toBe(true);
    // The funnel says how it was matched: by the order id, never by a guess.
    const verified = await s.t.run((ctx) => ctx.db.query("events").filter((q) => q.eq(q.field("type"), "billing.checkout_payment_verified")).first());
    expect(verified?.data).toMatchObject({ match: "order" });
  });

  it("still matches from the record's own invoices when the invoice list can't be read", async () => {
    const s = await setup();
    billing.state.invoiceListMissing = true;
    const intentId = await buyPack(s);
    await settle(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("checks again on its own after the purchase, so an invoice that lands late closes it without the Owner doing anything", async () => {
    const s = await setup();
    billing.state.deferCredits = true;
    const intentId = await buyPack(s);
    // The purchase is sent; the first follow-up waits a minute, and Autumn's invoice isn't there yet.
    vi.advanceTimersByTime(1);
    await s.t.finishInProgressScheduledFunctions();
    expect((await view(s, intentId)).checkout.state).toBe("checking");
    billing.land();
    await settle(s.t);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", credits: { available: 1185 } });
    // Each check only read: the purchase went to billing once.
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach")).toHaveLength(1);
  });

  it("stops checking after the last wait and leaves an unconfirmed purchase listed, never calling it paid", async () => {
    const s = await setup();
    billing.state.deferCredits = true;
    const intentId = await buyPack(s);
    await settle(s.t);
    const reads = billing.state.calls.filter((call) => call.path === "/v1/customers.get_or_create").length;
    await settle(s.t);
    expect(billing.state.calls.filter((call) => call.path === "/v1/customers.get_or_create")).toHaveLength(reads);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "checking", paidAt: null });
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toMatchObject([{ id: intentId, state: "checking" }]);
  });

  it("closes a purchase whose invoice shows up days later, while it is still listed as open", async () => {
    const s = await setup();
    billing.state.deferCredits = true;
    const intentId = await buyPack(s);
    await settle(s.t);
    vi.setSystemTime(NOW + 3 * DAY);
    billing.land();
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
  });

  it("closes messaging funds the same way", async () => {
    const s = await setup();
    billing.state.deferCredits = true;
    const intentId = await s.as.mutation(api.messagingFunds.startTopUp, { companyId: s.companyId, cents: 1000 });
    await settle(s.t);
    const shown = await view(s, intentId);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: shown.checkout.methodKey });
    await settle(s.t);
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toMatchObject([{ id: intentId, kind: "messaging_top_up", state: "checking" }]);
    billing.land();
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
  });
});

describe("Manage billing in Stripe", () => {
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
    delete process.env.STRIPE_PORTAL_CONFIGURATION;
  });

  async function openPortal(t: T, owner: Awaited<ReturnType<typeof company>>) {
    const intentId = (await owner.as.mutation(api.billing.openBillingPortal, { companyId: owner.companyId, purpose: "portal" })) as Id<"billingIntents">;
    await settle(t);
    return (await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId }))!;
  }

  it("opens Stripe's own billing portal for the company's Stripe customer on Selestial's account", async () => {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(owner.companyId);
    await sync(t, owner.companyId);
    process.env.STRIPE_PORTAL_CONFIGURATION = "bpc_selestial";
    const intent = await openPortal(t, owner);
    expect(intent.url).toMatch(/^https:\/\/billing\.stripe\.com\/p\/session\//);
    expect(stripe.state.platform.portalSessions).toEqual([expect.objectContaining({ customer: customerId, configuration: "bpc_selestial", returnUrl: expect.stringMatching(/^https:\/\//) })]);
    // Not Autumn's link, and never a Connect or Express page.
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.open_customer_portal")).toBe(false);
    expect(intent.url).not.toMatch(/connect\.stripe\.com|express/);
  });

  it("falls back to Autumn's portal when Stripe refuses, and when the company's Stripe customer isn't known yet", async () => {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    stripe.platformCustomer(owner.companyId);
    await sync(t, owner.companyId);
    stripe.state.portalUnconfigured = true;
    expect((await openPortal(t, owner)).url).toBe("https://billing.stripe.test/portal");

    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await openPortal(t, other)).url).toBe("https://billing.stripe.test/portal");
    expect(stripe.state.platform.portalSessions).toHaveLength(0);
  });

  it("opens Autumn's portal when Stripe's keys are for the other mode", async () => {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    stripe.platformCustomer(owner.companyId);
    await sync(t, owner.companyId);
    process.env.STRIPE_SECRET_KEY = "sk_live_only_key";
    expect((await openPortal(t, owner)).url).toBe("https://billing.stripe.test/portal");
    expect(stripe.state.platform.portalSessions).toHaveLength(0);
  });

  it("accepts only a configuration id, and follows only Stripe's own portal over https", () => {
    expect(portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: " bpc_123 " })).toBe("bpc_123");
    expect(portalConfiguration({ STRIPE_PORTAL_CONFIGURATION: "https://example.com" })).toBeNull();
    expect(portalConfiguration({})).toBeNull();
    expect(stripePortalUrl("https://billing.stripe.com/p/session/x")).toBe(true);
    expect(stripePortalUrl("http://billing.stripe.com/p/session/x")).toBe(false);
    expect(stripePortalUrl("https://connect.stripe.com/express/x")).toBe(false);
    expect(stripePortalUrl("https://billing.stripe.com.evil.test/x")).toBe(false);
    expect(stripePortalUrl(null)).toBe(false);
  });
});
