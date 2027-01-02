/**
 * @vitest-environment edge-runtime
 *
 * First access and Selestial's own subscription, at the joins: two billing reads in flight at once, a month that turns
 * while a top-up is still open, and purchases resumed side by side. Autumn is the stand-in from tests/setupBilling.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeStripe } from "../tests/fakeStripe";
import { company, loseJob, NOW, refusal, start, TERMS, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { creditAutoTopUpWording, holdsBackNext } from "./lib/billing/autoTopUp";
import { setAutumnTransportForTests } from "./lib/billing/autumn";
import { setStripeTransportForTests } from "./lib/finance/stripe";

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

  // One read of billing takes the credits first and the invoices after: paid in between, it shows a low balance and a paid invoice.
  it.each([[1, 1], [9, 1], [9, 3]])("buys nothing more when the Owner pays the unpaid one while billing is being read, %i days on, read %i times before its credits show", async (days, reads) => {
    const s = await setUp(Date.UTC(2027, 3, 5, 15, 0));
    s.customer.cardOnFile = false;
    s.customer.usage = 950;
    await sync(s.t, s.companyId);
    await settle(s.t);
    const [unpaid] = await automatic(s.t);
    expect(unpaid!.stage).toBe("payment_needed");
    vi.setSystemTime(Date.now() + days * 86_400_000);
    billing.payCheckout(s.companyId);
    const invoice = s.customer.invoices.at(-1)! as { stripe_id?: string };
    invoice.stripe_id ??= "in_paid_late";
    await s.t.run((ctx) => ctx.db.patch(unpaid!._id, { stripeInvoiceId: invoice.stripe_id }));
    s.customer.purchased -= 480;
    for (let i = 0; i < reads; i += 1) {
      vi.setSystemTime(Date.now() + 5_000);
      await sync(s.t, s.companyId);
    }
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(1);
    // Its credits show, and are used up: the next one is an ordinary one.
    s.customer.purchased += 480;
    vi.setSystemTime(Date.now() + 3_600_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(1);
    s.customer.purchasedUsed = 480;
    vi.setSystemTime(Date.now() + 8 * 86_400_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(2);
  });

  it("waits for an unpaid one until its invoice is paid or voided, and never for good", () => {
    const [march, april] = [Date.UTC(2027, 2, 31, 22, 0), Date.UTC(2027, 3, 1)];
    const day = 86_400_000;
    const row = { stage: "payment_needed", createdAt: march, updatedAt: march, stripeInvoiceId: "in_1" };
    const ask = (at: number, over: Partial<Parameters<typeof holdsBackNext>[0]> = {}) => holdsBackNext({ ...row, ...over }, { now: at, window: 7 * day, month: april });
    expect(ask(april + 40 * day)).toBe("owed");
    // Settled within the week: its week all the same. Later: long enough for its credits to show, and then for good.
    expect(ask(april + day, { settledAt: april + day })).toBe("busy");
    expect(ask(april + 8 * day, { settledAt: april + day })).toBeNull();
    expect(ask(april + 30 * day + 60_000, { settledAt: april + 30 * day })).toBe("busy");
    expect(ask(april + 30 * day + 50 * 60_000, { settledAt: april + 30 * day })).toBe("busy");
    expect(ask(april + 30 * day + 3_600_000, { settledAt: april + 30 * day })).toBeNull();
    // No invoice to follow: a week, and never twice in one month.
    expect(ask(april + day, { stripeInvoiceId: undefined })).toBe("owed");
    expect(ask(april + 8 * day, { stripeInvoiceId: undefined })).toBeNull();
    expect(ask(april + 20 * day, { stripeInvoiceId: undefined, createdAt: april + 3_600_000 })).toBe("owed");
  });

  it("goes on buying long after an unpaid one was settled late, however many invoices came since", async () => {
    const s = await setUp(Date.UTC(2027, 3, 5, 15, 0));
    s.customer.cardOnFile = false;
    s.customer.usage = 950;
    await sync(s.t, s.companyId);
    await settle(s.t);
    const [unpaid] = await automatic(s.t);
    vi.setSystemTime(Date.now() + 10 * 86_400_000);
    billing.payCheckout(s.companyId);
    const invoice = s.customer.invoices.at(-1)! as { stripe_id?: string };
    invoice.stripe_id ??= "in_paid_late";
    await s.t.run((ctx) => ctx.db.patch(unpaid!._id, { stripeInvoiceId: invoice.stripe_id }));
    await sync(s.t, s.companyId);
    await settle(s.t);
    // Thirty newer invoices: the old one is no longer among those kept.
    const now = Date.now();
    s.customer.invoices.push(...Array.from({ length: 30 }, (_, i) => ({ id: `inv_later_${i}`, plan_ids: ["operate"], status: "paid", total: 1, currency: "usd", created_at: now + i, hosted_invoice_url: null })));
    s.customer.purchasedUsed = 480;
    vi.setSystemTime(now + 3 * 86_400_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t)).toHaveLength(2);
  });

  it("tries a card billing refuses twice a day at most, however often billing is read", async () => {
    const s = await setUp(Date.UTC(2027, 3, 5, 15, 0));
    s.customer.usage = 950;
    for (let hour = 0; hour < 72; hour += 1) {
      billing.state.refuseOnce = ["/v1/billing.attach"];
      vi.setSystemTime(Date.now() + 3_600_000);
      await sync(s.t, s.companyId);
      await settle(s.t);
    }
    const tried = await automatic(s.t);
    expect(new Set(tried.map((row) => row.stage))).toEqual(new Set(["failed"]));
    expect(tried.length).toBeGreaterThanOrEqual(3);
    expect(tried.length).toBeLessThanOrEqual(7);
    // The card works again: the next day's try buys, once.
    billing.state.refuseOnce = [];
    for (let hour = 0; hour < 26; hour += 1) {
      vi.setSystemTime(Date.now() + 3_600_000);
      await sync(s.t, s.companyId);
      await settle(s.t);
    }
    expect((await automatic(s.t)).filter((row) => row.stage === "done")).toHaveLength(1);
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

  // convex/stuckWork.ts: the job that buys it died. Whether it was charged isn't known, so nobody is told it wasn't and no other is bought.
  it("one whose job died is never bought hours late, never called uncharged, and holds back the next", async () => {
    const s = await setUp(Date.UTC(2027, 2, 10, 12, 0));
    s.customer.usage = 950;
    await sync(s.t, s.companyId);
    await loseJob(s.t, "billing:runIntent");
    const [{ _id: intentId }] = await automatic(s.t);
    await s.t.action(internal.billing.runIntent, { intentId });
    await loseJob(s.t, "billing:runIntent");
    expect((await automatic(s.t))[0].stage).toBe("submitting");
    vi.setSystemTime(Date.now() + 5 * 3_600_000);
    await s.t.mutation(internal.stuckWork.sweep, {});
    await settle(s.t);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(attaches()).toHaveLength(0);
    expect((await automatic(s.t)).map((row) => [row.stage, row.unconfirmed ?? false])).toEqual([["failed", true]]);
    const told = await s.t.run(async (ctx) => (await ctx.db.query("billingAccounts").first())!.notices.map((row) => row.text).join(" "));
    expect(told).toMatch(/may or may not have been charged/);
    expect(told).not.toMatch(/Nothing was charged/);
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
    await settle(t);
    await first.as.mutation(api.billing.startTopUp, { companyId: second, origin: "usage", credits: 480 });
    await settle(t);
    expect(returns().map((url) => url.pathname + (url.searchParams.get("tab") ?? ""))).toEqual(["/app/settings/billing", "/app/settings/billingusage"]);
    // The workspace opens on the company a link names (src/components/app/gate.tsx), whichever was open last.
    expect(returns().map((url) => url.searchParams.get("company"))).toEqual([second, second]);
  });
});

describe("one plan start at a time", () => {
  let stripe = fakeStripe();
  beforeEach(() => {
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
    Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_only_key", STRIPE_PUBLISHABLE_KEY: "pk_test_only_key", RECRUITER_FREE: "on" });
    delete process.env.FREE_TRIAL;
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "RECRUITER_FREE", "BILLING_HOSTED_CHECKOUT"]) delete process.env[name];
  });
  /** Runs only what is due in the next seconds, so a purchase waiting an hour for a card is still waiting. */
  async function soon(t: T, seconds = 10) {
    for (let step = 0; step < seconds; step += 1) {
      vi.advanceTimersByTime(1_000);
      await t.finishInProgressScheduledFunctions();
    }
  }
  async function noCard() {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    // Launch isn't on sale to everyone in tests; a company Selestial marks as its own may start it.
    await t.run((ctx) => ctx.db.patch(owner.companyId, { excludeFromCounts: true }));
    const customerId = stripe.platformCustomer(owner.companyId);
    const customer = billing.seed(owner.companyId, { plan: null, cardOnFile: false });
    await sync(t, owner.companyId);
    const choose = async (plan: "free" | "essentials" | "operate") => {
      const intentId = plan === "free" ? await owner.as.mutation(api.recruiterOffer.startFree, { companyId: owner.companyId }) : await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan });
      await soon(t);
      return intentId;
    };
    const confirm = async (intentId: Id<"billingIntents">) => {
      await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
      await soon(t);
    };
    const addCard = async () => {
      stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2030 });
      customer.cardOnFile = true;
      await owner.as.mutation(api.billing.refresh, { companyId: owner.companyId });
      await soon(t, 40);
    };
    return { t, ...owner, customer, choose, confirm, addCard, stage: async (id: Id<"billingIntents">) => (await t.run((ctx) => ctx.db.get(id)))! };
  }
  const holds = () => stripe.state.calls.filter((call) => call.method === "POST" && call.path === "/v1/payment_intents").length;

  it.each([
    ["Recruiter Free", "free", ""],
    ["Recruiter Free, with hosted checkout on", "free", "first_plan,recruiter_start,upgrade,credits,messaging"],
    ["Launch's trial", "essentials", ""],
    ["the same plan in another tab", "operate", ""],
  ] as const)("%s left waiting for a card isn't started as well when Operate's trial is confirmed and the card arrives", async (_name, first, hosted) => {
    process.env.BILLING_HOSTED_CHECKOUT = hosted;
    const s = await noCard();
    const left = await s.choose(first);
    await s.confirm(left);
    expect(await s.stage(left)).toMatchObject({ stage: "card_needed" });
    const chosen = await s.choose("operate");
    await s.confirm(chosen);
    expect(await s.stage(left)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/You chose another plan.*Nothing was charged/) });
    await s.addCard();
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["operate_early_249"]);
    expect(holds()).toBe(1);
    expect(s.customer).toMatchObject({ plan: "operate_early_249", trialEndsAt: expect.any(Number) });
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!.plan)).toBe("operate");
    // What the first one had reserved is given back, so it isn't one of the 15 free places used up.
    expect((await s.t.run((ctx) => ctx.db.query("recruiterFreePlaces").collect())).map((row) => row.state)).toEqual(first === "free" ? ["released"] : []);
  });

  it("while one plan's card is being checked, a second one is refused with nothing charged", async () => {
    const s = await noCard();
    const first = await s.choose("free");
    const second = await s.choose("operate");
    await s.confirm(first);
    await s.t.run((ctx) => ctx.db.patch(first, { stage: "checking_card" }));
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: second }))).toMatch(/Another plan is already being started. Nothing was charged here/);
  });

  it("a plan reviewed before a larger one started is neither bought nor turned into a move down", async () => {
    process.env.FREE_TRIAL = "off";
    process.env.PLAN_CARD_CHECK = "off";
    const s = await noCard();
    s.customer.cardOnFile = true;
    const launch = await s.choose("essentials");
    const operate = await s.choose("operate");
    await s.confirm(operate);
    await s.confirm(launch);
    delete process.env.PLAN_CARD_CHECK;
    expect(s.customer).toMatchObject({ plan: "operate_early_249", scheduled: null });
    expect(attaches()).toHaveLength(1);
    expect(await s.stage(launch)).toMatchObject({ stage: "failed", problem: expect.stringMatching(/already has a larger plan.*nothing was charged/) });
  });
});
