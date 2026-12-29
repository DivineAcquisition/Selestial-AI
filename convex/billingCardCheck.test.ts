/**
 * @vitest-environment edge-runtime
 *
 * The $1.00 card check before every plan starts (convex/billingCardCheck.ts, the Owner's decision of December 18,
 * 2026): a card on file, a hold on it released at once, and only then is the plan attached. A declined card starts
 * nothing and charges nothing. Free starts (Recruiter Free) need the same card and hold. Autumn and Stripe are
 * stand-ins (tests/fakeAutumn.ts, tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CARD_WAIT_ENDED_WORDS, CARD_WAIT_MS, DECLINED_WORDS, STRICT_AUTHENTICATION_WORDS } from "./billingCardCheck";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Runs what is due in the next half minute only, so a purchase waiting an hour for a card is still waiting. */
async function soon(t: T) {
  for (let step = 0; step < 30; step += 1) {
    vi.advanceTimersByTime(1_000);
    await t.finishInProgressScheduledFunctions();
  }
}
const checks = (t: T) => t.run((ctx) => ctx.db.query("billingCardChecks").collect());
const holdCalls = () => stripe.state.calls.filter((call) => call.method === "POST" && call.path === "/v1/payment_intents" && call.account === null);
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

/** A self-serve company with no plan; with a card saved in Stripe unless `card` is false. */
async function owner(t: T, subject: string, card: { answer?: "insufficient_funds" | "authentication_required" } | false = {}) {
  const c = await company(t, subject, "Card Cleaning");
  const customerId = stripe.platformCustomer(c.companyId);
  const pm = card ? stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2030 }) : null;
  if (card && pm && card.answer) stripe.state.platform.cardAnswers.set(pm, card.answer);
  billing.seed(c.companyId, { plan: null, cardOnFile: !!card });
  await sync(t, c.companyId);
  return { ...c, customerId, pm };
}

async function buyOperate(t: T, c: Awaited<ReturnType<typeof owner>>, run = settle) {
  const intentId = await c.as.mutation(api.billing.startPlanChange, { companyId: c.companyId, plan: "operate" });
  await run(t);
  await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
  await run(t);
  return intentId;
}

const intentOf = (c: Awaited<ReturnType<typeof owner>>, intentId: Id<"billingIntents">) => c.as.query(api.billing.intent, { companyId: c.companyId, intentId });

describe("the $1.00 card check before a plan starts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    delete process.env.EARLY_OFFER;
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "PLAN_CARD_CHECK", "TRIAL_CARD_CHECK", "RECRUITER_FREE", "RECRUITER_CHECKOUT"]) delete process.env[name];
  });

  it("holds $1.00 on the card, releases it, and only then attaches the plan, charging the same card", async () => {
    const t = start();
    const c = await owner(t, "owner-ok");
    const intentId = await buyOperate(t, c);
    const [check] = await checks(t);
    expect(check).toMatchObject({ status: "passed", cents: 100, stripeCustomerId: c.customerId, intentId });
    const [hold] = [...stripe.state.platform.holds.values()];
    // Authorized, never captured, then released: the hold costs nothing.
    expect(hold).toMatchObject({ amount: 100, payment_method: c.pm, status: "canceled", metadata: { selestial_card_check: check._id } });
    expect(holdCalls()).toHaveLength(1);
    expect(holdCalls()[0].key).toBe(`card-check:${check._id}`);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate" });
    expect(attaches()[0].body).not.toHaveProperty("free_trial");
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "done", trialDays: null });
    const usage = await c.as.query(api.billing.planAndUsage, { companyId: c.companyId });
    expect(usage).toMatchObject({ plan: "operate", account: { cardCheck: { status: "passed", cents: 100 } } });
    // Later syncs don't check again.
    await sync(t, c.companyId);
    await settle(t);
    expect(holdCalls()).toHaveLength(1);
  });

  it("starts nothing and charges nothing when the card is declined, and tells the Owner why", async () => {
    const t = start();
    const c = await owner(t, "owner-declined", { answer: "insufficient_funds" });
    const intentId = await buyOperate(t, c);
    expect((await checks(t))[0]).toMatchObject({ status: "declined", problem: "Your card has insufficient funds." });
    expect(attaches()).toHaveLength(0);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "failed", problem: DECLINED_WORDS });
    const usage = await c.as.query(api.billing.planAndUsage, { companyId: c.companyId });
    expect(usage.plan).toBeNull();
    expect(usage.connected && usage.account?.notices.find((notice) => notice.kind === "card_check_declined")?.text).toBe(DECLINED_WORDS);
    expect(billing.customerFor(`company_${c.companyId}`).invoices).toHaveLength(0);
  });

  it("goes on with a paid plan when the bank wants the Owner to approve: the first payment asks the bank itself", async () => {
    const t = start();
    const c = await owner(t, "owner-3ds", { answer: "authentication_required" });
    await buyOperate(t, c);
    expect((await checks(t))[0]).toMatchObject({ status: "needs_authentication" });
    expect(attaches()).toHaveLength(1);
    expect((await c.as.query(api.billing.planAndUsage, { companyId: c.companyId })).plan).toBe("operate");
  });

  it("waits for a card, then checks it and starts the plan once the card is added", async () => {
    const t = start();
    const c = await owner(t, "owner-no-card", false);
    const intentId = await buyOperate(t, c, soon);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "card_needed", url: "https://checkout.stripe.test/setup", problem: expect.stringMatching(/Add a card.*\$1\.00 hold/) });
    expect(attaches()).toHaveLength(0);
    expect(holdCalls()).toHaveLength(0);
    // The Owner adds a card; the billing sync that reads it sends the purchase on.
    stripe.addCard(c.customerId, { last4: "1881", expMonth: 4, expYear: 2031 });
    billing.seed(c.companyId, { plan: null, cardOnFile: true });
    await sync(t, c.companyId);
    await soon(t);
    expect((await checks(t))[0]).toMatchObject({ status: "passed" });
    expect(attaches()).toHaveLength(1);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "done" });
    expect((await c.as.query(api.billing.planAndUsage, { companyId: c.companyId })).plan).toBe("operate");
  });

  it("closes a purchase still waiting for a card after an hour, and gives back the early-user place it held", async () => {
    process.env.EARLY_OFFER = "on";
    const t = start();
    const c = await owner(t, "owner-waits", false);
    const intentId = await buyOperate(t, c, soon);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "card_needed", offer: "early" });
    expect((await t.query(internal.earlyOffer.offerOf, { companyId: c.companyId, env: "sandbox" }))!.state).toBe("reserved");
    vi.setSystemTime(NOW + CARD_WAIT_MS + 60_000);
    await settle(t);
    expect(await intentOf(c, intentId)).toMatchObject({ stage: "failed", problem: CARD_WAIT_ENDED_WORDS });
    expect((await t.query(internal.earlyOffer.offerOf, { companyId: c.companyId, env: "sandbox" }))!.state).toBe("released");
    expect(attaches()).toHaveLength(0);
  });

  it("checks a free start too: Recruiter Free needs a card that takes the hold", async () => {
    process.env.RECRUITER_FREE = "on";
    process.env.RECRUITER_CHECKOUT = "on";
    const t = start();
    const ok = await owner(t, "owner-free");
    await ok.as.mutation(api.recruiterOffer.enter, { companyId: ok.companyId });
    const okIntent = await ok.as.mutation(api.recruiterOffer.startFree, { companyId: ok.companyId });
    await settle(t);
    // Previewed first: the Owner confirms $0 due now and the card check before anything happens.
    await ok.as.mutation(api.billing.confirmIntent, { companyId: ok.companyId, intentId: okIntent });
    await settle(t);
    expect(await intentOf(ok, okIntent)).toMatchObject({ stage: "done", offer: "recruiter_free" });
    expect((await checks(t))[0]).toMatchObject({ status: "passed", intentId: okIntent });
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_free"]);

    // A free plan has no first payment to ask the bank: a hold the bank wants approved can't start it.
    const strict = await owner(t, "owner-free-3ds", { answer: "authentication_required" });
    await strict.as.mutation(api.recruiterOffer.enter, { companyId: strict.companyId });
    const strictIntent = await strict.as.mutation(api.recruiterOffer.startFree, { companyId: strict.companyId });
    await settle(t);
    // Previewed first: the Owner confirms $0 due now and the card check before anything happens.
    await strict.as.mutation(api.billing.confirmIntent, { companyId: strict.companyId, intentId: strictIntent });
    await settle(t);
    // A new Recruiter start asks the Owner to approve the hold on the page; left unapproved, the wait ends and nothing starts.
    expect(await intentOf(strict, strictIntent)).toMatchObject({ stage: "failed", problem: STRICT_AUTHENTICATION_WORDS });
    expect(attaches()).toHaveLength(1);
  });

  it("places one hold, not two, when Stripe's answer is lost", async () => {
    const t = start();
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    const c = await owner(t, "owner-lost");
    await buyOperate(t, c);
    expect((await checks(t))[0]).toMatchObject({ status: "passed" });
    expect(stripe.state.platform.holds.size).toBe(1);
    expect(new Set(holdCalls().map((call) => call.key)).size).toBe(1);
    expect(attaches()).toHaveLength(1);
  });

  it("lets the Owner start again at once when they changed the card while Stripe's answer to the hold was lost", async () => {
    const t = start();
    stripe.state.losses.push({ path: /^POST \/v1\/payment_intents$/, when: "after" });
    const c = await owner(t, "owner-changed");
    const intentId = await c.as.mutation(api.billing.startPlanChange, { companyId: c.companyId, plan: "operate" });
    await settle(t);
    await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
    await t.finishInProgressScheduledFunctions();
    for (let i = 0; i < 5 && !holdCalls().length; i += 1) {
      vi.advanceTimersByTime(1_000);
      await t.finishInProgressScheduledFunctions();
    }
    expect(holdCalls()).toHaveLength(1);
    // Another card before the first one's answer is asked for again.
    const pm = stripe.addCard(c.customerId, { last4: "1111", expMonth: 9, expYear: 2031 });
    stripe.state.platform.customers.get(c.customerId)!.defaultPaymentMethod = pm;
    const from = Date.now();
    for (let minute = 0; minute < 10 && (await checks(t))[0]!.status === "pending"; minute += 1) {
      vi.advanceTimersByTime(60_000);
      await t.finishInProgressScheduledFunctions();
    }
    expect((await checks(t))[0]!.status).not.toBe("pending");
    expect(Date.now() - from).toBeLessThan(10 * 60_000);
  });

  it("does nothing when switched off: the plan is attached as before", async () => {
    process.env.PLAN_CARD_CHECK = "off";
    const t = start();
    const c = await owner(t, "owner-off");
    await buyOperate(t, c);
    expect(await checks(t)).toHaveLength(0);
    expect(stripe.state.platform.holds.size).toBe(0);
    expect((await c.as.query(api.billing.planAndUsage, { companyId: c.companyId })).plan).toBe("operate");
  });
});
