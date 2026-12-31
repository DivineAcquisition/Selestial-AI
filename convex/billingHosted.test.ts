/**
 * @vitest-environment edge-runtime
 *
 * Purchases paid on the provider's own page (docs/billing/16-hosted-checkout.md), against the stand-ins for Autumn and
 * Stripe: synthetic companies, nothing reaches a network. MOCKED: these prove what Selestial does with each answer, not
 * that Autumn gives it. What Autumn really does with redirect_mode "always" is the sandbox run's to show.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { launchOnSale } from "../tests/onboardingHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { NOT_ALLOWED } from "./lib/errors";
import { PAGE_EXPIRED_WORDS, PAGE_TIMED_OUT_WORDS, PAGE_UNAVAILABLE_WORDS } from "./lib/billing/hostedPurchase";
import { setStripeTransportForTests } from "./lib/finance/stripe";

// Several of these run an hour of scheduled checks; the first also loads every function.
vi.setConfig({ testTimeout: 30_000 });

let stripe = fakeStripe();
const MINUTE = 60_000;
/** Runs what is due in the next `minutes`, and nothing after it: a page open for an hour stays open. */
async function pass(t: T, minutes = 0.5) {
  const steps = Math.max(1, Math.ceil(minutes * 2));
  for (let step = 0; step < steps; step += 1) {
    for (let turn = 0; turn < 12; turn += 1) {
      vi.advanceTimersByTime(turn ? 1 : 30_000 - 11);
      await t.finishInProgressScheduledFunctions();
    }
  }
}
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const holds = () => stripe.state.calls.filter((call) => call.method === "POST" && call.path === "/v1/payment_intents" && call.account === null);
const customer = (s: S) => billing.customerFor(`company_${s.companyId}`);
const ALL = "first_plan,recruiter_start,upgrade,credits,messaging";

async function setup(input: { plan?: "essentials" | "operate" | "recruiter" | "expand" | null; card?: boolean; subject?: string; name?: string; t?: T } = {}) {
  const t = input.t ?? start();
  const owner = await company(t, input.subject ?? "owner-a", input.name ?? "Alpha Cleaning");
  const customerId = stripe.platformCustomer(owner.companyId);
  if (input.card !== false) stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 });
  billing.seed(owner.companyId, { plan: input.plan ?? null, grant: 1000, cardOnFile: input.card !== false, stripeId: customerId, periodEnd: Date.now() + 15 * 86_400_000 });
  await sync(t, owner.companyId);
  return { t, customerId, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;
type IntentId = Id<"billingIntents">;
const view = async (s: S, intentId: IntentId) => (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;
const row = (s: S, intentId: IntentId) => s.t.run(async (ctx) => (await ctx.db.get(intentId)) as Doc<"billingIntents">);
const back = (s: S, purchase: string) => s.as.query(api.billing.returning, { companyId: s.companyId, purchase });
const events = (s: S, type: string) => s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((event) => event.type === type));
const open = (s: S) => s.as.query(api.billing.openPurchases, { companyId: s.companyId });

async function review(s: S, begin: () => Promise<IntentId>) {
  const intentId = await begin();
  await pass(s.t);
  return intentId;
}
const plan = (s: S, to: "essentials" | "operate" | "expand" = "operate") => review(s, () => s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: to }));
const pack = (s: S, credits = 1000) => review(s, () => s.as.mutation(api.billing.startTopUp, { companyId: s.companyId, credits, origin: "usage" }));
const funds = (s: S, cents = 2500) => review(s, () => s.as.mutation(api.messagingFunds.startTopUp, { companyId: s.companyId, cents }));
/** "Continue to secure checkout": the total shown, and what follows in the next minute. */
async function go(s: S, intentId: IntentId) {
  const shown = await view(s, intentId);
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents });
  await pass(s.t, 1);
}
/** Stripe's record of a page Autumn made at Stripe. */
const stripePage = (s: S, number = 1) => stripe.checkoutSession(`cs_test_page${number}_secret_x`, s.customerId);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
  process.env.BILLING_TOP_UP_PACKS = "on";
  process.env.BILLING_HOSTED_CHECKOUT = ALL;
  process.env.RECRUITER_CHECKOUT = "on";
  delete process.env.EARLY_OFFER;
  setStripeTransportForTests(stripe.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "BILLING_HOSTED_CHECKOUT", "RECRUITER_CHECKOUT", "PLAN_CARD_CHECK"]) delete process.env[name];
});

describe("a paid upgrade", () => {
  it("opens Autumn's page with the saved card untouched, and changes the plan only once it is paid, on the same subscription", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    const shown = await view(s, intentId);
    expect(shown).toMatchObject({ stage: "awaiting_confirmation", preview: { dueNowCents: 7_500, nextCycleCents: 29_900 }, change: { fromName: "Launch", toName: "Operate" } });
    expect(shown.checkout.hosted).toMatchObject({ kind: "upgrade", page: "autumn_checkout", open: false });
    // Reviewing asked Autumn whether it would show a page. It attached nothing.
    expect(attaches()).toHaveLength(0);

    await go(s, intentId);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0]).toMatchObject({ key: `intent:${intentId}`, body: { plan_id: "operate", redirect_mode: "always", metadata: { selestial_order: intentId }, carry_over_usages: { enabled: true } } });
    expect(attaches()[0].body).not.toHaveProperty("new_billing_subscription");
    const opened = await view(s, intentId);
    expect(opened).toMatchObject({ stage: "payment_needed", url: "https://checkout.useautumn.com/c/co_1", payInvoiceId: null });
    expect(opened.checkout).toMatchObject({ state: "page_open", planActive: false });
    // Before it is paid: no invoice, the old plan, one hold released and never captured.
    expect(customer(s)).toMatchObject({ plan: "essentials", invoices: [] });
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))!.plan).toBe("essentials");
    expect(holds()).toHaveLength(1);
    expect([...stripe.state.platform.holds.values()].map((hold) => hold.status)).toEqual(["canceled"]);

    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t);
    const done = await view(s, intentId);
    expect(done.checkout).toMatchObject({ state: "fulfilled", planActive: true, invoice: { status: "paid" } });
    expect(done.url).toBeNull();
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))!.plan).toBe("operate");
    expect(await back(s, intentId)).toMatchObject({ state: "confirmed", planName: "Operate" });
    // The subscription it had was changed: none was added, and one invoice was paid.
    expect(billing.state.subscriptionsMade).toBe(0);
    expect(customer(s).invoices).toHaveLength(1);
    expect(await open(s)).toEqual([]);
  });

  it("changes nothing when the page is opened and left, and gives the same page back instead of a second one", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    await go(s, intentId);
    // Back in Selestial without paying. The address says "returned": it is not believed.
    expect(await back(s, intentId)).toMatchObject({ state: "confirming", hosted: { state: "page_open", open: true }, url: "https://checkout.useautumn.com/c/co_1" });
    // Upgrade pressed again, twice: always the one that is open.
    for (let press = 0; press < 2; press += 1) expect(await s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" })).toBe(intentId);
    await pass(s.t, 64);
    expect(attaches()).toHaveLength(1);
    expect(customer(s)).toMatchObject({ plan: "essentials", invoices: [] });
    const closed = await view(s, intentId);
    expect(closed).toMatchObject({ stage: "failed", url: null, problem: PAGE_TIMED_OUT_WORDS });
    expect(closed.checkout.hosted).toMatchObject({ open: false, closed: "timed_out" });
    // Closed, a new attempt is a new purchase.
    const next = await plan(s);
    expect(next).not.toBe(intentId);
    // Paid late on the old page all the same: it is found, applied once, and the plan is the company's.
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(customer(s).invoices).toHaveLength(1);
  });

  it.each([true, false])("an attempt that was left stays unpaid when a later one succeeds (invoice named by its order: %s)", async (named) => {
    const s = await setup({ plan: "essentials" });
    const left = await plan(s);
    await go(s, left);
    await pass(s.t, 64);
    const second = await plan(s);
    await go(s, second);
    billing.state.untaggedInvoices = !named;
    billing.payPage(s.companyId, billing.state.pages[1].url);
    await sync(s.t, s.companyId);
    await pass(s.t, 70);
    await sync(s.t, s.companyId);
    expect((await view(s, second)).checkout.state).toBe("fulfilled");
    const abandoned = await row(s, left);
    expect(abandoned).toMatchObject({ stage: "failed", hosted: { closed: "timed_out" } });
    expect(abandoned.paidAt ?? abandoned.fulfilledAt ?? abandoned.reconcile).toBeUndefined();
    expect((await view(s, left)).checkout.state).toBe("failed");
    expect(await open(s)).toEqual([]);
  });

  it("a finished upgrade stays finished after the company changes plan again", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    await go(s, intentId);
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    customer(s).plan = "expand";
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(await open(s)).toEqual([]);
  });

  it("two tabs and a double click make one purchase", async () => {
    const s = await setup({ plan: "essentials" });
    const [one, two] = await Promise.all([s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" }), s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" })]);
    await pass(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: one });
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: one }))).toContain("already confirmed");
    if (two !== one) expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: two }))).toContain("already open");
    await pass(s.t, 1);
    expect(attaches()).toHaveLength(1);
    expect(billing.state.pages).toHaveLength(1);
    expect(holds()).toHaveLength(1);
  });

  it("asks for a new review when the terms changed, and buys nothing", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    // The billing period turned out to be longer: the prorated amount is now much more than was shown.
    customer(s).periodEnd += 10 * 86_400_000;
    await go(s, intentId);
    expect(attaches()).toHaveLength(0);
    const again = await view(s, intentId);
    expect(again.stage).toBe("awaiting_confirmation");
    expect(again.problem).toMatch(/total changed from 75\.00 USD to 12[45]\.\d\d USD.*Nothing was charged/);
    // Agreed to the new total: the card already passed its check for this purchase, so there is no second hold.
    await go(s, intentId);
    expect(attaches()).toHaveLength(1);
    expect(holds()).toHaveLength(1);
  });

  it("says the payment arrived when the plan hasn't, keeps the old plan, and hands it to staff if it never comes", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    await go(s, intentId);
    customer(s).invoices.push({ id: "inv_paid", plan_ids: ["operate"], status: "paid", total: 100, currency: "usd", created_at: Date.now(), hosted_invoice_url: null, metadata: { selestial_order: intentId } });
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "paid_pending", planActive: false });
    expect(await back(s, intentId)).toMatchObject({ state: "confirming", hosted: { state: "paid_pending" }, url: null });
    expect((await s.t.run((ctx) => ctx.db.get(s.companyId)))!.plan).toBe("essentials");
    expect(await open(s)).toMatchObject([{ id: intentId, state: "paid_pending", resumeUrl: null, canStartOver: false }]);
    // It can't be started over or closed: money moved.
    await s.as.mutation(api.billingHosted.startOver, { companyId: s.companyId, intentId });
    await pass(s.t, 70);
    expect(await row(s, intentId)).toMatchObject({ stage: "done", reconcile: "stuck" });
    expect(await events(s, "billing.hosted_not_applied")).toHaveLength(1);
    // Put right in Autumn: a read-only recheck finishes it and clears the flag.
    customer(s).plan = "operate";
    await s.t.mutation(internal.billingHosted.recheck, { intentId });
    await pass(s.t);
    const done = await row(s, intentId);
    expect(done.fulfilledAt).toBeDefined();
    expect(done.reconcile).toBeUndefined();
    expect(attaches()).toHaveLength(1);
  });

  it("doesn't call a plan paid for before its invoice is found", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    await go(s, intentId);
    customer(s).plan = "operate";
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "checking", planActive: true, paidAt: null });
    expect(await back(s, intentId)).toMatchObject({ state: "confirming" });
  });
});

describe("Autumn answering in a way its guide doesn't promise", () => {
  it.each(["charges", "silent"] as const)("a saved card charged before the page (%s): no page is opened, nothing is sent again, and it is reported", async (always) => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    billing.state.always = always;
    await go(s, intentId);
    expect(attaches()).toHaveLength(1);
    expect((await view(s, intentId)).url).toBeNull();
    expect(await events(s, "billing.hosted_charged_early")).toHaveLength(1);
    // The charge was real, so what it bought is honoured, from the record.
    await pass(s.t, 5);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(attaches()).toHaveLength(1);
    expect(customer(s).invoices).toHaveLength(1);
    expect(await s.t.query(internal.billingHosted.monitor, {})).toMatchObject({ chargedEarly: 1 });
  });

  it("an API that promises no page: paid here instead, said first, with nothing charged by Continue", async () => {
    const s = await setup({ plan: "essentials" });
    billing.state.always = "unknown";
    const intentId = await plan(s);
    const shown = await view(s, intentId);
    expect(shown).toMatchObject({ stage: "awaiting_confirmation", problem: PAGE_UNAVAILABLE_WORDS });
    expect(shown.checkout.hosted).toBeNull();
    expect(attaches()).toHaveLength(0);
  });

  it("a page that stops being offered between the review and Continue goes back for review, never to a charge", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    billing.state.always = "unknown";
    await go(s, intentId);
    expect(attaches()).toHaveLength(0);
    expect(await view(s, intentId)).toMatchObject({ stage: "awaiting_confirmation", problem: PAGE_UNAVAILABLE_WORDS, checkout: { hosted: null } });
    expect(customer(s)).toMatchObject({ plan: "essentials", invoices: [] });
  });

  it("doesn't send anyone to an address it doesn't know, and records only the host", async () => {
    const s = await setup({ plan: "essentials" });
    billing.state.pageUrl = "https://evil.example/pay?token=secret";
    const intentId = await plan(s);
    await go(s, intentId);
    expect(await view(s, intentId)).toMatchObject({ stage: "failed", url: null });
    expect((await events(s, "billing.hosted_page_refused"))[0].data).toEqual({ host: "evil.example", env: "sandbox" });
    expect(JSON.stringify(await s.t.run((ctx) => ctx.db.query("events").collect()))).not.toContain("token=secret");
  });

  it("a lost answer is asked again as the same order; a page nobody saw is closed without a second one", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    billing.state.loseAnswer.push("/v1/billing.attach");
    await go(s, intentId);
    expect((await row(s, intentId)).stage).toBe("submitting");
    await pass(s.t, 1.5);
    const sent = attaches();
    expect(sent).toHaveLength(2);
    expect(sent[1].key).toBe(sent[0].key);
    expect(sent[1].body).toEqual(sent[0].body);
    expect((await view(s, intentId)).checkout.state).toBe("checking");
    await pass(s.t, 4);
    expect(await row(s, intentId)).toMatchObject({ stage: "failed", hosted: { closed: "timed_out" } });
    expect(customer(s).invoices).toEqual([]);
  });

  it("an outage charges nothing and says so", async () => {
    const s = await setup({ plan: "essentials" });
    billing.state.outage = "server";
    billing.state.outageOps = ["/v1/billing.preview_attach"];
    const intentId = await plan(s);
    expect(await view(s, intentId)).toMatchObject({ stage: "failed", problem: expect.stringContaining("Nothing was charged") });
    expect(attaches()).toHaveLength(0);
  });
});

describe("a first plan", () => {
  it("with no card: the card page, the $1.00 check, then a page to confirm. Nothing starts before it is paid", async () => {
    const s = await setup({ card: false });
    const intentId = await plan(s);
    await go(s, intentId);
    const waiting = await view(s, intentId);
    expect(waiting).toMatchObject({ stage: "card_needed", url: "https://checkout.stripe.test/setup" });
    expect(attaches()).toHaveLength(0);
    expect(holds()).toHaveLength(0);
    // Upgrade again meanwhile: the same purchase.
    expect(await s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" })).toBe(intentId);
    // The card was added on Stripe's page.
    stripe.addCard(s.customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 });
    customer(s).cardOnFile = true;
    await sync(s.t, s.companyId);
    await pass(s.t, 1);
    expect(holds()).toHaveLength(1);
    expect(await back(s, intentId)).toMatchObject({ hosted: { state: "page_open", page: "autumn_checkout" }, url: "https://checkout.useautumn.com/c/co_1" });
    expect(customer(s)).toMatchObject({ plan: null, invoices: [] });
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(billing.state.subscriptionsMade).toBe(1);
    // One hold for one purchase, released, and no money in it.
    expect(holds()).toHaveLength(1);
    expect(customer(s).invoices).toHaveLength(1);
  });

  it("a declined card check opens no page and charges nothing", async () => {
    const s = await setup({ card: false });
    const pm = stripe.addCard(s.customerId, { brand: "visa", last4: "0002", expMonth: 8, expYear: 2030 });
    stripe.state.platform.cardAnswers.set(pm, "insufficient_funds");
    customer(s).cardOnFile = true;
    await sync(s.t, s.companyId);
    const intentId = await plan(s);
    await go(s, intentId);
    expect(await view(s, intentId)).toMatchObject({ stage: "failed", problem: expect.stringContaining("Nothing was charged") });
    expect(attaches()).toHaveLength(0);
  });

  it("a card check whose answer was lost is one hold, however often it is asked", async () => {
    const s = await setup();
    const intentId = await plan(s);
    await go(s, intentId);
    await pass(s.t, 5);
    await sync(s.t, s.companyId);
    await s.t.action(internal.billing.runIntent, { intentId });
    expect(holds()).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("billingCardChecks").collect())).toHaveLength(1);
  });

  it("paid with another card than the one checked: that card gets one check of its own, and the plan stays", async () => {
    const s = await setup();
    const intentId = await plan(s);
    await go(s, intentId);
    const other = stripe.addCard(s.customerId, { brand: "mastercard", last4: "4444", expMonth: 9, expYear: 2031 });
    stripe.state.platform.customers.get(s.customerId)!.defaultPaymentMethod = other;
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t, 1);
    await sync(s.t, s.companyId);
    await pass(s.t, 1);
    const checks = await s.t.run((ctx) => ctx.db.query("billingCardChecks").collect());
    expect(checks).toMatchObject([{ cardKey: "visa 4242 8/2030", status: "passed" }, { cardKey: "mastercard 4444 9/2031", status: "passed", followUp: true }]);
    expect([...stripe.state.platform.holds.values()].map((hold) => hold.status)).toEqual(["canceled", "canceled"]);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("with the card check off, a company with no card gets Stripe's page, and Stripe closing it ends the purchase", async () => {
    process.env.PLAN_CARD_CHECK = "off";
    const s = await setup({ card: false });
    stripePage(s);
    const intentId = await plan(s);
    expect((await view(s, intentId)).checkout.hosted).toMatchObject({ kind: "first_plan", page: "stripe_checkout" });
    await go(s, intentId);
    const sent = attaches()[0].body.checkout_session_params as { expires_at: number; cancel_url: string };
    // Stripe closes the page when Selestial stops offering it, and Stripe needs at least half an hour.
    expect(sent.expires_at * 1000 - Date.now()).toBeGreaterThan(30 * MINUTE);
    expect(sent.cancel_url).toContain("billing=left");
    expect((await row(s, intentId)).hosted).toMatchObject({ sessionId: "cs_test_page1", destination: "stripe_checkout" });
    stripe.expireCheckoutSession("cs_test_page1");
    await pass(s.t, 3);
    expect(await view(s, intentId)).toMatchObject({ stage: "failed", problem: PAGE_EXPIRED_WORDS });
  });

  it("a Recruiter start has its own switch, and stays as it was while that is off", async () => {
    process.env.BILLING_HOSTED_CHECKOUT = "first_plan,upgrade";
    const s = await setup();
    const intentId = await review(s, () => s.as.mutation(api.recruiterOffer.start, { companyId: s.companyId }));
    expect((await row(s, intentId)).hosted).toBeUndefined();
    process.env.BILLING_HOSTED_CHECKOUT = "recruiter_start";
    const b = await setup({ subject: "owner-b", name: "Beta Cleaning", t: s.t });
    const other = await review(b, () => b.as.mutation(api.recruiterOffer.start, { companyId: b.companyId }));
    expect((await row(b, other)).hosted).toMatchObject({ kind: "recruiter_start" });
    await go(b, other);
    // The strict check ran before Autumn was asked for anything.
    expect(await b.t.run((ctx) => ctx.db.query("billingCardChecks").collect())).toMatchObject([{ strict: true, status: "passed" }]);
    expect((await view(b, other)).checkout.state).toBe("page_open");
  });
});

describe("a free trial: the card page is the only page", () => {
  beforeEach(() => {
    process.env.FREE_TRIAL = "on";
  });
  /** The card typed on Stripe's card page, read back by the sync that follows. */
  async function addCard(s: S, answer?: string) {
    const pm = stripe.addCard(s.customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 });
    if (answer) stripe.state.platform.cardAnswers.set(pm, answer as never);
    customer(s).cardOnFile = true;
    await sync(s.t, s.companyId);
    await pass(s.t, 1);
  }

  for (const to of ["essentials", "operate"] as const)
    it(`${to}, no card: Stripe's card page, the $1.00 hold, and the trial starts with nothing more to open or confirm`, async () => {
      const s = await setup({ card: false });
      await launchOnSale(s.t);
      const intentId = await plan(s, to);
      expect((await view(s, intentId)).checkout.hosted).toMatchObject({ kind: "first_plan", startsHere: true, page: null });
      await go(s, intentId);
      expect(await view(s, intentId)).toMatchObject({ stage: "card_needed", url: "https://checkout.stripe.test/setup" });
      expect(attaches()).toHaveLength(0);
      await addCard(s);
      expect(holds()).toHaveLength(1);
      expect([...stripe.state.platform.holds.values()].map((hold) => hold.status)).toEqual(["canceled"]);
      expect(attaches()).toHaveLength(1);
      expect(attaches()[0]).toMatchObject({ key: `intent:${intentId}`, body: { plan_id: to, redirect_mode: "if_required", free_trial: { duration_length: 7, card_required: true, on_end: "bill" }, metadata: { selestial_order: intentId } } });
      expect(attaches()[0].body).not.toHaveProperty("long_lived_checkout");
      expect(billing.state.pages).toHaveLength(0);
      expect(billing.state.subscriptionsMade).toBe(1);
      expect(customer(s).invoices).toEqual([]);
      expect(await row(s, intentId)).toMatchObject({ stage: "done", fulfilledAt: expect.any(Number) });
      expect(await back(s, intentId)).toMatchObject({ state: "confirmed", url: null, hosted: { state: "fulfilled", trialEndsAt: expect.any(Number) } });
      // It is over: nothing is read or sent later, and staff aren't called.
      await pass(s.t, 110);
      expect((await row(s, intentId)).reconcile).toBeUndefined();
      expect(attaches()).toHaveLength(1);
      expect(await s.t.query(internal.billingHosted.monitor, { days: 1 })).toMatchObject({ trialsHere: 1, trialsSentToPage: 0, chargedEarly: 0 });
    });

  it("a card already on file: no page at all, and still the hold first", async () => {
    const s = await setup();
    const intentId = await plan(s);
    await go(s, intentId);
    expect(holds()).toHaveLength(1);
    expect(billing.state.pages).toHaveLength(0);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("a declined hold starts no trial", async () => {
    const s = await setup({ card: false });
    const intentId = await plan(s);
    await go(s, intentId);
    await addCard(s, "insufficient_funds");
    expect(await view(s, intentId)).toMatchObject({ stage: "failed", problem: expect.stringContaining("Nothing was charged") });
    expect(attaches()).toHaveLength(0);
    expect(customer(s).plan).toBeNull();
  });

  it("Autumn asking for a page all the same: the Owner gets it, once, and the numbers say so", async () => {
    billing.state.ignoresSavedCard = true;
    const s = await setup();
    stripePage(s);
    const intentId = await plan(s);
    await go(s, intentId);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "page_open", hosted: { page: "stripe_checkout" } });
    expect(attaches()[0].body.checkout_session_params).toMatchObject({ cancel_url: expect.stringContaining("billing=left") });
    expect(await s.t.query(internal.billingHosted.monitor, { days: 1 })).toMatchObject({ trialsHere: 1, trialsSentToPage: 1 });
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(attaches()).toHaveLength(1);
  });

  it("a lost answer is asked again as the identical request: one trial", async () => {
    const s = await setup();
    const intentId = await plan(s);
    billing.state.loseAnswer.push("/v1/billing.attach");
    await go(s, intentId);
    await pass(s.t, 3);
    expect(attaches().length).toBeGreaterThan(1);
    expect(attaches()[1]).toMatchObject({ key: attaches()[0].key, body: attaches()[0].body });
    expect(billing.state.subscriptionsMade).toBe(1);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("a trial switched off after the review is a charge today: reviewed again, then confirmed on the page", async () => {
    const s = await setup();
    await launchOnSale(s.t);
    const intentId = await plan(s, "essentials");
    process.env.FREE_TRIAL = "off";
    await go(s, intentId);
    const shown = await view(s, intentId);
    expect(shown).toMatchObject({ stage: "awaiting_confirmation", checkout: { hosted: { startsHere: false, page: "autumn_checkout" } } });
    expect(shown.preview!.dueNowCents).toBeGreaterThan(0);
    await go(s, intentId);
    expect(attaches().map((call) => call.body.redirect_mode)).toEqual(["always"]);
    expect((await view(s, intentId)).checkout.state).toBe("page_open");
  });

  it("with the card check off nothing has asked for a card, so Stripe's page still does", async () => {
    process.env.PLAN_CARD_CHECK = "off";
    const s = await setup({ card: false });
    const intentId = await plan(s);
    await go(s, intentId);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "page_open", hosted: { startsHere: false, page: "stripe_checkout" } });
  });
});

describe("the early-user price", () => {
  it("keeps its place while a page could still be paid, buys the offer's own plan, and claims once", async () => {
    process.env.EARLY_OFFER = "on";
    const s = await setup();
    const intentId = await plan(s);
    expect(await row(s, intentId)).toMatchObject({ offer: "early", hosted: { kind: "first_plan" } });
    await go(s, intentId);
    expect(attaches()[0].body.plan_id).toBe("operate_early_249");
    const place = () => s.t.run((ctx) => ctx.db.query("earlyOffers").first());
    expect((await place())!.state).toBe("reserved");
    await pass(s.t, 64);
    expect((await view(s, intentId)).stage).toBe("failed");
    // Nothing proves Autumn's page can't be paid any more, so the place isn't handed to anyone else yet.
    expect((await place())!.state).toBe("reserved");
    // The same company starts again at the same price.
    const again = await plan(s);
    expect((await row(s, again)).offer).toBe("early");
    await go(s, again);
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t);
    expect((await place())!.state).toBe("claimed");
    expect((await view(s, again)).checkout.state).toBe("fulfilled");
    delete process.env.EARLY_OFFER;
  });
});

describe("credit packs and messaging funds", () => {
  it("a pack is added once, from its own paid invoice", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    await go(s, intentId);
    expect(customer(s)).toMatchObject({ purchased: 0, invoices: [] });
    // No $1.00 check on a one-time purchase, as before.
    expect(holds()).toHaveLength(0);
    billing.payPage(s.companyId);
    // The same news three times: a webhook, its duplicate, and the Owner coming back.
    for (let i = 0; i < 3; i += 1) await s.t.mutation(internal.billing.webhookReceived, { deliveryId: `d${i === 2 ? 1 : i}`, type: "invoice.finalized", customerId: `company_${s.companyId}` });
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await pass(s.t, 5);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", credits: { available: 2000 }, invoice: { cents: 5000 } });
    expect(customer(s).purchased).toBe(1000);
    expect(attaches()).toHaveLength(1);
  });

  it("two identical packs bought on purpose are two payments and two grants", async () => {
    const s = await setup({ plan: "operate" });
    const ids: IntentId[] = [];
    for (let i = 0; i < 2; i += 1) {
      const intentId = await pack(s);
      ids.push(intentId);
      await go(s, intentId);
      billing.payPage(s.companyId);
      await sync(s.t, s.companyId);
      await pass(s.t);
      expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    }
    expect(new Set(ids).size).toBe(2);
    expect(customer(s).purchased).toBe(2000);
    const rows = await Promise.all(ids.map((id) => row(s, id)));
    expect(new Set(rows.map((entry) => entry.invoiceId)).size).toBe(2);
  });

  it("another pack is offered only after the open one is let go, and billing is asked first", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    await go(s, intentId);
    expect(await pack(s, 480)).toBe(intentId);
    expect(await open(s)).toMatchObject([{ id: intentId, state: "page_open", canStartOver: true, resumeUrl: "https://checkout.useautumn.com/c/co_1" }]);
    // Billing can't be reached: it isn't let go on a guess.
    billing.state.outage = "server";
    await s.as.mutation(api.billingHosted.startOver, { companyId: s.companyId, intentId });
    await pass(s.t);
    expect((await row(s, intentId)).stage).toBe("payment_needed");
    billing.state.outage = "none";
    await s.as.mutation(api.billingHosted.startOver, { companyId: s.companyId, intentId });
    await pass(s.t);
    expect(await row(s, intentId)).toMatchObject({ stage: "failed", hosted: { closed: "started_over" } });
    expect(await pack(s, 480)).not.toBe(intentId);
  });

  it("starting over a purchase that was just paid finds the payment instead", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    await go(s, intentId);
    billing.payPage(s.companyId);
    await s.as.mutation(api.billingHosted.startOver, { companyId: s.companyId, intentId });
    await pass(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("a payment for another amount is never taken as this pack's", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    await go(s, intentId);
    customer(s).invoices.push({ id: "in_low", plan_ids: ["credit_pack_50"], status: "paid", total: 5, currency: "usd", created_at: Date.now(), hosted_invoice_url: null, metadata: { selestial_order: intentId } });
    await sync(s.t, s.companyId);
    expect(await row(s, intentId)).toMatchObject({ reconcile: "stuck", stage: "done" });
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "checking", paidAt: null, withSupport: true });
    expect(await events(s, "billing.hosted_total_mismatch")).toHaveLength(1);
  });

  it("a refunded pack reads refunded", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    await go(s, intentId);
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    const stripeId = customer(s).invoices[0].stripe_id!;
    await s.t.run((ctx) => ctx.db.insert("revenueEvents", { companyId: s.companyId, env: "sandbox", kind: "refund", product: "credits", ref: `refund:${stripeId}:5000`, amountCents: 5000, valueCents: 5000, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason: "refund", createdAt: Date.now() }));
    expect((await view(s, intentId)).checkout.state).toBe("refunded");
  });

  it("messaging funds: the amount entered, in dollars on the page and units in the ledger, once", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await funds(s, 7500);
    expect((await view(s, intentId)).preview!.dueNowCents).toBe(7500);
    await go(s, intentId);
    expect(attaches()[0].body).toMatchObject({ plan_id: "messaging_top_up", redirect_mode: "always", feature_quantities: [{ feature_id: "messaging_balance", quantity: 750_000 }], success_url: expect.stringContaining("tab=messaging") });
    const ledger = () => s.t.run((ctx) => ctx.db.query("messagingTopUps").collect());
    expect(await ledger()).toMatchObject([{ status: "payment_needed", cents: 7500 }]);
    // The page's address isn't kept in the ledger, where it would outlive the page.
    expect(JSON.stringify(await ledger())).not.toContain("useautumn");
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t, 1);
    expect(await ledger()).toMatchObject([{ status: "paid", amount: 750_000, cents: 7500 }]);
    expect(customer(s).messaging.purchased).toBe(750_000);
    expect(customer(s).purchased).toBe(0);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("Stripe's page paid by an Owner whose browser never came back is still found", async () => {
    const s = await setup({ plan: "operate", card: false });
    stripePage(s);
    const intentId = await pack(s);
    await go(s, intentId);
    expect(billing.state.pages[0].sessionId).toBe("cs_test_page1");
    billing.payPage(s.companyId);
    stripe.completeCheckoutSession("cs_test_page1");
    await pass(s.t, 3);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(stripe.state.calls.filter((call) => call.path.includes("checkout/sessions")).every((call) => call.method === "GET")).toBe(true);
  });

  it("a page that belongs to another Stripe customer is never used", async () => {
    const s = await setup({ plan: "operate", card: false });
    stripe.checkoutSession("cs_test_page1_secret_x", "cus_someone_else");
    stripe.completeCheckoutSession("cs_test_page1");
    const intentId = await pack(s);
    await go(s, intentId);
    await pass(s.t, 3);
    expect(await events(s, "billing.hosted_page_mismatch")).toHaveLength(1);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "checking", paidAt: null });
    expect((await view(s, intentId)).url).toBeNull();
  });
});

describe("who can do what", () => {
  it("only the Owner, only their own company, only the total they were shown", async () => {
    const s = await setup({ plan: "essentials" });
    const b = await setup({ subject: "owner-b", name: "Beta Cleaning", plan: "essentials", t: s.t });
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    expect(await refusal(manager.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" }))).toBe(NOT_ALLOWED);
    const intentId = await plan(s);
    expect(await refusal(manager.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId }))).toBe(NOT_ALLOWED);
    expect(await refusal(b.as.mutation(api.billing.confirmIntent, { companyId: b.companyId, intentId }))).toMatch(/not found/i);
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: 1 }))).toContain("Nothing was charged");
    await go(s, intentId);
    // Another company's return link says nothing, and can't be resumed or started over.
    expect(await back(b, intentId)).toBeNull();
    expect(await back(b, "not-an-id")).toBeNull();
    expect(await b.as.query(api.billing.intent, { companyId: b.companyId, intentId })).toBeNull();
    expect(await refusal(b.as.mutation(api.billingHosted.startOver, { companyId: b.companyId, intentId }))).toMatch(/not found/i);
    expect(await refusal(manager.mutation(api.billingHosted.startOver, { companyId: s.companyId, intentId }))).toBe(NOT_ALLOWED);
    expect(customer(b)).toMatchObject({ plan: "essentials", invoices: [] });
  });
});

describe("rollout and rollback", () => {
  it("off: purchases are exactly what they were", async () => {
    delete process.env.BILLING_HOSTED_CHECKOUT;
    const s = await setup({ plan: "operate" });
    const intentId = await pack(s);
    expect((await row(s, intentId)).hosted).toBeUndefined();
    await go(s, intentId);
    expect(attaches()[0].body.redirect_mode).toBe("if_required");
    expect(attaches()[0].body).not.toHaveProperty("checkout_session_params");
  });

  it("one kind on leaves the others alone", async () => {
    process.env.BILLING_HOSTED_CHECKOUT = "credits";
    const s = await setup({ plan: "essentials" });
    expect((await row(s, await pack(s))).hosted).toMatchObject({ kind: "credits" });
    expect((await row(s, await plan(s))).hosted).toBeUndefined();
    expect((await row(s, await funds(s))).hosted).toBeUndefined();
  });

  it("turned off with a page open: that purchase still finishes, and no second one starts beside it", async () => {
    const s = await setup({ plan: "essentials" });
    const intentId = await plan(s);
    await go(s, intentId);
    delete process.env.BILLING_HOSTED_CHECKOUT;
    expect(await s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "operate" })).toBe(intentId);
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    await pass(s.t);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
    expect(attaches()).toHaveLength(1);
  });

  it("automatic credit top-ups are never sent to a page", async () => {
    const s = await setup({ plan: "operate" });
    const intentId = await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((entry) => entry.companyId === s.companyId)!;
      return ctx.db.insert("billingIntents", { companyId: s.companyId, env: "sandbox", kind: "top_up", planId: "credit_pack_50", quantity: 1000, memberId: member._id, stage: "previewing", automatic: true, createdAt: Date.now(), updatedAt: Date.now() });
    });
    await s.t.action(internal.billing.runIntent, { intentId });
    await pass(s.t, 1);
    expect(attaches()[0].body.redirect_mode).toBe("if_required");
    expect(customer(s).purchased).toBe(1000);
  });

  it("the numbers to watch", async () => {
    const s = await setup({ plan: "essentials" });
    const paid = await plan(s);
    await go(s, paid);
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    const left = await pack(s);
    await go(s, left);
    await pass(s.t, 64);
    expect(await s.t.query(internal.billingHosted.monitor, { days: 1 })).toMatchObject({ started: 2, opened: 2, paid: 1, fulfilled: 1, abandoned: 1, paidNotApplied: 0, withStaff: 0, chargedEarly: 0, attemptedEarly: 0 });
  });
});

describe("terms and offers around the page", () => {
  it("moves down, cancellations and undoing them never use a page, whatever is switched on", async () => {
    const s = await setup({ plan: "expand" });
    const down = await plan(s, "operate");
    expect((await row(s, down)).hosted).toBeUndefined();
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId: down });
    await pass(s.t, 1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate", plan_schedule: "end_of_cycle", redirect_mode: "if_required" });
    expect(customer(s)).toMatchObject({ plan: "expand", scheduled: "operate", invoices: [] });
    await review(s, () => s.as.mutation(api.billing.resumePlan, { companyId: s.companyId }));
    expect(customer(s).scheduled).toBeNull();
    await review(s, () => s.as.mutation(api.billing.cancelPlan, { companyId: s.companyId }));
    expect(customer(s)).toMatchObject({ plan: "expand", canceledAt: expect.any(Number) });
    await review(s, () => s.as.mutation(api.billing.resumePlan, { companyId: s.companyId }));
    expect(customer(s).canceledAt).toBeNull();
    expect(billing.state.pages).toHaveLength(0);
  });

  it("Expand stays closed to a company that wasn't invited", async () => {
    const s = await setup({ plan: "operate" });
    expect(await refusal(s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "expand" }))).toMatch(/Expand|waitlist/i);
    expect(await s.t.run((ctx) => ctx.db.query("billingIntents").collect())).toHaveLength(0);
  });

  it("a trial already past its review when this changed still finishes on the page it was promised", async () => {
    const s = await setup();
    const intentId = await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((entry) => entry.companyId === s.companyId)!;
      return ctx.db.insert("billingIntents", { companyId: s.companyId, env: "sandbox", kind: "plan_change", planId: "operate", memberId: member._id, stage: "submitting", trialDays: 14, hosted: { kind: "first_plan", offered: "autumn_checkout" }, createdAt: Date.now(), updatedAt: Date.now() });
    });
    await s.t.action(internal.billing.runIntent, { intentId });
    await pass(s.t, 1);
    expect(attaches()[0].body).toMatchObject({ redirect_mode: "always", free_trial: { duration_length: 14, on_end: "bill" } });
    expect((await view(s, intentId)).checkout.state).toBe("page_open");
    billing.payPage(s.companyId);
    await sync(s.t, s.companyId);
    const done = await row(s, intentId);
    expect(done.fulfilledAt).toBeDefined();
    expect(done.paidAt).toBeUndefined();
    expect(await back(s, intentId)).toMatchObject({ state: "confirmed", hosted: { trialEndsAt: expect.any(Number) } });
    expect(customer(s).invoices).toEqual([]);
  });

  it("a strict start whose bank wants approval waits for it, and no page opens without it", async () => {
    const s = await setup({ card: false });
    const pm = stripe.addCard(s.customerId, { brand: "visa", last4: "3155", expMonth: 8, expYear: 2030 });
    stripe.state.platform.cardAnswers.set(pm, "authentication_required");
    customer(s).cardOnFile = true;
    await sync(s.t, s.companyId);
    const intentId = await review(s, () => s.as.mutation(api.recruiterOffer.start, { companyId: s.companyId }));
    await go(s, intentId);
    expect(await back(s, intentId)).toMatchObject({ hosted: { stage: "checking_card", authenticating: true } });
    await pass(s.t, 32);
    expect((await view(s, intentId)).stage).toBe("failed");
    expect(attaches()).toHaveLength(0);
    expect([...stripe.state.platform.holds.values()].every((hold) => hold.status === "canceled")).toBe(true);
  });

  it("opening a page, leaving it and the card check send Meta one checkout and no purchase", async () => {
    Object.assign(process.env, { META_PIXEL_ID: "1234567890123", META_CONVERSIONS_API_ACCESS_TOKEN: "x".repeat(40), META_CONVERSIONS_API_ENABLED: "1", META_TEST_EVENT_CODE: "TEST123" });
    try {
      const s = await setup();
      const intentId = await plan(s);
      await go(s, intentId);
      await sync(s.t, s.companyId);
      await pass(s.t, 64);
      const sent = await s.t.run(async (ctx) => (await ctx.db.query("metaEvents").collect()).map((event) => event.eventName));
      expect(sent.filter((name) => name === "InitiateCheckout")).toHaveLength(1);
      expect(sent.filter((name) => ["Purchase", "Subscribe", "StartTrial", "PlanUpgraded"].includes(name))).toEqual([]);
      expect(await s.t.run((ctx) => ctx.db.query("revenueEvents").collect())).toEqual([]);
    } finally {
      for (const name of ["META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN", "META_CONVERSIONS_API_ENABLED", "META_TEST_EVENT_CODE"]) delete process.env[name];
    }
  });

  it("an embedded form opened before hosted checkout was turned on still completes after it", async () => {
    delete process.env.BILLING_HOSTED_CHECKOUT;
    process.env.BILLING_CHECKOUT_FORM = "sandbox";
    try {
      const s = await setup({ plan: "operate", card: false });
      stripe.checkoutSession("cs_test_fakeform1_secret_abc123", s.customerId);
      const intentId = await pack(s);
      await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: 5000, expectedMethod: "none", payInForm: true });
      await pass(s.t, 1);
      expect((await view(s, intentId)).checkout.state).toBe("pay_form");
      process.env.BILLING_HOSTED_CHECKOUT = ALL;
      expect((await view(s, intentId)).form).not.toBeNull();
      stripe.completeCheckoutSession("cs_test_fakeform1");
      billing.payCheckout(s.companyId);
      await s.as.mutation(api.billingCheckoutForm.submitted, { companyId: s.companyId, intentId });
      await pass(s.t, 1);
      expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", hosted: null });
      expect(customer(s).purchased).toBe(1000);
    } finally {
      delete process.env.BILLING_CHECKOUT_FORM;
    }
  });
});
