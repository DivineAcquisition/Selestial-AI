/**
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, NOW, person, start, type T } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { recordEvent } from "../lib/events";
import { ACTIVATION_FROM } from "./activation";

async function world(plan: "operate" | "recruiter", createdAt = NOW) {
  vi.useFakeTimers();
  vi.setSystemTime(createdAt);
  const t = start();
  const made = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(made.companyId, { plan });
  await t.action(internal.billing.syncCompany, { companyId: made.companyId });
  vi.setSystemTime(NOW);
  return { t, ...made };
}

const finish = (t: T, companyId: Id<"companies">, type = "setup.workspace_entered") =>
  t.run((ctx) => recordEvent(ctx, { companyId, type, actor: { kind: "system" }, subject: { table: "companies", id: companyId } }));

const enabled = (t: T, companyId: Id<"companies">) =>
  t.run(async (ctx) => (await ctx.db.query("agentRuntimeSettings").collect()).filter((row) => row.companyId === companyId && row.enabled).map((row) => row.agent).sort());

describe("runtime activation after onboarding", () => {
  afterEach(() => vi.useRealTimers());

  it("turns the runtime on for a new company's entitled agents, once", async () => {
    const { t, companyId } = await world("operate");
    await finish(t, companyId);
    const on = await enabled(t, companyId);
    expect(on).toContain("dispatch");
    // Prospector is on Operate since its general release, and Quality since December 19, 2026.
    expect(on).toContain("prospector");
    expect(on).toContain("quality");
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.filter((row) => row.type === "agent_runtime.settings_changed")).toHaveLength(on.length);
    // Finishing again changes nothing.
    await finish(t, companyId);
    expect(await enabled(t, companyId)).toEqual(on);
  });

  it("keeps a Recruiter-only company Recruiter-only", async () => {
    const { t, companyId } = await world("recruiter");
    await finish(t, companyId, "recruiter_onboarding.completed");
    expect(await enabled(t, companyId)).toEqual(["recruiter"]);
  });

  it("leaves existing customers exactly as they are, and names the step to turn it on", async () => {
    const { t, companyId } = await world("operate", ACTIVATION_FROM - 86_400_000);
    await finish(t, companyId);
    expect(await enabled(t, companyId)).toEqual([]);
    const readiness = await t.withIdentity(person("owner-a")).query(api.agentReadiness.forAgent, { companyId, agent: "dispatch" });
    expect(readiness.checks.find((row) => row.key === "runtime")).toMatchObject({ state: "limited", action: { label: "Turn on" } });
  });

  it("never overrides the Owner's own choice or a paused agent", async () => {
    const { t, companyId } = await world("operate");
    await t.run(async (ctx) => {
      await ctx.db.insert("agentRuntimeSettings", { companyId, agent: "sales", enabled: false, updatedAt: NOW });
      await ctx.db.patch(companyId, { pausedAgents: ["quality"] });
    });
    await finish(t, companyId);
    const on = await enabled(t, companyId);
    expect(on).not.toContain("sales");
    expect(on).not.toContain("quality");
    expect(on).toContain("dispatch");
  });

  it("waits for Recruiter's own setup before turning Recruiter on", async () => {
    const { t, companyId } = await world("recruiter");
    // A Recruiter plan's own setup, started and not finished.
    await t.withIdentity(person("owner-a")).mutation(api.recruiterOnboarding.begin, { companyId });
    const row = await t.run((ctx) => ctx.db.query("recruiterOnboardings").withIndex("by_company", (q) => q.eq("companyId", companyId)).first());
    expect(row?.status).not.toBe("complete");
    await finish(t, companyId);
    expect(await enabled(t, companyId)).toEqual([]);
  });
});
