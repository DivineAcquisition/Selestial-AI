/**
 * @vitest-environment edge-runtime
 *
 * Staff › Finance (convex/staffFinance.ts): a month read from Stripe and Autumn (stand-ins: tests/fakeStripe.ts,
 * tests/fakeAutumn.ts), sorted by what it paid for, with payments Selestial can't tie to a purchase listed for staff,
 * and one company's financial timeline. Staff only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, staffWith, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let stripe = fakeStripe();

describe("staff finance", () => {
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

  it("reads a month by category, with refunds, disputes, fees, tax, catalog drift and payments that bought nothing on record", async () => {
    const t = start();
    const { companyId, as } = await company(t, "owner-a", "Alpha Cleaning");
    await t.action(internal.billing.syncCompany, { companyId });
    const customerId = stripe.platformCustomer(companyId);
    const month = new Date(NOW).toISOString().slice(0, 7);
    stripe.platformInvoice(customerId, { status: "paid", cents: 29_900, createdAt: NOW - 1000, reason: "subscription_cycle" });
    stripe.platformInvoice(customerId, { status: "paid", cents: 2_500, createdAt: NOW - 2000, label: "Messaging funds" });
    stripe.platformInvoice("cus_stranger", { status: "paid", cents: 1_000, createdAt: NOW - 3000, label: "10,000 credits" });
    stripe.platformInvoice(customerId, { status: "open", cents: 5_000, createdAt: NOW - 4000 });
    const created = Math.floor(NOW / 1000);
    stripe.state.platform.balance.push(
      { id: "txn_1", type: "charge", reporting_category: "charge", amount: 33_400, fee: 1_000, net: 32_400, currency: "usd", created },
      { id: "txn_2", type: "refund", reporting_category: "refund", amount: -2_000, fee: 0, net: -2_000, currency: "usd", created },
      { id: "txn_3", type: "adjustment", reporting_category: "dispute", amount: -1_500, fee: 1_500, net: -3_000, currency: "usd", created },
    );
    stripe.state.platform.taxRegistrations.push({ id: "taxreg_1", country: "US", country_options: { us: { state: "MD" } }, status: "active" });
    billing.state.livePlans = [{ id: "operate", price: { amount: 299 } }];

    await staffWith(t, { subject: "staff-a", email: "a@selestial.test", name: "A" }, []);
    const staff = t.withIdentity(person("staff-a", { email: "a@selestial.test" }));
    await staff.mutation(api.staffFinance.readMonth, { month });
    await settle(t);

    const row = (await t.query(internal.staffFinance.snapshotFor, { month }))!;
    expect(row).toMatchObject({
      invoices: 3,
      byCategory: { subscriptions: 29_900, messaging: 2_500, credits: 1_000, other: 0 },
      balance: { charges: 33_400, refunds: 2_000, disputes: 1_500, fees: 2_500, net: 27_400 },
      tax: { status: "pending", registrations: ["US-MD"] },
    });
    expect(row.catalog.missing.length).toBeGreaterThan(0);
    expect(row.unreconciled.map((item) => [item.category, item.companyId, item.problem])).toEqual(
      expect.arrayContaining([
        ["messaging", companyId, expect.stringMatching(/no top-up/)],
        ["credits", null, expect.stringMatching(/No company/)],
      ]),
    );

    const view = await staff.query(api.staffFinance.overview, {});
    expect(view.connected && view.months[0]).toMatchObject({ month, unreconciled: expect.arrayContaining([expect.objectContaining({ company: "Alpha Cleaning" })]) });

    // Owners can't read it.
    await expect(as.query(api.staffFinance.overview, {})).rejects.toThrow();
    await expect(as.mutation(api.staffFinance.readMonth, { month })).rejects.toThrow();
  });

  it("reads the month without what each movement was for when the key may not ask, and says what that costs", async () => {
    const t = start();
    const created = Math.floor(NOW / 1000), month = new Date(NOW).toISOString().slice(0, 7);
    stripe.state.platform.balance.push(
      { id: "txn_1", type: "charge", reporting_category: "charge", amount: 10_000, fee: 300, net: 9_700, currency: "usd", created, source: "ch_plan" } as never,
      { id: "txn_2", type: "refund", reporting_category: "refund", amount: -2_000, fee: 0, net: -2_000, currency: "usd", created, source: "re_1" } as never,
    );
    let asked = 0;
    setStripeTransportForTests(((target: string, init?: RequestInit) => {
      if (!String(target).includes("/v1/balance_transactions")) return stripe.fetch(target, init);
      asked += 1;
      return String(target).includes("expand") ? Promise.resolve(Response.json({ error: { type: "invalid_request_error", message: "The key doesn't have the required permissions" } }, { status: 403 })) : stripe.fetch(target, init);
    }) as typeof fetch);
    await staffWith(t, { subject: "staff-a", email: "a@selestial.test", name: "A" }, []);
    await t.withIdentity(person("staff-a", { email: "a@selestial.test" })).mutation(api.staffFinance.readMonth, { month });
    await settle(t);
    const row = (await t.query(internal.staffFinance.snapshotFor, { month }))!;
    expect(asked).toBe(2);
    expect(row.balance).toEqual({ charges: 10_000, refunds: 2_000, disputes: 0, fees: 300, net: 7_700 });
    expect(row.problems).toEqual(expect.arrayContaining([expect.stringContaining("what each refund and dispute was for")]));
  });

  it("puts one company's invoices, failed payments and disputes in one timeline, newest first", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    stripe.platformInvoice(customerId, { status: "paid", cents: 29_900, createdAt: NOW - 5 * 86_400_000, reason: "subscription_cycle" });
    await staffWith(t, { subject: "staff-a", email: "a@selestial.test", name: "A" }, []);
    const staff = t.withIdentity(person("staff-a", { email: "a@selestial.test" }));
    await staff.mutation(api.staffFinance.refreshCompany, { companyId });
    await settle(t);
    await t.run((ctx) => ctx.db.insert("billingDisputes", { companyId, env: "sandbox", disputeId: "du_1", chargeId: "ch_1", amountCents: 29_900, currency: "usd", reason: "fraudulent", status: "needs_response", openedAt: NOW - 86_400_000, events: ["evt_1"], updatedAt: NOW }));

    const view = (await staff.query(api.staffFinance.companyTimeline, { companyId }))!;
    expect(view.entries.map((entry) => entry.kind)).toEqual(["dispute", "invoice"]);
    expect(view.entries[1]).toMatchObject({ title: expect.stringMatching(/Monthly subscription/), cents: 29_900 });
  });
});
