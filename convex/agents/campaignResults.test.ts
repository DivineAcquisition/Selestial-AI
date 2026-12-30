/**
 * What Marketing shows when asked how its campaigns did: real matched bookings and reported spend, the dates they cover,
 * totals that add up, and what isn't known said in words. Read through the person's own chat, never another company's.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start } from "../../tests/harness";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { resetMockAgentLLM } from "./runtime/providers/mock";

type T = ReturnType<typeof start>;
const DAY = 86_400_000;

async function campaign(t: T, companyId: Id<"companies">, name: string, spend: { day: string; cents: number }[]) {
  await t.run(async (ctx) => {
    const by = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!._id;
    const campaignId = await ctx.db.insert("marketingCampaigns", { companyId, name, channel: "google_search", trackingCode: `code-${name.toLowerCase().replace(/\W/g, "")}`, state: "launched", launch: { at: NOW - 20 * DAY, by, version: 0, externalAdSetIds: [], externalAdIds: [] }, platform: { status: "active", source: "google" }, createdAt: NOW, updatedAt: NOW } as never);
    for (const row of spend) await ctx.db.insert("marketingResults", { companyId, campaignId, source: "manual", day: row.day, spendCents: row.cents, impressions: 100, clicks: 10, platformLeads: 1, updatedAt: NOW } as never);
  });
}

describe("campaign results in Marketing's chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.AGENT_LLM_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function ask(t: T, name: string, prepare: (companyId: Id<"companies">) => Promise<void>) {
    const { as, companyId } = await company(t, name, `${name} Cleaning`);
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    await prepare(companyId);
    resetMockAgentLLM([{ toolCalls: [{ name: "read_campaign_results", input: {} }] }, { text: "Here is how they did." }]);
    const { threadId } = await as.mutation(api.agentChat.send, { companyId, agent: "marketing", text: "How did our campaigns do?" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const run = (await as.query(api.agentChat.thread, { companyId, threadId }))!.messages[0].run!;
    return run.steps.find((step) => step.tool === "read_campaign_results")!;
  }

  it("shows each launched campaign with its dates, source and totals, and says what isn't reported", async () => {
    const t = start();
    const other = await company(t, "owner-z", "Zed Cleaning");
    await campaign(t, other.companyId, "Somebody else's", [{ day: "2026-01-01", cents: 999_00 }]);
    const step = await ask(t, "owner-a", async (companyId) => {
      await campaign(t, companyId, "Spring deep cleans", [{ day: "2026-01-02", cents: 120_50 }, { day: "2026-01-03", cents: 79_50 }]);
      await campaign(t, companyId, "Move-out offer", []);
    });
    expect(step.decision).toBe("read");
    const chart = step.display.find((item) => item.kind === "chart")!;
    expect(chart.points.map((point) => point.label).sort()).toEqual(["Move-out offer", "Spring deep cleans"]);
    expect(chart.period).toMatch(/^\w{3} \d+, \d{4} to \w{3} \d+, \d{4}$/);
    expect(chart.source).toContain("tracking code");
    expect(chart.breakdown!.rows.find((row) => row[0] === "Spring deep cleans")![1]).toBe("$200.00");
    expect(chart.breakdown!.rows.find((row) => row[0] === "Move-out offer")![1]).toBe("Not reported");
    expect(chart.breakdown!.total).toEqual(["Total", "$200.00 (1 of 2)", "0", "0", "$0.00"]);
    expect(chart.missing).toEqual(["No spend has been reported for Move-out offer, so its costs aren't known."]);
    expect(JSON.stringify(step)).not.toContain("Somebody else");
  });

  it("draws nothing when no campaign has launched", async () => {
    const step = await ask(start(), "owner-a", async () => undefined);
    expect(step.display).toEqual([]);
    expect(step.words?.detail).toContain("No campaign has launched yet");
  });
});
