/**
 * @vitest-environment edge-runtime
 *
 * Self-serve starts (the Owner's decisions of December 10, 2026): Recruiter Free (no card, a monthly credit cap, an
 * upgrade at the cap), the card-required 14-day Operate trial, and scheduled agent work refused to a company with no
 * plan once billing is live. Against the Autumn stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentMayAct, planRequired } from "./lib/billing/access";
import { FREE_CAP_WORDS, planIdFromAutumn, monthlyCentsOf } from "./lib/billing/catalog";
import { plannedCatalog } from "../billing/catalog.plan";

const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const calls = (path: string) => billing.state.calls.filter((call) => call.path === path);

/** A company that signed up on its own: no plan, no booking, no card. */
async function stranger(t: T, subject: string, cardOnFile = false) {
  const owner = await company(t, subject, "Stranger Cleaning");
  billing.seed(owner.companyId, { plan: null, cardOnFile });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return owner;
}

async function startFree(t: T, owner: { as: ReturnType<T["withIdentity"]>; companyId: Id<"companies"> }) {
  await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
  const intentId = await owner.as.mutation(api.recruiterOffer.startFree, { companyId: owner.companyId });
  await settle(t);
  return intentId;
}

describe("self-serve starts", () => {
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
    it("starts with no card and no charge, opens Recruiter's guided setup, and only once", async () => {
      const t = start();
      const owner = await stranger(t, "owner-free");
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ freeAvailable: true, active: false, terms: { freeCredits: 150 } });
      // Undecided: taken back to Recruiter's start page, never into a workspace of locked agents or the general setup.
      await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ required: false, recruiterRequired: true, recruiter: { status: "purchase" } });
      const intentId = await startFree(t, owner);
      expect(await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId })).toMatchObject({ stage: "done", offer: "recruiter_free" });
      expect(calls("/v1/billing.attach").map((call) => call.body.plan_id)).toEqual(["recruiter_free"]);
      expect(calls("/v1/billing.preview_attach")).toHaveLength(0);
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

    it("sells no credit packs, ends at once when left, and upgrades to the $29 first month", async () => {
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

  describe("the 14-day Operate trial", () => {
    it("sends a card-required trial with a first Operate purchase, charges nothing today, and shows when it ends", async () => {
      const t = start();
      delete process.env.EARLY_OFFER;
      const owner = await stranger(t, "owner-trial", true);
      expect(await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId })).toMatchObject({ operateTrialDays: 14 });
      const intentId = await owner.as.mutation(api.billing.startPlanChange, { companyId: owner.companyId, plan: "operate" });
      await settle(t);
      expect(await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId })).toMatchObject({ trialDays: 14, preview: { dueNowCents: 0 } });
      await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
      await settle(t);
      expect(calls("/v1/billing.attach").at(-1)!.body).toMatchObject({ plan_id: "operate", free_trial: { duration_length: 14, duration_type: "day", card_required: true, on_end: "bill" } });
      const usage = await owner.as.query(api.billing.planAndUsage, { companyId: owner.companyId });
      expect(usage).toMatchObject({ plan: "operate", operateTrialDays: null, account: { subscription: { trialEndsAt: expect.any(Number) } } });
      expect(Math.abs(usage.connected && usage.account ? usage.account.subscription.trialEndsAt! - (NOW + 14 * DAY) : DAY)).toBeLessThan(60_000);
      expect(billing.customerFor(`company_${owner.companyId}`).invoices).toHaveLength(0);
    });

    it("is once per company: none after a paid full plan, none while switched off, and not with the early-user price", async () => {
      const t = start();
      delete process.env.EARLY_OFFER;
      const before = await company(t, "owner-before", "Before Cleaning");
      billing.seed(before.companyId, { plan: null, invoices: [{ id: "inv_old", plan_ids: ["operate"], status: "paid", total: 299, currency: "usd", created_at: NOW - 90 * DAY, hosted_invoice_url: null }] });
      await t.action(internal.billing.syncCompany, { companyId: before.companyId });
      expect(await before.as.query(api.billing.planAndUsage, { companyId: before.companyId })).toMatchObject({ operateTrialDays: null });
      const intentId = await before.as.mutation(api.billing.startPlanChange, { companyId: before.companyId, plan: "operate" });
      await settle(t);
      expect(await before.as.query(api.billing.intent, { companyId: before.companyId, intentId })).toMatchObject({ trialDays: null, preview: { dueNowCents: 29900 } });

      delete process.env.OPERATE_TRIAL;
      const off = await stranger(t, "owner-off", true);
      expect(await off.as.query(api.billing.planAndUsage, { companyId: off.companyId })).toMatchObject({ operateTrialDays: null });

      process.env.OPERATE_TRIAL = "on";
      process.env.EARLY_OFFER = "on";
      const early = await stranger(t, "owner-early", true);
      const earlyIntent = await early.as.mutation(api.billing.startPlanChange, { companyId: early.companyId, plan: "operate" });
      await settle(t);
      expect(await early.as.query(api.billing.intent, { companyId: early.companyId, intentId: earlyIntent })).toMatchObject({ offer: "early", trialDays: null });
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
