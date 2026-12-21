/**
 * Staff › Platform Economics: admins only, on the server; measured costs keep unknown costs apart; simulated offers are
 * labelled as such by the page and never shown to a company.
 */
import { describe, expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { REGISTRY } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import { company, person, refusal, staffWith, start } from "../tests/harness";

describe("platform economics", () => {
  test("refuses companies and staff who are not admins", { timeout: 30_000 }, async () => {
    const t = start();
    const { as } = await company(t, "user_platform_owner", "Owner Cleaning");
    expect(await refusal(as.query(api.platformEconomics.overview, {}))).toMatch(/Not (found|allowed)/);
    await t.run((ctx) => ctx.db.insert("staff", { userId: "support-2", email: "support-2@example.com", name: "Support Two", role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
    expect(await refusal(t.withIdentity(person("support-2")).query(api.platformEconomics.overview, {}))).toMatch(/Not (found|allowed)/);
  });

  test("shows an admin measured cost by agent, model and plan, with unknown costs counted apart", { timeout: 30_000 }, async () => {
    const t = start();
    const { companyId } = await company(t, "user_platform_measured", "Measured Cleaning");
    const id = companyId as Id<"companies">;
    await t.run((ctx) => ctx.db.patch(id, { plan: "operate" }));
    const sonnet = REGISTRY.chat.primary;
    await t.run(async (ctx) => {
      const known = await recordUsage(ctx, { companyId: id, feature: "agent_work", capability: "chat", model: sonnet, units: { inputTokens: 1_000_000, outputTokens: 0 }, outcome: "ok" });
      await ctx.db.patch(known, { agent: "sales", task: "agent_run" });
      const unknown = await recordUsage(ctx, { companyId: id, feature: "agent_work", capability: "chat", model: { provider: "openrouter", model: "x/y", rates: { inputPerMTok: null, outputPerMTok: null } }, units: { inputTokens: 5, outputTokens: 5 }, outcome: "ok" });
      await ctx.db.patch(unknown, { agent: "sales", task: "agent_run" });
    });
    await staffWith(t, { subject: "admin-platform", email: "admin-platform@example.com", name: "Admin" }, []);
    const data = await t.withIdentity(person("admin-platform")).query(api.platformEconomics.overview, { days: 30 });
    expect(data.measured.total).toMatchObject({ calls: 2, knownCents: 200, unknownCalls: 1 });
    expect(data.measured.agents[0]).toMatchObject({ key: "sales", calls: 2, knownCents: 200, unknownCalls: 1 });
    expect(data.plans.find((plan) => plan.plan === "operate")).toMatchObject({ companies: 1, aiKnownCents: 200, aiUnknownCalls: 1, status: "Unknown: a cost is missing" });
    expect(data.offers.find((offer) => offer.id === "operate")!.today.marginBps).not.toBeNull();
    expect(data.offers.find((offer) => offer.id === "operate_trial")!.today.marginBps).toBeNull();
    expect(data.governor.mode).toBe("observe");
  });
});
