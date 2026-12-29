/**
 * @vitest-environment edge-runtime
 *
 * First access and Selestial's own subscription, at the joins: two billing reads in flight at once, a month that turns
 * while a top-up is still open, and purchases resumed side by side. Autumn is the stand-in from tests/setupBilling.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, TERMS, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { creditAutoTopUpWording } from "./lib/billing/autoTopUp";
import { setAutumnTransportForTests } from "./lib/billing/autumn";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const PACK = { credits: 480, priceCents: 2_500 };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Holds the next answer to `path` until `release` is called, so one billing read finishes after a later one. `reached`: the request was made. */
function holdNext(path: string) {
  let release = () => {};
  let arrived = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => { arrived = resolve; });
  let held = false;
  setAutumnTransportForTests((async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (!held && url.pathname === path) {
      held = true;
      arrived();
      await gate;
    }
    return billing.fetch(input as string, init);
  }) as typeof fetch);
  return { release: () => release(), reached };
}

describe("two billing reads in flight at once", () => {
  it("a slower read that began before the plan started never takes the plan away again", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: null });
    await sync(t, companyId);
    const customer = billing.customerFor(`company_${companyId}`);

    const { release, reached: read } = holdNext("/v1/invoices.list");
    const slow = sync(t, companyId);
    await read;
    // The early-user plan is paid and active, and Autumn's webhook reads it back while the first read is still going.
    vi.setSystemTime(NOW + 400);
    Object.assign(customer, { plan: "operate_early", grant: 5_000, startedAt: NOW, invoices: [{ id: "inv_1", plan_ids: ["operate_early"], status: "paid", total: 199, currency: "usd", created_at: NOW, hosted_invoice_url: null }] });
    await sync(t, companyId);
    expect(await t.run(async (ctx) => (await ctx.db.get(companyId))!.plan)).toBe("operate");
    vi.setSystemTime(NOW + 900);
    release();
    await slow;
    const after = await t.run(async (ctx) => ({ company: (await ctx.db.get(companyId))!, offer: await ctx.db.query("earlyOffers").first() }));
    expect(after.company.plan).toBe("operate");
    expect(after.offer?.state).toBe("claimed");
    // The late read is made up for by one more, in case it had been the newer one.
    const reads = () => billing.state.calls.filter((call) => call.path === "/v1/customers.get_or_create").length;
    const before = reads();
    await settle(t);
    expect(reads()).toBe(before + 1);
    expect(await t.run(async (ctx) => (await ctx.db.get(companyId))!.plan)).toBe("operate");
  });

  it("a late read that did see something newer is not lost", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "operate" });
    await sync(t, companyId);
    const { release, reached } = holdNext("/v1/customers.get_or_create");
    vi.setSystemTime(NOW + 100);
    const slow = sync(t, companyId);
    await reached;
    vi.setSystemTime(NOW + 200);
    await sync(t, companyId);
    // Autumn answers the older request last, after the plan changed.
    billing.customerFor(`company_${companyId}`).plan = "expand";
    release();
    await slow;
    await settle(t);
    expect(await t.run(async (ctx) => (await ctx.db.get(companyId))!.plan)).toBe("expand");
  });

  it.each([1, 10, 100])("%i webhooks for a plan that started and one that was set to end, repeated and out of order, settle on Autumn's record", async (count) => {
    let seed = 20_270_301 + count;
    const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: null });
    await sync(t, companyId);
    // Every answer is what Autumn had when it was asked, and reaches Selestial up to three seconds later.
    setAutumnTransportForTests((async (input: string | URL | Request, init?: RequestInit) => {
      const answer = await billing.fetch(input as string, init);
      await new Promise((resolve) => setTimeout(resolve, Math.floor(random() * 3_000)));
      return answer;
    }) as typeof fetch);
    const customer = billing.customerFor(`company_${companyId}`);
    const webhook = (event: "started" | "ending") => t.mutation(internal.billing.webhookReceived, { deliveryId: `evt_${event}`, type: "customer.products.updated", customerId: `company_${companyId}` });
    // Another event of the same company, already being read when the plan starts.
    await t.mutation(internal.billing.webhookReceived, { deliveryId: "evt_before", type: "balances.updated", customerId: `company_${companyId}` });
    await vi.advanceTimersByTimeAsync(20);
    Object.assign(customer, { plan: "operate_early", grant: 5_000, startedAt: Date.now(), invoices: [{ id: "inv_1", plan_ids: ["operate_early"], status: "paid", total: 199, currency: "usd", created_at: Date.now(), hosted_invoice_url: null }] });
    const deliveries = Array.from({ length: count * 2 }, (_, i) => (i % 2 ? "ending" : "started") as "started" | "ending").map((event) => ({ event, at: Math.floor(random() * 6_000) })).sort((a, b) => a.at - b.at);
    let clock = 0;
    for (const delivery of deliveries) {
      await vi.advanceTimersByTimeAsync(delivery.at - clock);
      clock = delivery.at;
      // The plan is set to end just before its first webhook, wherever that falls among the repeats of the other one.
      if (delivery.event === "ending" && customer.canceledAt === null) customer.canceledAt = Date.now();
      await webhook(delivery.event);
    }
    await settle(t);
    const after = await t.run(async (ctx) => ({
      company: (await ctx.db.get(companyId))!,
      account: (await ctx.db.query("billingAccounts").first())!,
      offer: (await ctx.db.query("earlyOffers").first())!,
      changes: (await ctx.db.query("events").collect()).filter((row) => row.type === "company.plan_changed").length,
      webhooks: (await ctx.db.query("billingWebhooks").collect()).length,
    }));
    expect(after.company.plan).toBe("operate");
    expect(after.account.subscription.endsAt).toBe(customer.periodEnd);
    expect(after.offer.state).toBe("claimed");
    expect(after.changes).toBe(1);
    // Each event is kept once, and a burst ends in a few reads, never one for every repeat.
    expect(after.webhooks).toBe(3);
    expect(billing.state.calls.filter((call) => call.path === "/v1/customers.get_or_create").length).toBeLessThanOrEqual(8);
  });
});

describe("automatic top-ups when the month turns", () => {
  beforeEach(() => { process.env.BILLING_TOP_UP_PACKS = "on"; });

  async function setUp(at: number) {
    vi.setSystemTime(at);
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(owner.companyId, { plan: "operate", grant: 1000, periodEnd: at + 20 * 86_400_000 });
    await sync(t, owner.companyId);
    await t.run(async (ctx) => {
      const account = (await ctx.db.query("billingAccounts").first())!;
      await ctx.db.patch(account._id, { card: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030, checkedAt: at } });
    });
    const wording = creditAutoTopUpWording({ pack: PACK, belowCredits: 100, maxPerMonth: 3 });
    await owner.as.mutation(api.billing.setCreditAutoTopUp, { companyId: owner.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 3, wording });
    return { t, ...owner, customer: billing.customerFor(`company_${owner.companyId}`) };
  }
  const automatic = (t: T) => t.run(async (ctx) => (await ctx.db.query("billingIntents").collect()).filter((row) => row.automatic));

  it("a top-up that couldn't be charged in March still holds back the next one in April", async () => {
    const lastDay = Date.UTC(2027, 2, 31, 22, 0);
    const s = await setUp(lastDay);
    s.customer.cardOnFile = false;
    s.customer.usage = 950;
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect((await automatic(s.t)).map((row) => row.stage)).toEqual(["payment_needed"]);
    vi.setSystemTime(Date.UTC(2027, 3, 1, 1, 0));
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect((await automatic(s.t)).map((row) => row.stage)).toEqual(["payment_needed"]);
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ waitingForPayment: true, usedThisMonth: 0 });
    // Paid: the next dip buys again.
    billing.payCheckout(s.companyId);
    await sync(s.t, s.companyId);
    await settle(s.t);
    s.customer.purchasedUsed = 480;
    vi.setSystemTime(Date.now() + 3_600_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect((await automatic(s.t)).map((row) => row.stage)).toEqual(["done", "done"]);
  });

  it("one dip at midnight buys one pack, not one for each month", async () => {
    const s = await setUp(Date.UTC(2027, 2, 31, 23, 59, 58));
    s.customer.usage = 950;
    billing.state.deferCredits = true;
    await sync(s.t, s.companyId);
    await s.t.finishInProgressScheduledFunctions();
    expect(await automatic(s.t)).toHaveLength(1);
    vi.setSystemTime(Date.UTC(2027, 3, 1, 0, 0, 5));
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(1);
    expect(attaches()).toHaveLength(1);
  });

  it("a top-up billing never answered about holds back the next one until it is known", async () => {
    const s = await setUp(Date.UTC(2027, 2, 10, 12, 0));
    s.customer.usage = 950;
    billing.state.outage = "server";
    billing.state.outageOps = ["/v1/billing.attach"];
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect((await automatic(s.t)).map((row) => [row.stage, row.unconfirmed ?? false])).toEqual([["failed", true]]);
    billing.state.outage = "none";
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(1);
  });
});

describe("coming back from a page outside Selestial", () => {
  it("looking at Stripe's billing portal, or adding a card, never reads as a payment confirmed", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "operate", pastDue: true });
    await sync(t, companyId);
    for (const purpose of ["portal", "payment_method"] as const) {
      const intentId = await as.mutation(api.billing.openBillingPortal, { companyId, purpose });
      await settle(t);
      expect(await as.query(api.billing.intent, { companyId, intentId })).toMatchObject({ stage: "done", url: expect.stringContaining("https://") });
      expect(await as.query(api.billing.returning, { companyId, purchase: intentId })).toBeNull();
    }
  });

  it("an Owner of two companies comes back to the one the purchase was for, from every page", async () => {
    process.env.BILLING_TOP_UP_PACKS = "on";
    const t = start();
    const first = await company(t, "owner-a", "Alpha Cleaning");
    const second = await first.as.mutation(api.companies.create, { name: "Beta Cleaning", timezone: "America/New_York", acceptTerms: TERMS });
    billing.seed(second, { plan: "essentials", cardOnFile: false });
    await sync(t, second);
    const returns = () => billing.state.calls.filter((call) => typeof call.body.success_url === "string").map((call) => new URL(String(call.body.success_url)));
    await first.as.mutation(api.billing.startPlanChange, { companyId: second, plan: "operate" });
    await first.as.mutation(api.billing.startTopUp, { companyId: second, origin: "usage", credits: 480 });
    await settle(t);
    expect(returns().map((url) => url.pathname + (url.searchParams.get("tab") ?? ""))).toEqual(["/app/settings/billing", "/app/settings/billingusage"]);
    // The workspace opens on the company a link names (src/components/app/gate.tsx), whichever was open last.
    expect(returns().map((url) => url.searchParams.get("company"))).toEqual([second, second]);
  });
});
