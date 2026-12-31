/**
 * @vitest-environment edge-runtime
 *
 * Deep reasoning through agent chat: an Owner's "Think deeper" message runs at the Deep level, a Manager's runs at
 * Strategic and says why, and a plain message keeps the usual level. The run still reaches the model and finishes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start } from "../../tests/harness";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mockAgentLLM, resetMockAgentLLM } from "../agents/runtime/providers/mock";
import { LEVEL_LIMITS } from "./router";
import { PERSON_LIMITS } from "../agents/runtime/runs";

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  await as.mutation(api.agentRuntime.setAgent, { companyId, agent: "recruiter", enabled: true });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const runOf = (threadId: Id<"agentThreads">) =>
    t.run(async (ctx) => {
      const message = await ctx.db
        .query("agentThreadMessages")
        .filter((q) => q.eq(q.field("threadId"), threadId))
        .first();
      return message?.runId ? ctx.db.get(message.runId) : null;
    });
  return { t, as, companyId, settle, runOf };
}

describe("asking an agent to think deeper", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("runs an Owner's request at the Deep level and still reaches the model", async () => {
    const s = await setup();
    resetMockAgentLLM([{ text: "Here is the careful answer." }]);
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Which applicants should we prioritise?", deep: true });
    await s.settle();
    const run = (await s.runOf(threadId))!;
    expect(run.route).toMatchObject({ level: 4, tier: "advanced" });
    expect(run.route!.why).toContain("The Owner asked for deeper analysis.");
    // Chat keeps its own step limit; the level changes the model, not the chat's limits.
    expect(run.limits.maxSteps).toBe(PERSON_LIMITS.maxSteps);
    expect(run.status).toBe("done");
    expect(mockAgentLLM.seen).toHaveLength(1);
  });

  it("runs a Manager's request at Strategic and says only the Owner can ask for Deep", async () => {
    const s = await setup();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-b", "manager");
    const { threadId } = await manager.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Think hard about this.", deep: true });
    await s.settle();
    const run = (await s.runOf(threadId))!;
    expect(run.route!.level).toBe(3);
    expect(run.route!.why).toContain("only the Owner can ask for it");
  });

  it("keeps the usual level when nobody asks", async () => {
    const s = await setup();
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied today?" });
    await s.settle();
    const run = (await s.runOf(threadId))!;
    expect(run.route!.level).toBeLessThan(4);
    expect(LEVEL_LIMITS[4].maxSteps).toBeGreaterThan(0);
  });
});
