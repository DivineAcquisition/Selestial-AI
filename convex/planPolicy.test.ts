/**
 * @vitest-environment edge-runtime
 *
 * The plan policy every screen and server check reads (docs/billing/plan-access-matrix.md): what each agent is on each plan,
 * where an excluded agent can be reached (the cheapest plan anyone can buy today, or a waitlist with no price), what a
 * company with no verified plan gets when a plan is required (nothing), Prospector on Operate and Expand, and which
 * operations a plan decides. The expected outcomes are written out by hand, not read from the catalog, so a catalog
 * mistake fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { operationVerdict, OPERATIONS } from "./lib/billing/access";
import { companyIncludesAgent, releaseAgentForTests, resetAgentReleasesForTests, type AgentId, type PlanId } from "./lib/billing/catalog";
import { agentAccessFor, entitlementsOf, upgradeTargetFor, type AgentState, type Releases } from "./lib/billing/entitlements";
import { planOutbound } from "./lib/messagingBilling/ledger";

const LAUNCHED: Releases = { essentials: "public", operate: "public", expand: "waitlist", enterprise: "waitlist" };
const BEFORE_LAUNCH: Releases = { essentials: "internal_testing", operate: "public", expand: "waitlist", enterprise: "waitlist" };

type Row = Partial<Record<AgentId, AgentState>>;
/**
 * Each plan's answer for every agent, with Launch on sale and Expand waitlisted (December 14, 2026). Prospector is released on
 * Operate and Expand (December 18, 2026), and Quality joined Operate (the Owner's decision of December 19, 2026).
 */
const EXPECTED: Record<PlanId, Row> = {
  recruiter: { recruiter: "included", sales: "upgrade", dispatch: "upgrade", retention: "upgrade", "customer-care": "upgrade", marketing: "upgrade", quality: "upgrade", prospector: "upgrade" },
  essentials: { recruiter: "included", sales: "included", dispatch: "included", retention: "upgrade", "customer-care": "upgrade", marketing: "upgrade", quality: "upgrade", prospector: "upgrade" },
  operate: { recruiter: "included", sales: "included", dispatch: "included", retention: "included", "customer-care": "included", marketing: "included", quality: "included", prospector: "included" },
  expand: { recruiter: "included", sales: "included", dispatch: "included", retention: "included", "customer-care": "included", marketing: "included", quality: "included", prospector: "included" },
};
/** The plan named for each "upgrade" or "waitlist" answer, by hand. */
const TARGET: Partial<Record<AgentId, string>> = { sales: "essentials", dispatch: "essentials", retention: "operate", "customer-care": "operate", marketing: "operate", quality: "operate", prospector: "operate" };

describe("what each agent is on each plan", () => {
  for (const plan of Object.keys(EXPECTED) as PlanId[]) {
    it(`on ${plan}`, () => {
      for (const [agent, state] of Object.entries(EXPECTED[plan]) as [AgentId, AgentState][]) {
        const access = agentAccessFor({ plan }, agent, true, { releases: LAUNCHED });
        expect(access.state, `${agent} on ${plan}`).toBe(state);
        expect(access.executable, `${agent} on ${plan}`).toBe(state === "included");
        if (state === "upgrade" || state === "waitlist") expect(access.plan?.id, `${agent} on ${plan}`).toBe(TARGET[agent]);
        else expect(access.plan).toBeNull();
      }
    });
  }

  it("names the cheapest plan anyone can buy: Launch for Dispatch, Operate for Retention", () => {
    expect(upgradeTargetFor("dispatch", LAUNCHED)).toEqual({ kind: "upgrade", plan: "essentials" });
    expect(upgradeTargetFor("retention", LAUNCHED)).toEqual({ kind: "upgrade", plan: "operate" });
    // Before Launch was public, Dispatch was reached through Operate: never a plan checkout would refuse.
    expect(upgradeTargetFor("dispatch", BEFORE_LAUNCH)).toEqual({ kind: "upgrade", plan: "operate" });
    expect(agentAccessFor({ plan: "recruiter" }, "dispatch", true, { releases: LAUNCHED }).plan).toEqual({ id: "essentials", name: "Launch", monthlyCents: 149_00 });
  });

  it("sends a waitlisted plan with no price, and Expand's internal price never leaves the server", () => {
    // No released agent is waitlist-only today, so the waitlist is exercised by taking Operate off sale.
    const access = agentAccessFor({ plan: "essentials" }, "quality", true, { releases: { ...LAUNCHED, operate: "waitlist" } });
    expect(access).toMatchObject({ state: "waitlist", executable: false, plan: { id: "operate", name: "Operate", monthlyCents: null } });
    const everything = JSON.stringify(entitlementsOf({ plan: "essentials" }, {}, { releases: LAUNCHED }));
    expect(everything).not.toContain("49900");
    expect(everything).not.toContain("499");
  });

  it("opens Expand's agents by plan once Expand is public, never by price", () => {
    const noOperate = { ...LAUNCHED, operate: "retired" } as Releases;
    expect(agentAccessFor({ plan: "essentials" }, "quality", true, { releases: noOperate }).state).toBe("waitlist");
    expect(agentAccessFor({ plan: "essentials" }, "quality", true, { releases: { ...noOperate, expand: "public" } }).plan?.id).toBe("expand");
    expect(agentAccessFor({ plan: "essentials" }, "quality", true, { releases: { ...noOperate, expand: "retired" } }).state).toBe("unavailable");
  });

  it("gives no plan nothing where a plan is required, and keeps local development open", () => {
    const required = entitlementsOf({ plan: undefined }, {}, { releases: LAUNCHED, noPlan: "needs_plan" });
    expect(required.needsPlan).toBe(true);
    for (const row of required.agents) expect(row.state === "needs_plan" || row.state === "not_released", row.agent).toBe(true);
    expect(required.agents.some((row) => row.executable)).toBe(false);
    const local = entitlementsOf({ plan: undefined }, {}, { releases: LAUNCHED, noPlan: "open" });
    expect(local.needsPlan).toBe(false);
    expect(local.agents.find((row) => row.agent === "sales")?.state).toBe("open");
  });

  it("never reads an unknown plan id as a plan", () => {
    const access = agentAccessFor({ plan: "operate_early_v9" as never }, "retention", true, { releases: LAUNCHED, noPlan: "needs_plan" });
    expect(access.state).toBe("needs_plan");
  });
});

describe("operations", () => {
  it("leaves viewing and exporting open on every plan, and holds every other operation to the plan", () => {
    for (const operation of OPERATIONS) {
      const verdict = operationVerdict({ plan: "essentials" }, { agent: "retention" }, operation);
      expect(verdict.ok, operation).toBe(operation === "view" || operation === "export");
      expect(operationVerdict({ plan: "operate" }, { agent: "retention" }, operation).ok, operation).toBe(true);
    }
    expect(operationVerdict({ plan: "essentials" }, { feature: "creative_studio" }, "execute").ok).toBe(false);
    expect(operationVerdict({ plan: "operate" }, { feature: "creative_studio" }, "execute").ok).toBe(true);
    expect(operationVerdict({ plan: "expand" }, { agent: "prospector" }, "execute").ok).toBe(true);
    // An unreleased agent is refused on every plan, whatever is paid.
    releaseAgentForTests("prospector", false);
    expect(operationVerdict({ plan: "expand" }, { agent: "prospector" }, "execute").ok).toBe(false);
    resetAgentReleasesForTests();
  });
});

describe("Prospector", () => {
  afterEach(() => resetAgentReleasesForTests());

  it("is on Operate and Expand, never Launch or Recruiter, with no grant recorded (the Owner's decision of December 18, 2026)", async () => {
    expect(companyIncludesAgent("operate", [], "prospector")).toBe(true);
    expect(companyIncludesAgent("expand", [], "prospector")).toBe(true);
    expect(companyIncludesAgent("essentials", [], "prospector")).toBe(false);
    expect(companyIncludesAgent("recruiter", [], "prospector")).toBe(false);
    expect(agentAccessFor({ plan: "operate" }, "prospector", true, { releases: LAUNCHED })).toMatchObject({ state: "included", executable: true });
    // Launch reaches it through Operate, the cheapest plan on sale; Expand's internal price is never named.
    expect(agentAccessFor({ plan: "essentials" }, "prospector", true, { releases: LAUNCHED })).toMatchObject({ state: "upgrade", plan: { id: "operate" } });
    // Access comes from the plan itself: an Operate subscription synced records no agent grant.
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "operate", grant: 1000, startedAt: 1 });
    await t.action(internal.billing.syncCompany, { companyId });
    expect((await t.run((ctx) => ctx.db.get(companyId)))?.agentBonuses ?? []).toEqual([]);
  });

  it("opens nothing on any plan while unreleased", () => {
    releaseAgentForTests("prospector", false);
    for (const plan of ["recruiter", "essentials", "operate", "expand"] as const) expect(agentAccessFor({ plan }, "prospector", true, { releases: LAUNCHED }).state).toBe("not_released");
  });
});

describe("the entitlement answer every screen reads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
  const STAFF = { subject: "staff-1", email: "ops@selestial.test", name: "Ops" };

  async function launchPublic(t: T) {
    await staffWith(t, STAFF, ["billing.adjust"]);
    await t.mutation(internal.subscriptions.setReleaseAsOperator, { plan: "essentials", state: "public", reason: "Launch checked end to end.", checkoutVerified: true, staffEmail: STAFF.email });
  }

  it("names Launch for a Recruiter company's Dispatch once Launch is public, and Operate for Retention", async () => {
    const t = start();
    const { companyId, as } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "recruiter", grant: 300 });
    await sync(t, companyId);
    const before = await as.query(api.billing.entitlements, { companyId });
    expect(before.agents.find((row) => row.agent === "dispatch")?.plan?.id).toBe("operate");
    await launchPublic(t);
    const after = await as.query(api.billing.entitlements, { companyId });
    expect(after.agents.find((row) => row.agent === "dispatch")).toMatchObject({ state: "upgrade", plan: { id: "essentials", name: "Launch", monthlyCents: 149_00 } });
    expect(after.agents.find((row) => row.agent === "retention")).toMatchObject({ state: "upgrade", plan: { id: "operate" } });
    expect(after.agents.find((row) => row.agent === "quality")).toMatchObject({ state: "upgrade", plan: { id: "operate" } });
    expect(JSON.stringify(after)).not.toContain("49900");
  });

  it("shows nothing as included for a company with no plan where a plan is required", async () => {
    vi.stubEnv("AGENT_PLAN_REQUIRED", "on");
    const t = start();
    const { companyId, as } = await company(t, "owner-a", "Alpha Cleaning");
    const answer = await as.query(api.billing.entitlements, { companyId });
    expect(answer.needsPlan).toBe(true);
    expect(answer.agents.filter((row) => row.executable)).toEqual([]);
  });

  it("names the cheapest full plan on the Recruiter plan's records notice", async () => {
    const t = start();
    const { companyId, as } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "recruiter", grant: 300 });
    await sync(t, companyId);
    expect(await as.query(api.billing.planScope, { companyId })).toEqual({ recruiterOnly: true, upgradeTo: "Operate" });
    await launchPublic(t);
    expect(await as.query(api.billing.planScope, { companyId })).toEqual({ recruiterOnly: true, upgradeTo: "Launch" });
  });
});

describe("Staff › Effective access", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("shows staff what the company can use and why, read only, and no one else", async () => {
    const t = start();
    const { companyId, as } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "essentials", grant: 1000 });
    await t.action(internal.billing.syncCompany, { companyId });
    await staffWith(t, { subject: "staff-a", email: "a@selestial.test", name: "A" }, []);
    const staff = t.withIdentity(person("staff-a", { email: "a@selestial.test" }));
    const view = (await staff.query(api.staffAccess.effectiveAccess, { companyId }))!;
    expect(view).toMatchObject({ company: "Alpha Cleaning", plan: { id: "essentials", name: "Launch" }, lifecycle: "active" });
    expect(view.agents.find((row) => row.agent === "dispatch")).toMatchObject({ state: "included", reason: "On the plan" });
    expect(view.agents.find((row) => row.agent === "retention")).toMatchObject({ state: "upgrade", target: "Operate", reason: "Retention isn't part of the Launch plan." });
    expect(view.features.find((row) => row.feature === "creative_studio")).toMatchObject({ ok: false });
    expect(view.limits.rows.map((row) => row.resource)).toEqual(["office_users", "active_cleaners", "locations"]);
    // A company member is not staff.
    await expect(as.query(api.staffAccess.effectiveAccess, { companyId })).rejects.toThrow();
  });
});

describe("an agent's message after a downgrade", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("stops at the last moment it can be stopped, and leaves a person's message and compliance replies alone", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "operate", grant: 1000 });
    await t.action(internal.billing.syncCompany, { companyId });
    const message = { companyId, purpose: "return_offer", channel: "sms", to: "+15125550100" } as unknown as Doc<"messages">;
    const plan = (input: Parameters<typeof planOutbound>[2]) => t.run((ctx) => planOutbound(ctx, message, input));
    const retention = { body: "We'd love to see you again.", viaGmail: false, agent: "retention" };
    // On Operate, Retention's queued offer is not refused for its agent.
    expect(await plan(retention)).not.toMatchObject({ code: "agent_not_on_plan" });
    // Moved to Launch while the message waited: the next step is refused, and nothing is charged.
    billing.customerFor(`company_${companyId}`).plan = "essentials";
    await t.action(internal.billing.syncCompany, { companyId });
    expect(await plan(retention)).toEqual({ kind: "refuse", code: "agent_not_on_plan", words: "Retention isn't part of the Launch plan. The message wasn't sent, and nothing was charged." });
    // A person's own message in the same conversation is theirs, not Retention's.
    expect(await plan({ ...retention, origin: "manual" })).not.toMatchObject({ code: "agent_not_on_plan" });
    // Dispatch is on Launch: its reminder still goes.
    expect(await plan({ ...retention, agent: "dispatch" })).not.toMatchObject({ code: "agent_not_on_plan" });
    // A STOP or HELP answer always goes.
    expect(await t.run((ctx) => planOutbound(ctx, { ...message, purpose: "compliance_reply" } as Doc<"messages">, retention))).toEqual({ kind: "free" });
  });
});
