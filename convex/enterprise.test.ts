/**
 * @vitest-environment edge-runtime
 *
 * Enterprise contracts (convex/enterprise.ts, lib/billing/enterprise.ts), against the stand-in for Autumn: staff admins
 * write and offer the terms, which makes the company's own Autumn plan; the Owner accepts and confirms the exact charge;
 * billing sync makes the contract active; access is every released agent with the contract's limits; ending it cancels
 * the subscription and leaves the company with no plan.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { plannedCatalog } from "../billing/catalog.plan";
import { addMember, company, loseJob, NOW, person, refusal, start, staffWith, sweepAfter, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED } from "./lib/errors";
import { AGENT_IDS, agentReleased } from "./lib/billing/catalog";

const ADMIN = { subject: "staff-admin", email: "staff-admin@example.com", name: "Staff Admin" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const DAY = 86_400_000;

const TERMS = { monthlyCents: 1_250_00, includedCredits: 40_000, limits: { office_users: 40, active_cleaners: 300, locations: 6, objectives: 60 }, startsAt: NOW, note: "Signed order form in the shared drive." };

async function setup() {
  const t = start();
  await staffWith(t, ADMIN, ["billing.adjust"]);
  const admin = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
  const owner = await company(t, "owner-e", "Evergreen Facility Services");
  billing.seed(owner.companyId, { plan: "operate" });
  await sync(t, owner.companyId);
  return { t, admin, ...owner };
}

async function offered(s: Awaited<ReturnType<typeof setup>>) {
  const contractId = await s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS });
  await s.admin.mutation(api.enterprise.offer, { contractId });
  await settle(s.t);
  return contractId;
}

async function accepted(s: Awaited<ReturnType<typeof setup>>) {
  const contractId = await offered(s);
  const intentId = await s.as.mutation(api.billing.acceptEnterprise, { companyId: s.companyId });
  await settle(s.t);
  const intent = await s.as.query(api.billing.intent, { companyId: s.companyId, intentId });
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
  await settle(s.t);
  return { contractId, intent };
}

const contractOf = (t: T, id: Id<"enterpriseContracts">) => t.run((ctx) => ctx.db.get(id));

describe("Enterprise contracts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it.each([["soon", 25, "offered", 1], ["a day later", 25 * 60, "draft", 0]] as const)("an offer whose job was lost, found %s (%i minutes), ends as %s", async (_name, minutes, state, plans) => {
    const s = await setup();
    const contractId = await s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS });
    await s.admin.mutation(api.enterprise.offer, { contractId });
    await loseJob(s.t, "enterprise:createInAutumn");
    const made = () => billing.state.calls.filter((call) => call.path === "/v1/plans.create").length;
    const before = made();
    await sweepAfter(s.t, minutes * 60_000);
    expect((await contractOf(s.t, contractId))!.state).toBe(state);
    expect(made() - before).toBe(plans);
    // One that never finished can be offered again.
    if (state === "draft") await s.admin.mutation(api.enterprise.offer, { contractId });
  });

  it("are written by staff admins only, never below Expand", async () => {
    const s = await setup();
    expect(await refusal(s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS, limits: { ...TERMS.limits, active_cleaners: 74 } }))).toBe("Enterprise allows at least Expand's 75 active cleaners.");
    expect(await refusal(s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS, limits: { ...TERMS.limits, objectives: 29 } }))).toBe("Enterprise allows at least Expand's 30 running objectives.");
    expect(await refusal(s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS, endsAt: NOW + 1000 }))).toBe("The end date must be at least a day after the start.");
    // The company's own people can't write one.
    expect(await refusal(s.as.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS }))).not.toBeNull();
    // Staff who aren't admins can't either.
    await s.t.run((ctx) => ctx.db.insert("staff", { userId: "staff-support", email: "support@example.com", name: "Support", role: "support", status: "active", addedAt: NOW, addedBy: "console", capabilities: ["billing.adjust"] }));
    const support = s.t.withIdentity(person("staff-support", { email: "support@example.com", name: "Support" }));
    expect(await refusal(support.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS }))).toBe(NOT_ALLOWED);

    const id = await s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS });
    expect(await contractOf(s.t, id)).toMatchObject({ state: "draft", monthlyCents: 1_250_00, limits: TERMS.limits });
    expect(await refusal(s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS }))).toBe("This company already has a draft. Change it instead.");
  });

  it("offers the company's own Autumn plan at the negotiated price, with every agent and the contract's credits, and charges nothing", async () => {
    const s = await setup();
    const contractId = await offered(s);
    const contract = (await contractOf(s.t, contractId))!;
    expect(contract.state).toBe("offered");
    expect(contract.autumnPlanId).toMatch(/^enterprise_[a-z0-9]+_[a-z0-9]+$/);
    const made = billing.state.createdPlans.at(-1) as { plan_id: string; group: string; price: { amount: number; interval: string }; items: { feature_id: string; included?: number }[] };
    expect(made).toMatchObject({ plan_id: contract.autumnPlanId, group: "selestial", price: { amount: 1250, interval: "month" } });
    expect(made.items).toContainEqual({ feature_id: "selestial_credits", included: 40_000, reset: { interval: "month" } });
    for (const agent of AGENT_IDS) expect(made.items).toContainEqual({ feature_id: `agent_${agent.replace(/-/g, "_")}` });
    // Only features the reviewed catalog has: Autumn refuses a plan that names any other. The commercial features are Selestial's own.
    const known = plannedCatalog({ SELESTIAL_OPERATE_CREDITS: "5000" }).features.map((feature) => feature.id);
    expect(known.filter((id) => id.startsWith("feature_commercial"))).toEqual([]);
    for (const item of made.items) expect(known).toContain(item.feature_id);
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.attach")).toBe(false);
    // The Owner sees the offer; nothing has changed yet.
    expect(await s.as.query(api.enterprise.mine, { companyId: s.companyId })).toMatchObject({ active: null, offer: { monthlyCents: 1_250_00, includedCredits: 40_000, open: true } });
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan)).toBe("operate");
  });

  it("starts once the Owner confirms the exact charge and Autumn reports it: every released agent, the contract's limits", async () => {
    const s = await setup();
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    expect(await refusal(manager.mutation(api.billing.acceptEnterprise, { companyId: s.companyId }))).toBe(NOT_ALLOWED);
    const { contractId, intent } = await accepted(s);
    expect(intent?.terms).toMatchObject({ planName: "Enterprise", regularMonthlyCents: 1_250_00, includedCredits: 40_000 });
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "active" });
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan)).toBe("expand");
    const entitlements = await s.as.query(api.billing.entitlements, { companyId: s.companyId });
    for (const row of entitlements.agents) if (agentReleased(row.agent as never)) expect(row.state === "included" || row.state === "awaiting_setup").toBe(true);
    const staffView = await s.admin.query(api.staffAccess.effectiveAccess, { companyId: s.companyId });
    expect(staffView?.limits.rows.find((row) => row.resource === "active_cleaners")).toMatchObject({ limit: 300 });
    expect(staffView?.limits).toMatchObject({ enterprise: true, objectives: { limit: 60 } });
    // A cleaner beyond Expand's 75 fits the contract.
    for (let i = 0; i < 76; i += 1) await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name: `Cleaner ${i}`, engagement: "contractor" });
  });

  it("ends when staff end it: cancelled in Autumn, and the company has no plan", async () => {
    const s = await setup();
    const { contractId } = await accepted(s);
    expect(await refusal(s.admin.mutation(api.enterprise.end, { contractId, reason: "short" }))).toMatch(/Say why/);
    await s.admin.mutation(api.enterprise.end, { contractId, reason: "The customer ended the contract in writing." });
    await settle(s.t);
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "ended", endReason: "staff" });
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.update" && call.body.cancel_action === "cancel_immediately")).toBe(true);
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan ?? null)).toBeNull();
  });

  it("ends on its end date", async () => {
    const s = await setup();
    // A contract with an end date leaves a wake-up at that date, so time moves forward step by step here, not all at once.
    const step = async (ms: number) => {
      for (let i = 0; i < 12; i++) {
        vi.advanceTimersByTime(ms);
        await s.t.finishInProgressScheduledFunctions();
      }
    };
    const contractId = await s.admin.mutation(api.enterprise.saveDraft, { companyId: s.companyId, ...TERMS, endsAt: NOW + 30 * DAY });
    await s.admin.mutation(api.enterprise.offer, { contractId });
    await step(1000);
    const intentId = await s.as.mutation(api.billing.acceptEnterprise, { companyId: s.companyId });
    await step(1000);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
    await step(1000);
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "active" });
    await step(DAY);
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "active" });
    await step(2 * DAY);
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "ended", endReason: "end_date" });
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan ?? null)).toBeNull();
  });

  it("can't be bought once staff withdrew the offer", async () => {
    const s = await setup();
    const contractId = await offered(s);
    const intentId = await s.as.mutation(api.billing.acceptEnterprise, { companyId: s.companyId });
    await settle(s.t);
    await s.admin.mutation(api.enterprise.end, { contractId, reason: "Terms were renegotiated before signing." });
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId }))).toBe("This Enterprise offer is no longer open. Nothing was charged.");
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.attach")).toBe(false);
  });

  it("starts when the Owner's payment was already on its way as staff ended the offer, says so, and ends for good the next time", async () => {
    const s = await setup();
    const contractId = await offered(s);
    const intentId = await s.as.mutation(api.billing.acceptEnterprise, { companyId: s.companyId });
    await settle(s.t);
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId });
    await s.admin.mutation(api.enterprise.end, { contractId, reason: "Terms were renegotiated before signing." });
    await settle(s.t);
    // They paid, so they are never left with a charge and no plan.
    const paid = (await contractOf(s.t, contractId))!;
    expect(paid).toMatchObject({ state: "active", problem: expect.stringMatching(/just as it was ended/) });
    expect(paid.endReason).toBeUndefined();
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan)).toBe("expand");

    await s.admin.mutation(api.enterprise.end, { contractId, reason: "Terms were renegotiated before signing." });
    await settle(s.t);
    await sync(s.t, s.companyId);
    expect(await contractOf(s.t, contractId)).toMatchObject({ state: "ended", endReason: "staff" });
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.update" && call.body.cancel_action === "cancel_immediately")).toHaveLength(1);
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))?.plan ?? null)).toBeNull();
  });
});
