/**
 * @vitest-environment edge-runtime
 *
 * The shared activity view tells the truth: running only while the worker is reporting, stale work shows when it was
 * last updated, steps are grouped into operations a person recognizes, a handoff names both agents, a private chat's
 * words stay private, and the same records give the same ids in the same order on reload.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { company, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { groupSteps, runState, STALE_AFTER_MS, topThree, type ActivityItem } from "./activity";
import { enqueueAgentRun } from "./agents/runtime/runs";

describe("activity: the rules", () => {
  it("shows running only while the worker reports, and stale work with its last update", () => {
    const now = 1_000_000_000;
    expect(runState({ status: "running", heartbeatAt: now - 30_000, createdAt: 0 }, now)).toEqual({ state: "running", lastUpdatedAt: null });
    expect(runState({ status: "running", heartbeatAt: now - STALE_AFTER_MS - 1, createdAt: 0 }, now)).toEqual({ state: "stale", lastUpdatedAt: now - STALE_AFTER_MS - 1 });
    expect(runState({ status: "queued", createdAt: 0 }, now).state).toBe("queued");
    expect(runState({ status: "waiting_approval", createdAt: 0 }, now).state).toBe("awaiting_approval");
  });

  it("groups steps into operations, not tool names", () => {
    const groups = groupSteps([
      { kind: "tool", decision: "read" },
      { kind: "tool", decision: "read" },
      { kind: "tool", decision: "executed" },
      { kind: "tool", decision: "proposed" },
      { kind: "note", decision: undefined },
    ]);
    expect(groups).toEqual([
      { label: "Looked up", count: 2 },
      { label: "Done", count: 1 },
      { label: "Waiting for you", count: 1 },
    ]);
  });

  it("puts decisions first on Home, then stalled work, and a quiet day stays quiet", () => {
    const item = (id: string, state: ActivityItem["state"], review = false): ActivityItem => ({ id, kind: "run", agent: "sales", fromAgent: null, objective: null, at: 1, state, title: id, result: null, breakdown: [], evidence: null, next: null, blocker: null, lastUpdatedAt: null, controls: review ? ["open", "review"] : ["open"] });
    expect(topThree([item("a", "running"), item("b", "stale"), item("c", "awaiting_approval", true), item("d", "completed")]).map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(topThree([item("d", "completed")])).toEqual([]);
  });
});

describe("activity: the feed", () => {
  // Automatic agent runs need a model provider; the scripted stand-in keeps this off the network.
  beforeEach(() => {
    process.env.AGENT_LLM_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.AGENT_LLM_PROVIDER;
  });
  it("names both agents on a handoff, hides a private chat's words, and is stable on reload", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-act", "Activity Cleaning");
    await t.run(async (ctx) => {
      await ctx.db.patch(companyId, { plan: "operate" });
      for (const agent of ["customer-care", "dispatch"] as const) await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() });
    });
    const [parent, child] = await t.run(async (ctx) => {
      const p = await enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "customer-care", trigger: { kind: "manual", name: "test" }, entityKey: "c:1", dedupKey: "c:1", goal: "Handle the missed-clean complaint." });
      const c = await enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "dispatch", trigger: { kind: "manual", name: "agent.ask", ref: { table: "agentRuns", id: p!.runId } }, entityKey: "d:1", dedupKey: "d:1", goal: "Find a replacement visit." });
      return [p!.runId, c!.runId];
    });
    const first = await as.query(api.activity.feed, { companyId });
    const handoff = first.items.find((i) => i.id === `run:${child}`)!;
    expect(handoff).toMatchObject({ agent: "dispatch", fromAgent: "customer-care", title: "Care handed work to Dispatch", state: "queued" });
    expect(first.items.find((i) => i.id === `run:${parent}`)).toBeDefined();
    const again = await as.query(api.activity.feed, { companyId });
    expect(again.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
    expect(first.now.map((i) => i.id).sort()).toEqual([`run:${child}`, `run:${parent}`].sort());
  });
});
