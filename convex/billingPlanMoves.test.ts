/**
 * @vitest-environment edge-runtime
 *
 * Moving to a smaller plan at renewal (lib/billing/planMoves.ts), against the stand-ins for Autumn and Stripe: synthetic
 * companies, nothing reaches a network. A move down never charges, never ends access early and never becomes a purchase.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, staffWith, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { switchDue } from "./earlyOffer";
import { NOT_ALLOWED } from "./lib/errors";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 30_000 });
let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

type Seed = Parameters<typeof billing.seed>[1];
async function on(plan: Seed["plan"], over: Seed = {}) {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const customerId = stripe.platformCustomer(owner.companyId);
  stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 });
  billing.seed(owner.companyId, { plan, grant: 1000, stripeId: customerId, periodEnd: NOW + 15 * 86_400_000, ...over });
  await sync(t, owner.companyId);
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof on>>;
const customer = (s: S) => billing.customerFor(`company_${s.companyId}`);
const page = async (s: S) => {
  const view = await s.as.query(api.billing.planAndUsage, { companyId: s.companyId });
  if (!view.connected) throw new Error("not connected");
  return view;
};
const ask = async (s: S, plan: "essentials" | "operate" | "expand" | "recruiter") => {
  const intentId = await s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan });
  await settle(s.t);
  return intentId;
};
const view = async (s: S, intentId: Id<"billingIntents">) => (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;
const confirm = async (s: S, intentId: Id<"billingIntents">) => {
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: 0 });
  await settle(s.t);
};

describe("moving to a smaller plan", () => {
  beforeEach(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_only_key", STRIPE_PUBLISHABLE_KEY: "pk_test_only_key", RECRUITER_CHECKOUT: "on", BILLING_HOSTED_CHECKOUT: "first_plan,recruiter_start,upgrade,credits,messaging" });
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "RECRUITER_CHECKOUT", "BILLING_HOSTED_CHECKOUT"]) delete process.env[name];
  });
  /** Launch as production has it: open to everyone. */
  const launchPublic = async (s: S) => {
    await staffWith(s.t, { subject: "staff-1", email: "staff-1@example.com", name: "Ops" }, []);
    await s.t.run(async (ctx) => void (await ctx.db.insert("planReleases", { plan: "essentials", state: "public", changedAt: NOW, changedBy: (await ctx.db.query("staff").first())!._id, reason: "test", firstPublicAt: NOW })));
  };

  it("offers each smaller plan at renewal and each larger one now, and nothing that isn't open", async () => {
    const s = await on("operate");
    expect((await page(s)).moves).toEqual([{ plan: "recruiter", when: "renewal" }]);
    await launchPublic(s);
    const shown = await page(s);
    expect(shown.moves).toEqual([{ plan: "essentials", when: "renewal" }, { plan: "recruiter", when: "renewal" }]);
    expect(shown.moveDownBlocked).toBeNull();
    // The cards show the plans it can move to, Recruiter included, which can't be bought from here.
    expect(shown.catalog.plans.map((plan) => [plan.id, plan.onSale])).toEqual([["essentials", true], ["operate", true], ["recruiter", false]]);
    delete process.env.RECRUITER_CHECKOUT;
    expect((await page(s)).moves).toEqual([{ plan: "essentials", when: "renewal" }]);
  });

  it.each([["essentials", 14_900], ["recruiter", 4_900]] as const)("Operate to %s: nothing today, the plan kept to the end of the period, then the smaller one at its price", async (to, cents) => {
    const s = await on("operate");
    await launchPublic(s);
    const intentId = await ask(s, to);
    const shown = await view(s, intentId);
    expect(shown).toMatchObject({ atRenewal: true, stage: "awaiting_confirmation", offer: null, preview: { dueNowCents: 0, nextCycleCents: cents, effectiveAt: customer(s).periodEnd } });
    expect(shown.checkout.hosted).toBeNull();
    await confirm(s, intentId);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: to, plan_schedule: "end_of_cycle", redirect_mode: "if_required" });
    // No card check, no page, no charge, and the plan is still Operate.
    expect(stripe.state.platform.holds.size).toBe(0);
    expect(billing.state.pages).toHaveLength(0);
    expect(customer(s)).toMatchObject({ plan: "operate", scheduled: to, invoices: [] });
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", planActive: true });
    expect((await page(s)).moveDownBlocked).toMatch(/already scheduled/);
    billing.renew(s.companyId);
    await sync(s.t, s.companyId);
    expect((await page(s)).account!.plan).toBe(to);
    expect(customer(s).invoices).toHaveLength(1);
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
  });

  it("can be undone before the renewal, and an undone change is not left looking like an open purchase", async () => {
    const s = await on("operate");
    const intentId = await ask(s, "recruiter");
    await confirm(s, intentId);
    await s.as.mutation(api.billing.resumePlan, { companyId: s.companyId });
    await settle(s.t);
    expect(customer(s)).toMatchObject({ plan: "operate", scheduled: null, invoices: [] });
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
    expect((await page(s)).moveDownBlocked).toBeNull();
  });

  it("never becomes a purchase: a plan that ended after the review, or as it is sent, schedules and charges nothing", async () => {
    const s = await on("operate");
    const first = await ask(s, "recruiter");
    billing.seed(s.companyId, { plan: null });
    // Ended, and Selestial doesn't know yet: it is read from billing before anything is sent.
    await confirm(s, first);
    expect(await view(s, first)).toMatchObject({ stage: "failed", problem: expect.stringContaining("nothing was charged") });
    // Ended, and known: refused at the button.
    const b = await on("operate");
    const second = await ask(b, "recruiter");
    billing.seed(b.companyId, { plan: null });
    await sync(b.t, b.companyId);
    expect(await refusal(b.as.mutation(api.billing.confirmIntent, { companyId: b.companyId, intentId: second }))).toMatch(/no active plan/);
    expect(attaches()).toHaveLength(0);
    expect(stripe.state.platform.holds.size).toBe(0);
  });

  it.each([
    ["set to end", { canceledAt: NOW }, /Reactivate it first/],
    ["already changing", { scheduled: "recruiter" }, /already scheduled/],
    ["unpaid", { pastDue: true }, /didn't go through/],
    ["on trial", { trialEndsAt: NOW + 86_400_000 }, /free trial ends/],
  ] as const)("waits when the plan is %s, and says why", async (_name, over, words) => {
    const s = await on("operate", over as Seed);
    expect((await page(s)).moveDownBlocked).toMatch(words);
    expect(await refusal(s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "recruiter" }))).toMatch(words);
    expect(attaches()).toHaveLength(0);
  });

  it("isn't offered on a free or complimentary plan", async () => {
    for (const plan of ["operate_founding_partner", "recruiter_free"] as const) {
      const s = await on(plan);
      expect((await page(s)).moves.filter((move) => move.when === "renewal")).toEqual([]);
      if (plan === "operate_founding_partner") expect(await refusal(s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "recruiter" }))).toMatch(/no charge/);
    }
  });

  it("Recruiter here is only a move down: never a first plan or an upgrade from Recruiter Free", async () => {
    for (const plan of [null, "recruiter_free"] as const) {
      const s = await on(plan);
      expect(await refusal(s.as.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "recruiter" }))).toMatch(/its own page/);
    }
    const s = await on("operate");
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    expect(await refusal(manager.mutation(api.billing.startPlanChange, { companyId: s.companyId, plan: "recruiter" }))).toBe(NOT_ALLOWED);
  });

  it("says what is lost, the early-user price included, and doesn't trap the Owner in Recruiter's setup afterwards", async () => {
    const s = await on("operate_early");
    const effects = (await s.as.query(api.billing.planChangeEffects, { companyId: s.companyId, plan: "recruiter" }))!;
    expect(effects).toMatchObject({ toName: "Recruiter", givesUpEarlyPrice: true, readOnlyRecords: true });
    expect(effects.lines[0]).toMatch(/view and export, but you can't add or change/);
    expect(effects.agents.length).toBeGreaterThan(3);
    await confirm(s, await ask(s, "recruiter"));
    billing.renew(s.companyId);
    await sync(s.t, s.companyId);
    expect(await s.as.query(api.setup.state, { companyId: s.companyId })).toMatchObject({ recruiterRequired: false });
    const early = await s.t.run((ctx) => ctx.db.query("earlyOffers").first());
    expect(early!.state).toBe("ended");
  });

  it("the month-12 price move never replaces a smaller plan the Owner scheduled", () => {
    const row = { state: "claimed", offerEndsAt: NOW } as Parameters<typeof switchDue>[0];
    const account = (scheduledPlan: string | null) => ({ autumnPlanId: "operate_early", subscription: { endsAt: null, periodEnd: NOW + 1, scheduledPlan } }) as unknown as Parameters<typeof switchDue>[1];
    expect(switchDue(row, account(null), NOW)).toBe(true);
    expect(switchDue(row, account("essentials"), NOW)).toBe(false);
    expect(switchDue(row, account("recruiter"), NOW)).toBe(false);
  });
});
