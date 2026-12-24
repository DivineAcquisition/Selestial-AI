/**
 * @vitest-environment edge-runtime
 *
 * Readiness per action, for every agent: what works now, what asks first, and what waits for one named step, from the
 * same checks the send paths use.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, readyMessaging, start } from "../../tests/harness";
import { api } from "../_generated/api";
import { ACTIONS } from "../lib/permissionCatalog";
import { capabilityOf } from "../lib/controls/capabilities";
import { AGENTS, type Agent } from "../lib/statuses";

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => vi.unstubAllEnvs());

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  const read = (agent: Agent) => as.query(api.agentReadiness.forAgent, { companyId, agent });
  const action = async (key: string) => (await read(key.split(".")[0] === "care" ? "customer-care" : (key.split(".")[0] as Agent))).work.find((row) => row.action === key)!;
  return { t, as, companyId, read, action };
}

describe("every agent answers per action", () => {
  it("lists each thing every agent really does, with a reason and, where something is missing, a step and who takes it", async () => {
    const s = await setup();
    for (const agent of AGENTS) {
      const { work } = await s.read(agent);
      const expected = ACTIONS.filter((def) => def.agent === agent && capabilityOf(def.key).implemented && !/\.(app_action|configure)$/.test(def.key)).map((def) => def.key);
      expect(work.map((row) => row.action), agent).toEqual(expected);
      for (const row of work) {
        expect(row.words.length, row.action).toBeGreaterThan(5);
        if (row.status !== "setup_required") continue;
        expect(row.next, row.action).not.toBeNull();
        expect(row.next!.href, row.action).toMatch(/^\/app\/|^mailto:|^\/support/);
        expect(["owner", "manager"]).toContain(row.next!.role);
      }
    }
  });

  it("without texting, email or prices, Sales can't quote and says which step opens it", async () => {
    const s = await setup();
    expect(await s.action("sales.reply_and_quote")).toMatchObject({ status: "setup_required" });
    const before = await s.read("sales");
    expect(before.checks.find((row) => row.key === "connections")).toMatchObject({ state: expect.stringMatching(/limited|blocked/) });
    expect(before.status).not.toBe("ready");
  });

  it("Prospector researches imported businesses while its data source waits, and says both", async () => {
    vi.stubEnv("HUNTER_API_KEY", "key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "");
    const s = await setup();
    const research = await s.action("prospector.research_accounts");
    expect(["ready", "approval_required"]).toContain(research.status);
    expect(research.partly).toContain("Businesses you import are researched now");
    expect(await s.action("prospector.send_outreach")).toMatchObject({ status: "setup_required" });
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    expect((await s.action("prospector.research_accounts")).partly).toBeNull();
  });

  it("an approved campaign without an ad budget doesn't open spending", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.insert("googleConnections", { companyId: s.companyId, feature: "ads", status: "connected", email: "a@example.com", grantedScopes: [], createdAt: 0, updatedAt: 0 } as never)).catch(() => null);
    const spend = await s.action("marketing.activate_paid_campaign");
    expect(spend.status).not.toBe("ready");
    expect(spend.status).not.toBe("approval_required");
  });

  it("Dispatch's texts open once texting is set up, and are off again when the Owner pauses it", async () => {
    vi.stubEnv("ACTION_LINK_SECRET", "x".repeat(40));
    vi.stubEnv("MESSAGING_PROVIDER", "mock");
    const s = await setup();
    expect(await s.action("dispatch.send_reminder")).toMatchObject({ status: "setup_required", next: { role: "owner" } });
    await readyMessaging(s.t, s.companyId);
    expect(["ready", "approval_required"]).toContain((await s.action("dispatch.send_reminder")).status);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["dispatch"] }));
    expect(await s.action("dispatch.send_reminder")).toMatchObject({ status: "paused" });
    expect((await s.read("dispatch")).status).toBe("paused");
  });

  it("no model is a limitation named as Selestial's, not the Owner's to fix", async () => {
    vi.stubEnv("AGENT_LLM_PROVIDER", "off");
    const s = await setup();
    expect((await s.read("dispatch")).checks.find((row) => row.key === "model")).toMatchObject({ state: "limited", action: null });
  });
});
