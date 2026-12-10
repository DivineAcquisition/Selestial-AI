/**
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start } from "../../tests/harness";
import type { Id } from "../_generated/dataModel";
import { REGISTRY } from "../lib/ai/registry";
import { chooseProvider, LEVEL_LIMITS, mayRun, routeFor, routeRun } from "./router";

const ENV = { AGENT_LLM_PROVIDER: "anthropic" };

describe("compute router", () => {
  it("gives routine work the economical model and a small budget", () => {
    const route = routeRun({ agent: "recruiter", trigger: { kind: "event", name: "application.received" } }, ENV);
    expect(route).toMatchObject({ level: 1, tier: "economical", model: REGISTRY.classify.primary.model, limits: LEVEL_LIMITS[1] });
  });

  it("gives a handoff and a risky event the strategic level, on the balanced model", () => {
    expect(routeRun({ agent: "recruiter", trigger: { kind: "event", name: "handoff.staffing_need" } }, ENV)).toMatchObject({ level: 3, tier: "balanced", model: REGISTRY.chat.primary.model });
    expect(routeRun({ agent: "customer-care", trigger: { kind: "event", name: "care_request.opened" } }, ENV).level).toBe(3);
    expect(routeRun({ agent: "sales", trigger: { kind: "schedule", name: "daily:sales" } }, ENV).level).toBe(2);
  });

  it("allows the deep level only where an Owner's own request allows it", () => {
    expect(routeRun({ agent: "sales", trigger: { kind: "manual", name: "owner" }, requestDeep: true }, ENV)).toMatchObject({ level: 3 });
    expect(routeRun({ agent: "sales", trigger: { kind: "manual", name: "owner" }, requestDeep: true, deepAllowed: true }, ENV)).toMatchObject({ level: 4, tier: "advanced", model: REGISTRY.reasoning.primary.model });
  });

  it("never stays above the runtime's own default limits", () => {
    for (const limits of Object.values(LEVEL_LIMITS)) {
      expect(limits.maxSteps).toBeLessThanOrEqual(12);
      expect(limits.maxCostMicros).toBeLessThanOrEqual(500_000);
      expect(limits.timeoutMs).toBeLessThanOrEqual(8 * 60_000);
    }
  });

  it("keeps a pinned model and another provider's model", () => {
    const pinned = chooseProvider({ ...ENV, AGENT_LLM_MODEL: "pinned-model" }, { agent: "sales", trigger: { kind: "event", name: "application.received" } });
    expect(pinned.env.AGENT_LLM_MODEL).toBe("pinned-model");
    expect(pinned.route.model).toBeNull();
    const mock = chooseProvider({ AGENT_LLM_PROVIDER: "mock" }, { agent: "sales", trigger: { kind: "schedule", name: "daily:sales" } });
    expect(mock.env).toEqual({ AGENT_LLM_PROVIDER: "mock" });
    const routed = chooseProvider(ENV, { agent: "sales", trigger: { kind: "schedule", name: "daily:sales" } });
    expect(routed.env.AGENT_LLM_MODEL).toBe(REGISTRY.chat.primary.model);
  });
});

describe("mayRun", () => {
  it("lets a run go on for a company on a plan, and says when credits could not be checked", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const verdict = await t.run((ctx) => mayRun(ctx, companyId, "dispatch"));
    expect(verdict.ok).toBe(true);
  });

  it("stops a run for a closed company", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { closingAt: Date.now() }));
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toMatchObject({ ok: false });
  });

  afterEach(() => vi.unstubAllEnvs());

  const account = (companyId: Id<"companies">, remaining: number) => ({
    companyId,
    env: "sandbox" as const,
    customerId: `company_${companyId}`,
    plan: "operate" as const,
    autumnPlanId: "operate",
    subscription: { pastDue: false, startedAt: 0, periodEnd: null, endsAt: null, scheduledPlan: null, scheduledAt: null },
    credits: { remaining, granted: 1000, used: 1000 - remaining, included: { granted: 1000, remaining }, purchased: { granted: 0, remaining: 0, expiresAt: null }, nextResetAt: null },
    controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } },
    alertsSent: { period: "2027-03", percents: [] },
    notices: [],
    invoices: [],
    syncedAt: 0,
  });

  it("with billing connected, refuses on an empty balance and allows with credits left", async () => {
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_test_router");
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const accountId = await t.run((ctx) => ctx.db.insert("billingAccounts", account(companyId, 0) as never));
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toMatchObject({ ok: false, why: expect.stringContaining("no credits") });
    await t.run((ctx) => ctx.db.patch(accountId, account(companyId, 250) as never));
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toEqual({ ok: true, checked: "billing" });
  });
});

describe("routing a run being created", () => {
  it("chooses the level from observable signals and says why", () => {
    const at = (signals: Parameters<typeof routeRun>[0]["signals"]) => routeRun({ agent: "sales", trigger: { kind: "manual", name: "chat" }, signals }, ENV);
    expect(at(["routine"])).toMatchObject({ level: 1 });
    expect(at(["follow_up"])).toMatchObject({ level: 2 });
    expect(at(["conflicting_context"]).why).toMatch(/records it will read disagree/);
    expect(at(["cross_agent"])).toMatchObject({ level: 3 });
    expect(at(["consequential", "routine"])).toMatchObject({ level: 3 });
    // Signals never reach Deep on their own.
    expect(at(["cross_agent", "conflicting_context", "consequential"]).level).toBe(3);
  });

  it("gives Deep only to the company's own Owner asking in person", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await addMember(t, as, companyId, "manager-a", "manager");
    const other = await company(t, "owner-b", "Beta Cleaning");
    const memberOf = (id: Id<"companies">, role: string) => t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", id)).collect()).find((row) => row.role === role)!._id);
    const ownerOf = (id: Id<"companies">) => memberOf(id, "owner");
    const owner = await ownerOf(companyId);
    const managerId = await memberOf(companyId, "manager");
    const outsider = await ownerOf(other.companyId);
    const route = (requestedBy: Id<"members">, kind: "manual" | "event" = "manual") => t.run((ctx) => routeFor(ctx, { companyId, agent: "sales", trigger: { kind, name: "chat" }, reasoning: { deep: true, requestedBy } }, ENV));

    expect(await route(owner)).toMatchObject({ level: 4, tier: "advanced", model: REGISTRY.reasoning.primary.model, why: expect.stringContaining("The Owner asked for deeper analysis.") });
    for (const requestedBy of [managerId, outsider]) {
      expect(await route(requestedBy)).toMatchObject({ level: 3, why: expect.stringContaining("only the Owner can ask") });
    }
    // An event never asks for Deep, whoever is named.
    expect((await route(owner, "event")).level).toBe(3);
    // Deep keeps the level's bounded budget.
    expect((await route(owner)).limits).toEqual(LEVEL_LIMITS[4]);
  });
});
