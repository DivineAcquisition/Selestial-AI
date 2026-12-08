/**
 * @vitest-environment edge-runtime
 *
 * The capability matrix (convex/lib/billing/entitlements.ts) walked against the server, for a company on the
 * Recruiter plan alone: every other agent is visible as an upgrade and refused wherever it could act (its
 * own steps, Company Chat's tools, paid work, full-platform writes), while Recruiter and what it needs to
 * finish hiring stay open, and records made earlier can still be read and exported.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { authorityFor } from "./lib/authority";
import { agentVerdict } from "./lib/billing/access";
import { AGENT_IDS, agentReleased } from "./lib/billing/catalog";
import { entitlementsOf, SURFACES } from "./lib/billing/entitlements";
import { RECRUITER_ONLY_WORDS } from "./lib/builders";
import { capabilityOf } from "./lib/controls/capabilities";
import { specialistBlock, toolsFor } from "./lib/chat/tools";
import { ACTIONS } from "./lib/permissionCatalog";

const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

async function onPlan(plan: "recruiter" | "operate") {
  const t = start();
  const owner = await company(t, "owner-e", "Echo Cleaning");
  billing.seed(owner.companyId, { plan, grant: plan === "recruiter" ? 300 : 1000 });
  await sync(t, owner.companyId);
  return { t, ...owner };
}

describe("the capability matrix on the Recruiter plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("lists every agent once, and gives every released agent but Recruiter a locked surface", () => {
    const owners = SURFACES.map((s) => s.owner);
    for (const agent of AGENT_IDS) {
      if (agent === "recruiter" || !agentReleased(agent)) continue;
      const surface = SURFACES.find((s) => s.owner === agent);
      expect(surface, agent).toBeDefined();
      expect(surface!.recruiterPlan).toBe("locked");
      expect(surface!.enforcement.length).toBeGreaterThan(0);
    }
    expect(owners.filter((o) => o === "recruiter")).toHaveLength(1);
  });

  it("refuses other agents' own steps: they record, a person acts", async () => {
    const s = await onPlan("recruiter");
    const companyDoc = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    let checked = 0;
    for (const def of ACTIONS) {
      if (!capabilityOf(def.key).implemented) continue;
      const authority = await s.t.run((ctx) => authorityFor(ctx, s.companyId, def.key));
      if (def.agent === "recruiter") {
        expect(authority.kind, def.key).not.toBe("unavailable");
      } else if (!agentVerdict(companyDoc, def.agent).ok) {
        expect(authority, def.key).toMatchObject({ kind: "unavailable" });
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("offers Company Chat no other agent's tools, and refuses one if asked", async () => {
    const s = await onPlan("recruiter");
    const companyDoc = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    const tools = toolsFor("owner", companyDoc);
    // Only tools that do something count: an "unavailable" tool only answers that it isn't available.
    const acting = tools.filter((tool) => tool.kind !== "unavailable" && tool.specialist && tool.specialist !== "recruiter");
    expect(acting.map((tool) => tool.name)).toEqual([]);
    // The same tools are offered on Operate, and refused again by name on the Recruiter plan if a model asks.
    const operate = toolsFor("owner", { plan: "operate" } as typeof companyDoc).filter((tool) => tool.kind !== "unavailable" && tool.specialist && tool.specialist !== "recruiter");
    expect(operate.length).toBeGreaterThan(0);
    for (const tool of operate) expect(specialistBlock(companyDoc, tool), tool.name).not.toBeNull();
  });

  it("refuses full-platform writes and paid work for other agents, but keeps reads and exports", async () => {
    const s = await onPlan("recruiter");
    const companyDoc = (await s.t.run((ctx) => ctx.db.get(s.companyId)))!;
    for (const agent of AGENT_IDS) {
      if (agent === "recruiter") expect(agentVerdict(companyDoc, agent).ok).toBe(true);
      else expect(agentVerdict(companyDoc, agent).ok, agent).toBe(false);
    }
    expect(await refusal(s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" }))).toBe(RECRUITER_ONLY_WORDS);
    expect(await s.as.query(api.customers.list, { companyId: s.companyId })).toEqual(expect.any(Array));
    expect(await s.as.mutation(api.dataRights.requestExport, { companyId: s.companyId })).toMatchObject({ exportId: expect.any(String) });
    // What the screens show is the same answer.
    const shown = await s.as.query(api.billing.entitlements, { companyId: s.companyId });
    expect(shown).toEqual({ ...entitlementsOf(companyDoc, { recruiter: false }), onboarding: null });
  });

  it("opens everything Operate includes once billing reports it, without touching Recruiter's records", async () => {
    const s = await onPlan("recruiter");
    billing.customerFor(`company_${s.companyId}`).plan = "operate";
    await sync(s.t, s.companyId);
    const shown = await s.as.query(api.billing.entitlements, { companyId: s.companyId });
    expect(shown.recruiterOnly).toBe(false);
    expect(shown.agents.find((a: { agent: string }) => a.agent === "sales")).toMatchObject({ executable: agentReleased("sales") });
  });
});
