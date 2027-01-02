/**
 * @vitest-environment edge-runtime
 *
 * Work the runtime took from a workflow is never lost and never done twice: no model means the workflow keeps the work,
 * an outage or a stopped worker is gone on with, a run that never began is started or closed, and the daily sweeps reach
 * every company that is open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, runSteps, start, type T } from "../../tests/harness";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { authorityFor } from "../lib/authority";
import { BREAKER_THRESHOLD } from "../lib/providerBreaker";
import { resetMockAgentLLM } from "./runtime/providers/mock";
import { enqueueAgentRun } from "./runtime/runs";
import { MODEL_REST_MS } from "./runtime/takeover";

vi.setConfig({ testTimeout: 30_000 });
const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 21, 15);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.AGENT_LLM_PROVIDER = "mock";
  delete process.env.AGENT_EVENTS_DEFAULT;
  resetMockAgentLLM();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete process.env.AGENT_LLM_PROVIDER;
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  return { t, as, companyId };
}
const event = (t: T, companyId: Id<"companies">, n: number, record = n) =>
  t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "dispatch", trigger: { kind: "event", name: "job.created" }, entityKey: `jobs:${record}`, dedupKey: `event:${n}`, goal: "A visit was booked." }));
const workflow = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, companyId, "dispatch.request_acceptance"))).kind;
const runOf = async (t: T, id: Id<"agentRuns">) => (await t.run((ctx) => ctx.db.get(id)))!;
/** Lets what is due within `ms` happen, and nothing later. */
async function pass(t: T, ms: number) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
}
const down = () => resetMockAgentLLM(Array.from({ length: 20 }, () => ({ error: "The model could not be reached." })));
const up = () => resetMockAgentLLM(Array.from({ length: 20 }, () => ({ text: "Looked; nothing to do." })));

describe("no model to answer", () => {
  it("leaves the work with the workflow, and starts no run, when the provider is off or has no key", async () => {
    const { t, companyId } = await setup();
    expect(await workflow(t, companyId)).toBe("paused");
    for (const provider of ["off", "anthropic"]) {
      process.env.AGENT_LLM_PROVIDER = provider;
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      vi.stubEnv("AGENT_LLM_API_KEY", "");
      expect(await workflow(t, companyId)).toBe("level");
      expect(await event(t, companyId, 1)).toBeNull();
    }
  });

  it("gives new work back to the workflow after failures in a row, then takes it again after the rest", async () => {
    const { t, companyId } = await setup();
    down();
    for (let n = 0; n < BREAKER_THRESHOLD; n += 1) {
      expect(await event(t, companyId, n)).toMatchObject({ outcome: "started" });
      await pass(t, 1);
    }
    expect(await workflow(t, companyId)).toBe("level");
    expect(await event(t, companyId, 99)).toBeNull();
    vi.setSystemTime(Date.now() + MODEL_REST_MS + MINUTE);
    expect(await workflow(t, companyId)).toBe("paused");
    up();
    const again = await event(t, companyId, 100);
    await pass(t, 1);
    expect((await runOf(t, again!.runId)).status).toBe("done");
    expect(await t.run((ctx) => ctx.db.query("providerBreakers").first())).toMatchObject({ state: "closed", failures: 0 });
  });
});

describe("a run that failed on the way", () => {
  it("goes on after five minutes and finishes, once", async () => {
    const { t, companyId } = await setup();
    down();
    const { runId } = (await event(t, companyId, 1))!;
    await pass(t, 1);
    expect(await runOf(t, runId)).toMatchObject({ status: "failed", endReason: "provider" });
    up();
    await pass(t, 4 * MINUTE);
    expect((await runOf(t, runId)).status).toBe("failed");
    await pass(t, MINUTE + 1);
    await pass(t, 1);
    expect(await runOf(t, runId)).toMatchObject({ status: "done", autoRetries: 1 });
    expect((await t.run((ctx) => ctx.db.query("agentRuns").collect())).length).toBe(1);
  });

  it("is over within a minute when its worker stopped in the middle, without waiting for the sweep, and goes on from there", async () => {
    const { t, companyId } = await setup();
    // A call nothing can write down stops the worker itself, as a database that stays busy does.
    resetMockAgentLLM([{ text: "Looking.", toolCalls: [{ name: "get_visit", input: { at: new Date() } }] }, { text: "Looked; nothing to do." }]);
    const started = await event(t, companyId, 1);
    await pass(t, 1).catch(() => undefined);
    expect((await runOf(t, started!.runId)).status).toBe("running");
    await pass(t, MINUTE);
    expect(await runOf(t, started!.runId)).toMatchObject({ status: "failed", endReason: "interrupted" });
    await pass(t, 5 * MINUTE);
    await pass(t, 1);
    expect((await runOf(t, started!.runId)).status).toBe("done");
    // The second time it is said, the run has moved on.
    await pass(t, 5 * MINUTE);
    expect((await runOf(t, started!.runId)).status).toBe("done");
  });

  it("stops trying after the second time and stays failed for staff to see", async () => {
    const { t, companyId } = await setup();
    down();
    const { runId } = (await event(t, companyId, 1))!;
    await pass(t, 1);
    for (let i = 0; i < 6; i += 1) await pass(t, 31 * MINUTE);
    expect(await runOf(t, runId)).toMatchObject({ status: "failed", autoRetries: 2 });
  });

  it.each([
    ["the workflow has the work now", async (t: T, companyId: Id<"companies">) => { await t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId, agent: "dispatch", enabled: false, switchedOff: true, updatedAt: NOW } as never)); }],
    ["a newer run took the same record", async (t: T, companyId: Id<"companies">) => { vi.setSystemTime(Date.now() + 1000); await event(t, companyId, 2, 1); }],
    ["the company closed", async (t: T, companyId: Id<"companies">) => { await t.run((ctx) => ctx.db.patch(companyId, { closingAt: NOW })); }],
  ])("is left alone when %s", async (_why, change) => {
    const { t, companyId } = await setup();
    down();
    const { runId } = (await event(t, companyId, 1))!;
    await pass(t, 1);
    up();
    await change(t, companyId);
    await pass(t, 6 * MINUTE);
    expect(await runOf(t, runId)).toMatchObject({ status: "failed" });
    expect((await runOf(t, runId)).autoRetries).toBeUndefined();
  });
});

describe("a run whose worker never began", () => {
  async function lost(t: T, companyId: Id<"companies">, fields: Partial<Doc<"agentRuns">>) {
    const { runId } = (await event(t, companyId, 1))!;
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
      await ctx.db.patch(runId, fields);
    });
    return runId;
  }
  it("is started by the sweep, and later events about the record are not stuck behind it", async () => {
    const { t, companyId } = await setup();
    up();
    const runId = await lost(t, companyId, { dueAt: NOW - 11 * MINUTE });
    expect(await event(t, companyId, 2, 1)).toMatchObject({ outcome: "merged", runId });
    await t.mutation(internal.agents.runtime.loop.sweep, {});
    await pass(t, 1);
    expect((await runOf(t, runId)).status).toBe("done");
    expect(await event(t, companyId, 3, 1)).toMatchObject({ outcome: "started" });
  });
  it("is closed when what it was about is a day old, and one not due yet is left to wait", async () => {
    const { t, companyId } = await setup();
    const old = await lost(t, companyId, { dueAt: NOW - 25 * 60 * MINUTE });
    await t.mutation(internal.agents.runtime.loop.sweep, {});
    expect((await runOf(t, old)).status).toBe("stopped");
    const { runId } = (await event(t, companyId, 5))!;
    await t.run((ctx) => ctx.db.patch(runId, { dueAt: NOW + 3 * 24 * 60 * MINUTE }));
    await t.mutation(internal.agents.runtime.loop.sweep, {});
    expect((await runOf(t, runId)).status).toBe("queued");
  });
});

describe("the daily sweeps", () => {
  it("reach a company past the first pages, and never a closing one", async () => {
    process.env.AGENT_EVENTS_DEFAULT = "off";
    const { t, companyId } = await setup();
    await t.run(async (ctx) => {
      const base = { enabled: false, updatedAt: NOW } as const;
      for (let i = 0; i < 230; i += 1) {
        const id = await ctx.db.insert("companies", { name: `C${i}`, timezone: "America/Chicago", pausedAgents: [], createdBy: `u${i}`, createdAt: 0 } as never);
        await ctx.db.insert("agentRuntimeSettings", { ...base, companyId: id, agent: "sales" } as never);
      }
      const closing = await ctx.db.insert("companies", { name: "Closing", timezone: "America/Chicago", pausedAgents: [], createdBy: "u-c", createdAt: 0, plan: "expand", closingAt: NOW } as never);
      await ctx.db.insert("agentRuntimeSettings", { companyId: closing, agent: "sales", enabled: true, updatedAt: NOW } as never);
      await ctx.db.insert("agentRuntimeSettings", { companyId, agent: "sales", enabled: true, updatedAt: NOW } as never);
    });
    await t.mutation(internal.agents.triggers.schedule.daily, {});
    await runSteps(t, { "agents/triggers/schedule:daily": internal.agents.triggers.schedule.daily });
    const runs = await t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.map((run) => run.companyId)).toEqual([companyId]);
  });
});
