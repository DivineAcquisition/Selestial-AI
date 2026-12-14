/**
 * @vitest-environment edge-runtime
 *
 * The plan policy every screen and server check reads (docs/billing/plan-access-matrix.md): what each agent is on each plan,
 * where an excluded agent can be reached (the cheapest plan anyone can buy today, or a waitlist with no price), what a
 * company with no verified plan gets when a plan is required (nothing), Prospector's Operate commitment, and which
 * operations a plan decides. The expected outcomes are written out by hand, not read from the catalog, so a catalog
 * mistake fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { operationVerdict, OPERATIONS } from "./lib/billing/access";
import { bonusApplies, companyIncludesAgent, PROSPECTOR_OPERATE_COMMITMENT, releaseAgentForTests, type AgentId, type PlanId } from "./lib/billing/catalog";
import { agentAccessFor, entitlementsOf, upgradeTargetFor, type AgentState, type Releases } from "./lib/billing/entitlements";
import { planOutbound } from "./lib/messagingBilling/ledger";

const LAUNCHED: Releases = { essentials: "public", operate: "public", expand: "waitlist", enterprise: "waitlist" };
const BEFORE_LAUNCH: Releases = { essentials: "internal_testing", operate: "public", expand: "waitlist", enterprise: "waitlist" };

type Row = Partial<Record<AgentId, AgentState>>;
/** Each plan's answer for every agent, with Launch on sale and Expand waitlisted (December 14, 2026). Prospector is unreleased. */
const EXPECTED: Record<PlanId, Row> = {
  recruiter: { recruiter: "included", sales: "upgrade", dispatch: "upgrade", retention: "upgrade", "customer-care": "upgrade", marketing: "upgrade", quality: "waitlist", prospector: "not_released" },
  essentials: { recruiter: "included", sales: "included", dispatch: "included", retention: "upgrade", "customer-care": "upgrade", marketing: "upgrade", quality: "waitlist", prospector: "not_released" },
  operate: { recruiter: "included", sales: "included", dispatch: "included", retention: "included", "customer-care": "included", marketing: "included", quality: "waitlist", prospector: "not_released" },
  expand: { recruiter: "included", sales: "included", dispatch: "included", retention: "included", "customer-care": "included", marketing: "included", quality: "included", prospector: "not_released" },
};
/** The plan named for each "upgrade" or "waitlist" answer, by hand. */
const TARGET: Partial<Record<AgentId, string>> = { sales: "essentials", dispatch: "essentials", retention: "operate", "customer-care": "operate", marketing: "operate", quality: "expand" };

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
    expect(agentAccessFor({ plan: "recruiter" }, "dispatch", true, { releases: LAUNCHED }).plan).toEqual({ id: "essentials", name: "Launch", monthlyCents: 129_00 });
  });

  it("sends a waitlisted plan with no price, and Expand's internal price never leaves the server", () => {
    const access = agentAccessFor({ plan: "operate" }, "quality", true, { releases: LAUNCHED });
    expect(access).toMatchObject({ state: "waitlist", executable: false, plan: { id: "expand", name: "Expand", monthlyCents: null } });
    const everything = JSON.stringify(entitlementsOf({ plan: "essentials" }, {}, { releases: LAUNCHED }));
    expect(everything).not.toContain("49900");
    expect(everything).not.toContain("499");
  });

  it("opens Expand's agents by plan once Expand is public, never by price", () => {
    expect(agentAccessFor({ plan: "operate" }, "quality", true, { releases: { ...LAUNCHED, expand: "public" } }).state).toBe("upgrade");
    expect(agentAccessFor({ plan: "operate" }, "quality", true, { releases: { ...LAUNCHED, expand: "retired" } }).state).toBe("unavailable");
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
    // An unreleased agent is refused on every plan, whatever is paid.
    expect(operationVerdict({ plan: "expand" }, { agent: "prospector" }, "execute").ok).toBe(false);
  });
});

describe("Prospector's Operate commitment", () => {
  const commitment = { agent: "prospector", reason: "operate_commitment" };
  afterEach(() => releaseAgentForTests("prospector", false));

  it("is Expand's alone for a new Operate company, and kept for an Operate company that holds the commitment", () => {
    releaseAgentForTests("prospector");
    expect(companyIncludesAgent("operate", [], "prospector")).toBe(false);
    expect(companyIncludesAgent("expand", [], "prospector")).toBe(true);
    expect(companyIncludesAgent("operate", [commitment], "prospector")).toBe(true);
    // Only on Operate or higher, and only Prospector.
    expect(companyIncludesAgent("essentials", [commitment], "prospector")).toBe(false);
    expect(companyIncludesAgent("recruiter", [commitment], "prospector")).toBe(false);
    expect(companyIncludesAgent(null, [commitment], "prospector")).toBe(false);
    expect(companyIncludesAgent("operate", [commitment], "quality")).toBe(false);
    expect(bonusApplies("operate", { agent: "quality", reason: "early_user" }, "quality")).toBe(true);
    expect(agentAccessFor({ plan: "operate", agentBonuses: [{ agent: "prospector", reason: "operate_commitment", since: 1 }] }, "prospector", true, { releases: LAUNCHED }).state).toBe("included");
  });

  it("opens nothing while Prospector is unreleased", () => {
    expect(agentAccessFor({ plan: "operate", agentBonuses: [{ agent: "prospector", reason: "operate_commitment", since: 1 }] }, "prospector", true, { releases: LAUNCHED }).state).toBe("not_released");
  });

  describe("recorded by billing sync from Autumn's own start date", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());
    const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
    const bonuses = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.get(companyId)))?.agentBonuses ?? [];

    it("for an Operate subscription that started before the change, once however often sync runs", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const startedAt = PROSPECTOR_OPERATE_COMMITMENT.before - 30 * 86_400_000;
      billing.seed(companyId, { plan: "operate", grant: 1000, startedAt });
      await sync(t, companyId);
      await sync(t, companyId);
      expect(await bonuses(t, companyId)).toEqual([{ agent: "prospector", reason: "operate_commitment", since: startedAt, version: PROSPECTOR_OPERATE_COMMITMENT.version }]);
      const events = await t.run((ctx) => ctx.db.query("events").withIndex("by_company_at", (q) => q.eq("companyId", companyId)).collect());
      expect(events.filter((row) => row.type === "billing.commitment_recorded")).toHaveLength(1);
    });

    it("never for an Operate subscription that started after it, nor for another plan", async () => {
      const t = start();
      const late = await company(t, "owner-a", "Alpha Cleaning");
      billing.seed(late.companyId, { plan: "operate", grant: 1000, startedAt: PROSPECTOR_OPERATE_COMMITMENT.before + 1 });
      await sync(t, late.companyId);
      expect(await bonuses(t, late.companyId)).toEqual([]);
      const launch = await company(t, "owner-b", "Beta Cleaning");
      billing.seed(launch.companyId, { plan: "essentials", grant: 1000, startedAt: 1 });
      await sync(t, launch.companyId);
      expect(await bonuses(t, launch.companyId)).toEqual([]);
    });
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
    expect(after.agents.find((row) => row.agent === "dispatch")).toMatchObject({ state: "upgrade", plan: { id: "essentials", name: "Launch", monthlyCents: 129_00 } });
    expect(after.agents.find((row) => row.agent === "retention")).toMatchObject({ state: "upgrade", plan: { id: "operate" } });
    expect(after.agents.find((row) => row.agent === "quality")).toMatchObject({ state: "waitlist", plan: { id: "expand", monthlyCents: null } });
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
