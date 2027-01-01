/**
 * @vitest-environment edge-runtime
 *
 * Agents without the limits the Owner asked to remove (December 11, 2026): Office staff chat with agents; agents take
 * events by default and hand back to the older workflows whenever they can't work; the actions that used to be
 * unavailable (a message to a client, a refund or credit, a signature request) run after approval of their exact
 * preview; repeating work; more time and budget for what a person asked; Prospector does what it is asked in chat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup as dispatchSetup } from "../../tests/dispatchHarness";
import { addMember, company, dispatchJob, dispatchPlace, HOUR, NOW, start, type T } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { authorityFor } from "../lib/authority";
import { ALL_TOOLS, type ToolCtx } from "../lib/chat/tools";
import { mockOutbox } from "../lib/messaging/provider";
import { AGENTS } from "../lib/statuses";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { toolsFor } from "./runtime/registry";
import { enqueueAgentRun, PERSON_LIMITS } from "./runtime/runs";
import { COMPANY_DAILY_CAP_MICROS, dayOf } from "./runtime/settings";
import { RUNTIME_ACTIONS } from "./runtime/takeover";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const chatTool = (name: string) => ALL_TOOLS.find((tool) => tool.name === name)!;

async function asOwner(t: T, companyId: Id<"companies">, role: "owner" | "manager" = "owner") {
  return t.run(async (ctx) => {
    const company = (await ctx.db.get(companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === role)!;
    return { company, member };
  });
}

/** Runs a Company Chat tool's preview, then its step, the way Chat does after the person approves. */
async function approveAndRun(t: T, companyId: Id<"companies">, name: string, args: Record<string, unknown>, role: "owner" | "manager" = "owner") {
  const { company, member } = await asOwner(t, companyId, role);
  return t.run(async (ctx) => {
    const tctx = { ...ctx, company, member, role, conversationId: undefined, runId: undefined, idempotencyKey: `k-${name}-${Math.random().toString(36).slice(2)}` } as unknown as ToolCtx;
    const preview = await chatTool(name).preview!(tctx, args);
    if (preview.status !== "needs_approval") return { preview, done: null };
    return { preview, done: await chatTool(name).run(tctx, args) };
  });
}

describe("every agent's runtime tools are the actions it takes over", () => {
  it("keeps RUNTIME_ACTIONS equal to the tools' own actions", () => {
    for (const agent of AGENTS) {
      const actions = [...new Set(toolsFor(agent).map((tool) => tool.action).filter((a): a is string => Boolean(a)))].sort();
      expect([...RUNTIME_ACTIONS[agent]].sort(), agent).toEqual(actions);
    }
    // Prospector, too, does what it is asked in chat.
    expect(toolsFor("prospector").map((tool) => tool.name)).toContain("use_app_action");
  });
});

describe("agents take events by default, and the workflows pick up whenever they can't", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    delete process.env.AGENT_EVENTS_DEFAULT;
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function setup() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const covered = () => t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, companyId, "dispatch.request_acceptance"));
    const uncovered = () => t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, companyId, "dispatch.send_reminder"));
    const event = (n: number) => t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "dispatch", trigger: { kind: "event", name: "job.created" }, entityKey: `jobs:${n}`, dedupKey: `event:${n}`, goal: "A visit was booked." }));
    return { t, as, companyId, covered, uncovered, event };
  }

  it("hands an event to the agent without switching it on, and leaves what it has no tool for with the workflow", async () => {
    const s = await setup();
    expect(await s.t.run((ctx) => ctx.db.query("agentRuntimeSettings").collect())).toEqual([]);
    expect(await s.event(1)).toMatchObject({ outcome: "started" });
    expect(await s.covered()).toEqual({ kind: "paused", by: "run" });
    expect((await s.uncovered()).kind).toBe("level");
    // Settings › Agent permissions shows it working on its own.
    const overview = await s.as.query(api.agentRuntime.overview, { companyId: s.companyId });
    expect(overview.agents.find((a) => a.agent === "dispatch")).toMatchObject({ enabled: true, chatOn: true });
  });

  it("gives the work back to the workflow at the daily limit, when switched off, and when Selestial turns the default off", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.insert("agentDailyUsage", { companyId: s.companyId, agent: "sales", day: dayOf(Date.now()), costMicros: COMPANY_DAILY_CAP_MICROS, sends: 0, runs: 1, proposed: 0, executed: 0 }));
    expect((await s.covered()).kind).toBe("level");
    expect(await s.event(2)).toBeNull();
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("agentDailyUsage").collect()) await ctx.db.delete(row._id);
    });

    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "dispatch", enabled: false });
    expect((await s.covered()).kind).toBe("level");
    expect(await s.event(3)).toBeNull();
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "dispatch", enabled: true });
    expect(await s.covered()).toEqual({ kind: "paused", by: "run" });

    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("agentRuntimeSettings").collect()) await ctx.db.delete(row._id);
    });
    process.env.AGENT_EVENTS_DEFAULT = "off";
    expect((await s.covered()).kind).toBe("level");
    expect(await s.event(4)).toBeNull();
  });

  it("stops both the agent and the workflow under the kill switch", async () => {
    const s = await setup();
    await s.as.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true });
    expect(await s.covered()).toEqual({ kind: "paused", by: "stop" });
    expect(await s.event(5)).toBeNull();
  });

  it("runs the daily sweeps for every company the agent can work for", async () => {
    const s = await setup();
    await s.t.mutation(internal.agents.triggers.schedule.daily, {});
    vi.advanceTimersByTime(1);
    await s.t.finishInProgressScheduledFunctions();
    const sweeps = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(sweeps.map((run) => run.trigger.name).sort()).toEqual(["daily:retention", "daily:sales"]);
  });
});

describe("work a person asks for", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("lets Office staff ask an agent, with the time and budget a person's request gets", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const office = await addMember(t, owner, companyId, "office-c", "office");
    mockAgentLLM.script = [{ text: "Here is what I found." }];
    const { runId } = await office.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "What's on today?" });
    await settle(t);
    const run = (await t.run((ctx) => ctx.db.get(runId)))!;
    expect(run.status, run.error).toBe("done");
    expect(run.limits).toEqual(PERSON_LIMITS);
  });

  it("repeats work on a schedule until it is stopped", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    mockAgentLLM.script = [{ toolCalls: [{ name: "repeat_work", input: { everyHours: 168, firstInHours: 24, forDays: 60, note: "Check for quiet customers." } }] }, { text: "I'll check every week." }];
    await owner.mutation(api.agentChat.send, { companyId, agent: "retention", text: "Check for quiet customers every week." });
    await t.finishInProgressScheduledFunctions();
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
    const listed = await owner.query(api.agentRuntime.routines, { companyId });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ agent: "retention", everyHours: 168, timesRun: 0, askedBy: expect.any(String) });

    // The first time comes: a run starts for the person who asked, and the next is set a week later.
    const routine = (await t.run((ctx) => ctx.db.get(listed[0].id)))! as Doc<"agentRoutines">;
    vi.setSystemTime(routine.nextAt);
    mockAgentLLM.script = [{ text: "Checked." }];
    await t.mutation(internal.agents.runtime.routines.fire, { routineId: routine._id });
    const after = (await t.run((ctx) => ctx.db.get(routine._id)))!;
    expect(after).toMatchObject({ timesRun: 1, nextAt: routine.nextAt + 168 * HOUR, active: true });
    const runs = await t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.find((run) => run.trigger.name === "agent.routine")).toMatchObject({ requestedBy: { via: "person" } });

    // Stopped from Settings › Agent permissions: nothing more starts.
    await owner.mutation(api.agentRuntime.stopRoutine, { companyId, routineId: routine._id });
    vi.setSystemTime(after.nextAt);
    await t.mutation(internal.agents.runtime.routines.fire, { routineId: routine._id });
    expect((await t.run((ctx) => ctx.db.get(routine._id)))!.timesRun).toBe(1);
    expect(await owner.query(api.agentRuntime.routines, { companyId })).toEqual([]);
  });
});

describe("actions that used to be unavailable", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.setSystemTime(NOW + 4 * HOUR);
  });
  afterEach(() => undo());

  it("sends a message to a client only after its exact preview, through the sending policy", async () => {
    const s = await dispatchSetup(["Lena"]);
    const customerId = s.place.customerId;
    await s.as.mutation(api.clients.saveContact, { companyId: s.companyId, customerId, name: "Dana Whitfield", phone: "+15125550188", roles: ["primary"], propertyIds: [] });
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form" });
    const { preview, done } = await approveAndRun(s.t, s.companyId, "send_customer_message", { customerId, channel: "sms", body: "Hi Dana, Lena is on her way." });
    expect(preview).toMatchObject({ status: "needs_approval", preview: { summary: expect.stringContaining("+15125550188") } });
    expect(done).toMatchObject({ status: "done" });
    await flush(s.t);
    expect(mockOutbox.filter((m) => m.to === "+15125550188").map((m) => m.body)).toEqual(["Hi Dana, Lena is on her way."]);
    const sent = await s.t.run((ctx) => ctx.db.query("messages").collect());
    expect(sent.find((m) => m.body === "Hi Dana, Lena is on her way.")).toMatchObject({ draftedBy: "agent" });
  });

  it("credits an invoice for the Owner only, bound to Revenue's own preview", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await addMember(t, as, companyId, "manager-b", "manager");
    const place = await dispatchPlace(as, companyId);
    const jobId = await dispatchJob(as, companyId, place, { priceCents: 24000 });
    await t.run(async (ctx) => ctx.db.patch(jobId, { status: "completed" }));
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId });
    const detail = await as.query(api.finance.invoice, { companyId, invoiceId });
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: detail.revision, dueDate: null });

    const asManager = await approveAndRun(t, companyId, "issue_refund_or_credit", { kind: "credit", invoiceId, amountCents: 2000, reason: "Missed the oven." }, "manager");
    expect(asManager.preview).toMatchObject({ status: "refused" });
    const { preview, done } = await approveAndRun(t, companyId, "issue_refund_or_credit", { kind: "credit", invoiceId, amountCents: 2000, reason: "Missed the oven." });
    expect(preview).toMatchObject({ status: "needs_approval", preview: { summary: "Credit $20.00: Missed the oven." } });
    expect(done).toMatchObject({ status: "done" });
    const credits = await t.run((ctx) => ctx.db.query("invoiceCredits").collect());
    expect(credits.map((c) => c.amountCents)).toEqual([2000]);
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("says plainly when an agreement can't be sent for signature", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { preview } = await approveAndRun(t, companyId, "send_for_signature", { agreementId: "nope" });
    expect(preview.status).toBe("refused");
  });
});
