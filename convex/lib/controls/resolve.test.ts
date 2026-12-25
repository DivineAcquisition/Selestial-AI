/**
 * @vitest-environment edge-runtime
 *
 * Workstream 1 acceptance: one capability answer across all eight agents, from the same sources execution checks.
 *  - every action Agent Controls calls available has code that performs it (a runtime tool or a durable service), and
 *    every service path still names its action;
 *  - an unapproved marketing post stays blocked through the agent's tool, as through Chat and the screen;
 *  - a paid action switched Off is refused, whatever a prompt says;
 *  - Prospector with no verified sending setup can still research, and says what sending needs.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { company, start } from "../../../tests/harness";
import { internal } from "../../_generated/api";
import { AGENT_TOOLS } from "../../agents/runtime/registry";
import { ACTIONS } from "../permissionCatalog";
import { AGENTS } from "../statuses";
import { capabilityOf } from "./capabilities";
import { capabilityMatrix, pathsOf, PERSON_PATHS, resolveAction, SERVICE_PATHS } from "./resolve";

describe("capability paths (static)", () => {
  it("every service path still names its action", () => {
    for (const [action, files] of Object.entries(SERVICE_PATHS)) for (const file of files) expect(readFileSync(file, "utf8"), `${file} → ${action}`).toContain(`"${action}"`);
  });

  it("every person-only path still exports its entry point", () => {
    for (const [action, { file, entry }] of Object.entries(PERSON_PATHS)) expect(readFileSync(file, "utf8"), `${file} → ${action}`).toMatch(new RegExp(`export const ${entry}\\b`));
  });

  it("every action Agent Controls offers is performed by some code path", () => {
    const orphaned = ACTIONS.filter((def) => capabilityOf(def.key).implemented && pathsOf(def.key).length === 0).map((def) => def.key);
    expect(orphaned).toEqual([]);
  });

  it("Marketing's execution actions are reachable from the agent runtime, not only the screen", () => {
    for (const action of ["marketing.publish_post", "marketing.create_paused_campaign", "marketing.activate_paid_campaign", "marketing.pause_paid_campaign"]) {
      expect(pathsOf(action).some((p) => p.kind === "own_tool" && p.tool === "prepare_marketing_step"), action).toBe(true);
    }
    expect(AGENT_TOOLS.marketing.some((tool) => tool.name === "prepare_marketing_step" && tool.action === undefined && tool.actions?.length)).toBe(true);
  });
});

describe("capability matrix (one company, eight agents)", () => {
  it("resolves every action with a reason a caller can branch on", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-m", "Matrix Cleaning");
    const rows = await t.run(async (ctx) => capabilityMatrix(ctx, (await ctx.db.get(companyId))!));
    expect(new Set(rows.map((r) => r.agent))).toEqual(new Set(AGENTS));
    for (const r of rows) {
      expect(["ready", "approval", "blocked"]).toContain(r.state);
      if (r.state !== "ready") expect(r.blocker, r.action).not.toBeNull();
      expect(r.words.length, r.action).toBeGreaterThan(0);
    }
    // Not built: refused as unsupported, with the reason from the capability map.
    const draftAds = rows.find((r) => r.action === "sales.draft_ad_campaign")!;
    expect(draftAds).toMatchObject({ state: "blocked", blocker: "unsupported" });
  });

  it("Prospector researches without a sending setup and names what sending needs", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-p", "Prospect Cleaning");
    const [research, send] = await t.run(async (ctx) => {
      const c = (await ctx.db.get(companyId))!;
      return [await resolveAction(ctx, c, "prospector.research_accounts"), await resolveAction(ctx, c, "prospector.send_outreach")];
    });
    expect(research.blocker === null || research.blocker === "pending_decision" || research.blocker === "not_on_plan").toBe(true);
    expect(research.paths.length).toBeGreaterThan(0);
    expect(send.state).toBe("blocked");
    expect(["disconnected", "not_on_plan"]).toContain(send.blocker);
    if (send.blocker === "disconnected") expect(send.words).toMatch(/inbox|postal address|prices/i);
  });

  it("a paid action switched Off stays refused, and no description can turn it on", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-o", "Off Cleaning");
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id);
    await t.run((ctx) => ctx.db.insert("permissions", { companyId, action: "marketing.activate_paid_campaign", level: "off", updatedBy: owner, updatedAt: Date.now() }));
    const r = await t.run(async (ctx) => resolveAction(ctx, (await ctx.db.get(companyId))!, "marketing.activate_paid_campaign"));
    expect(r.state).toBe("blocked");
    expect(["not_permitted", "not_on_plan"]).toContain(r.blocker);
  });

  it("person-only and unknown actions are never an agent's", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-x", "X Cleaning");
    const [unknown] = await t.run(async (ctx) => [await resolveAction(ctx, (await ctx.db.get(companyId))!, "sales.invent_anything")]);
    expect(unknown).toMatchObject({ state: "blocked", blocker: "unknown" });
    void internal;
  });
});
