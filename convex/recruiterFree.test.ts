/**
 * @vitest-environment edge-runtime
 *
 * Self-serve starts (the Owner's decisions of December 10, 2026): Recruiter Free (a monthly credit cap, an upgrade at
 * the cap), and scheduled agent work refused to a company with no plan once billing is live. The Operate trial was
 * retired on December 18, 2026. The card check every plan start needs is in billingCardCheck.test.ts. Against the Autumn stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { useCardStandIn } from "../tests/cardStandIn";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentMayAct, planRequired } from "./lib/billing/access";
import { FREE_CAP_WORDS, planIdFromAutumn, monthlyCentsOf } from "./lib/billing/catalog";
import { plannedCatalog } from "../billing/catalog.plan";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const calls = (path: string) => billing.state.calls.filter((call) => call.path === path);

/** A company that signed up on its own: no plan, no booking, no card. */
async function stranger(t: T, subject: string, cardOnFile = false) {
  const owner = await company(t, subject, "Stranger Cleaning");
  billing.seed(owner.companyId, { plan: null, cardOnFile });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return owner;
}

/** Recruiter Free is previewed and confirmed like every plan: the Owner sees $0 due, the credits and the card check first. */
async function startFree(t: T, owner: { as: ReturnType<T["withIdentity"]>; companyId: Id<"companies"> }) {
  await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
  const intentId = await owner.as.mutation(api.recruiterOffer.startFree, { companyId: owner.companyId });
  await settle(t);
  await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
  await settle(t);
  return intentId;
}

describe("self-serve starts", () => {
  // A new Recruiter start needs a card the $1.00 check can read (convex/billingCardCheck.ts coveredStart).
  useCardStandIn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.RECRUITER_CHECKOUT = "on";
    process.env.RECRUITER_FREE = "on";
    process.env.OPERATE_TRIAL = "on";
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["RECRUITER_CHECKOUT", "RECRUITER_FREE", "OPERATE_TRIAL", "AGENT_PLAN_REQUIRED"]) delete process.env[name];
  });

  it("plans Recruiter Free as a priceless Recruiter plan in Autumn, read as Recruiter by the app", () => {
    const plan = plannedCatalog({ SELESTIAL_OPERATE_CREDITS: "5000" }).plans.find((row) => row.id === "recruiter_free")!;
    expect(plan).toMatchObject({ name: "Recruiter Free", group: "selestial", items: expect.arrayContaining([{ featureId: "selestial_credits", included: 150, reset: "month" }, { featureId: "agent_recruiter" }]) });
    expect(plan.monthlyCents).toBeUndefined();
    expect(planIdFromAutumn("recruiter_free")).toBe("recruiter");
    expect(monthlyCentsOf("recruiter_free")).toBe(0);
  });

  describe("Recruiter Free", () => {
    it("shows the Owner the card on file on the paywall (brand, last four, expiry only), and no one else", async () => {
      const t = start();
      const owner = await stranger(t, "owner-card", true);
      const state = await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId });
      expect(state.card).toMatchObject({ status: "valid", details: { last4: expect.any(String), expMonth: expect.any(Number), expYear: expect.any(Number) } });
      expect(Object.keys(state.card!.details!).sort()).toEqual(["brand", "expMonth", "expYear", "last4"]);
      const manager = await addMember(t, owner.as, owner.companyId, "manager-card", "manager");
      expect((await manager.query(api.recruiterOffer.state, { companyId: owner.companyId })).card).toBeNull();
    });

    it("starts with no charge (after the card check), opens Recruiter's guided setup, and only once", async () => {
      const t = start();
      const owner = await stranger(t, "owner-free");
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ freeAvailable: true, active: false, terms: { freeCredits: 150 } });
      // Undecided: taken back to Recruiter's start page, never into a workspace of locked agents or the general setup.
      await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ required: false, recruiterRequired: true, recruiter: { status: "purchase" } });
      const intentId = await startFree(t, owner);
      expect(await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId })).toMatchObject({ stage: "done", offer: "recruiter_free" });
      expect(calls("/v1/billing.attach").map((call) => call.body.plan_id)).toEqual(["recruiter_free"]);
      // Shown to the Owner first: the plan and $0 due now, before the card check and the attach.
      expect(calls("/v1/billing.preview_attach").map((call) => call.body.plan_id)).toEqual(["recruiter_free"]);
      expect(billing.customerFor(`company_${owner.companyId}`).invoices).toHaveLength(0);
      expect((await t.run((ctx) => ctx.db.get(owner.companyId)))!.plan).toBe("recruiter");
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ active: true, free: true, freeAvailable: false, processing: false, eligibility: "eligible", regular: false });
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ recruiterRequired: true, recruiter: { status: "in_progress" } });
      expect(await refusal(owner.as.mutation(api.recruiterOffer.startFree, { companyId: owner.companyId }))).toMatch(/already active/);
      const usage = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
      expect(usage).toMatchObject({ account: { free: true, credits: { granted: 150 } } });
    });

    it("stays closed until switched on, and is never offered to a company on a plan", async () => {
      const t = start();
      delete process.env.RECRUITER_FREE;
      const owner = await stranger(t, "owner-closed");
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ freeAvailable: false });
      expect(await refusal(owner.as.mutation(api.recruiterOffer.startFree, { companyId: owner.companyId }))).toMatch(/isn't available yet/);
      process.env.RECRUITER_FREE = "on";
      const full = await company(t, "owner-operate", "Full Cleaning");
      billing.seed(full.companyId, { plan: "operate" });
      await t.action(internal.billing.syncCompany, { companyId: full.companyId });
      expect(await full.as.query(api.recruiterOffer.state, { companyId: full.companyId })).toMatchObject({ freeAvailable: false });
      expect(await refusal(full.as.mutation(api.recruiterOffer.startFree, { companyId: full.companyId }))).toMatch(/included/);
    });

    it("sells no credit packs, ends at once when left, and upgrades to the $39 first month", async () => {
      const t = start();
      process.env.BILLING_TOP_UP_PACKS = "on";
      const owner = await stranger(t, "owner-upgrade", true);
      await startFree(t, owner);
      expect((await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId }))).toMatchObject({ topUps: { packs: [] } });
      expect(await refusal(owner.as.mutation(api.billing.startTopUp, { companyId: owner.companyId, credits: 185 }))).toBe(FREE_CAP_WORDS);

      // Upgrading: the introductory month still applies, as an upgrade of the same subscription.
      const intentId = await owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId });
      await settle(t);
      await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
      await settle(t);
      expect(calls("/v1/billing.attach").map((call) => call.body.plan_id)).toEqual(["recruiter_free", "recruiter_intro"]);
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ active: true, free: false, introMonth: true });

      // Another company leaves Recruiter Free: ended now, since a free plan has no cycle to end with.
      const leaver = await stranger(t, "owner-leaves");
      await startFree(t, leaver);
      const cancel = await leaver.as.mutation(api.billing.cancelPlan, { companyId: leaver.companyId });
      await settle(t);
      expect(await leaver.as.query(api.billing.intent, { companyId: leaver.companyId, intentId: cancel })).toMatchObject({ stage: "done" });
      expect(calls("/v1/billing.update").at(-1)!.body).toMatchObject({ plan_id: "recruiter_free", cancel_action: "cancel_immediately" });
      expect((await t.run((ctx) => ctx.db.get(leaver.companyId)))!.plan).toBeFalsy();
    });
  });

  describe("the retired Operate trial", () => {
    it("sends no trial with any Operate purchase, even with the old switch on: the plan is charged from day one", async () => {
      const t = start();
      delete process.env.EARLY_OFFER;
      const owner = await stranger(t, "owner-trial", true);
      expect(await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId })).toMatchObject({ operateTrialDays: null });
      const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "operate" });
      await settle(t);
      expect(await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId })).toMatchObject({ trialDays: null, preview: { dueNowCents: 34900 } });
      await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
      await settle(t);
      expect(calls("/v1/billing.attach").at(-1)!.body).toMatchObject({ plan_id: "operate" });
      expect(calls("/v1/billing.attach").at(-1)!.body.free_trial).toBeUndefined();
      const usage = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
      expect(usage).toMatchObject({ plan: "operate", operateTrialDays: null, account: { subscription: { trialEndsAt: null } } });
    });
  });

  describe("scheduled agent work and the plan", () => {
    it("refuses agent work to a company with no plan when the live rule applies, and keeps it for a plan that includes the agent", async () => {
      const t = start();
      const owner = await stranger(t, "owner-noplan");
      expect(planRequired()).toBe(false);
      process.env.AGENT_PLAN_REQUIRED = "on";
      expect(planRequired()).toBe(true);
      await t.run(async (ctx) => {
        const row = (await ctx.db.get(owner.companyId))!;
        expect(await agentMayAct(ctx, row, "dispatch")).toMatchObject({ ok: false });
        expect(await agentMayAct(ctx, row, "recruiter")).toMatchObject({ ok: false });
      });
      await startFree(t, owner);
      await t.run(async (ctx) => {
        const row = (await ctx.db.get(owner.companyId))!;
        expect(await agentMayAct(ctx, row, "recruiter")).toEqual({ ok: true });
        expect(await agentMayAct(ctx, row, "dispatch")).toMatchObject({ ok: false });
      });
    });
  });
});
