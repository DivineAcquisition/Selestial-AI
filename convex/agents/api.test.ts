/**
 * @vitest-environment edge-runtime
 *
 * The runtime around the loop: events and daily sweeps that start runs, the older workflows standing down while
 * the runtime handles an agent, and what the Owner controls (settings, kill switch, memory, Edit and approve,
 * metrics).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, readyMessaging, refusal, start, sweepAfter } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { authorityFor } from "../lib/authority";
import { setPermission } from "../lib/compliance/permissions";
import { recordEvent } from "../lib/events";
import { outboundProblem } from "./runtime/safety";
import { setTestTools } from "./runtime/registry";
import { consentProblem } from "./runtime/send";
import { defineTool } from "./runtime/tool";

const sent: string[] = [];
const SEND = defineTool({
  name: "t_send",
  agent: "recruiter",
  description: "Send a message",
  risk: "external_send",
  action: "recruiter.reply_inquiry",
  input: { type: "object", properties: { to: { type: "string" }, body: { type: "string", max: 2000 } } },
  async review(ctx, input) {
    const stop = await consentProblem(ctx, { companyId: ctx.run.companyId, channel: "email", to: String(input.to), category: "recruiting", agent: "recruiter" });
    if (stop) return { summary: "send", refuse: stop };
    const problem = outboundProblem(String(input.body));
    if (problem) return { summary: "send", refuse: problem };
    return { summary: `Email ${input.to}: ${input.body}`, recipient: String(input.to), recipientOnRecord: true };
  },
  async execute(_ctx, input) {
    sent.push(String(input.body));
    return { ok: true, summary: "Sent" };
  },
});

const SYSTEM = { kind: "system" } as const;

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  await readyMessaging(t, companyId);
  await t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique())!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
    const applicantId = await ctx.db.insert("applicants", { companyId, name: "Maya", email: "maya@example.com", createdAt: Date.now() });
    await setPermission(ctx as unknown as MutationCtx, { companyId, recipient: { kind: "applicant", id: applicantId }, channel: "email", category: "recruiting", status: "granted", source: "job_application", evidence: "Applied.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } });
  });
  const runs = () => t.run((ctx) => ctx.db.query("agentRuns").collect());
  const event = (type: string, actor: Parameters<typeof recordEvent>[1]["actor"] = SYSTEM) =>
    t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId, type, actor, subject: { table: "companies", id: companyId } }));
  return { t, as, companyId, runs, event };
}

describe("agent runtime: triggers and owner controls", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    sent.length = 0;
    setTestTools("recruiter", [SEND]);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
    setTestTools("recruiter", null);
  });

  describe("events", () => {
    // The start is a job of its own (triggers/after.ts). When it threw, the event was kept and no run ever began.
    it("a run whose start failed is started again once, and one that fails every time is left to operations", async () => {
      const s = await setup();
      // Two settings rows where there is only ever one: the start fails while they are there.
      const extra = await s.t.run(async (ctx) => {
        const row = { companyId: s.companyId, agent: "recruiter" as const, enabled: true, updatedAt: Date.now() };
        await ctx.db.insert("agentRuntimeSettings", row);
        return ctx.db.insert("agentRuntimeSettings", row);
      });
      const starts = () => s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.startsWith("agents/triggers/after")));
      const failing = async () => {
        await s.t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId: s.companyId, type: "application.received", actor: SYSTEM, subject: { table: "companies", id: s.companyId }, runAfter: true }));
        await s.t.finishAllScheduledFunctions(vi.runAllTimers).catch(() => undefined);
      };
      await failing();
      expect((await starts()).map((job) => job.state.kind)).toEqual(["failed"]);
      expect(await s.runs()).toHaveLength(0);
      await s.t.run((ctx) => ctx.db.delete(extra));
      await sweepAfter(s.t, 5 * 60_000);
      expect(await s.runs()).toHaveLength(1);
      await sweepAfter(s.t, 10 * 60_000);
      expect(await starts()).toHaveLength(2);
      expect(await s.runs()).toHaveLength(1);
    });

    it("start a run only once the Owner turned the runtime on, and join the run already working on the record", async () => {
      const s = await setup();
      await s.event("application.received");
      expect(await s.runs()).toEqual([]);
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true });
      await s.event("application.received");
      await s.event("application.reply_answered");
      const runs = await s.runs();
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ agent: "recruiter", status: "queued", trigger: { kind: "event", name: "application.received" } });
      expect(runs[0].inbox?.length).toBe(1);
      expect(runs[0].goal).toContain("companies:");
    });

    it("never wake an agent with what it did itself, and ignore events outside every lane", async () => {
      const s = await setup();
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true });
      await s.event("application.received", { kind: "agent", agent: "recruiter" });
      await s.event("company.renamed");
      expect(await s.runs()).toEqual([]);
    });
  });

  describe("the daily sweeps", () => {
    it("start one run per agent per day, only for agents the runtime handles", async () => {
      const s = await setup();
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "retention", enabled: true });
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", enabled: true });
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "dispatch", enabled: true });
      expect(await s.t.mutation(internal.agents.triggers.schedule.daily, {})).toBe(2);
      expect(await s.t.mutation(internal.agents.triggers.schedule.daily, {})).toBe(0);
      expect((await s.runs()).map((r) => r.agent).sort()).toEqual(["retention", "sales"]);
    });
  });

  describe("the older workflow", () => {
    it("stands down while the runtime handles the agent, and the runtime itself is not stopped", async () => {
      const s = await setup();
      const read = (withRun: boolean) =>
        s.t.run(async (ctx) => {
          const c = withRun ? Object.assign(Object.create(null), ctx, { db: ctx.db, scheduler: ctx.scheduler, run: {} }) : ctx;
          return authorityFor(c as MutationCtx, s.companyId, "recruiter.send_invitation");
        });
      expect(await read(false)).toMatchObject({ kind: "level" });
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true });
      expect(await read(false)).toEqual({ kind: "paused", by: "run" });
      expect(await read(true)).toMatchObject({ kind: "level" });
      // Other agents are untouched.
      expect(await s.t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, s.companyId, "sales.follow_up"))).toMatchObject({ kind: "level" });
    });
  });

  describe("owner controls", () => {
    it("saves settings, checks them, and keeps them the Owner's", async () => {
      const s = await setup();
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", enabled: true, dailyBudgetDollars: 2.5, dailySendCap: 40, toneNotes: "Warm, brief." });
      const view = await s.as.query(api.agentRuntime.overview, { companyId: s.companyId });
      expect(view.agents.find((a) => a.agent === "sales")).toMatchObject({ enabled: true, dailyBudgetDollars: 2.5, dailySendCap: 40, toneNotes: "Warm, brief." });
      expect(await refusal(s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", dailySendCap: 1.5 }))).toContain("whole number");
      const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
      expect(await refusal(manager.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "sales", enabled: false }))).toBeTruthy();
      expect(await refusal(manager.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true }))).toBeTruthy();
      await s.as.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true, reason: "Checking something" });
      expect(await s.as.query(api.agentRuntime.overview, { companyId: s.companyId })).toMatchObject({ killed: true, killReason: "Checking something" });
    });

    it("lets the Owner add, edit and delete what agents remember", async () => {
      const s = await setup();
      const memoryId = await s.as.mutation(api.agentRuntime.addMemory, { companyId: s.companyId, text: "We never clean on Sundays.", kind: "rule" });
      await s.as.mutation(api.agentRuntime.editMemory, { companyId: s.companyId, memoryId, text: "We never clean on Sundays or holidays." });
      const [edited] = await s.as.query(api.agentRuntime.memories, { companyId: s.companyId });
      expect(edited).toEqual(expect.objectContaining({ text: "We never clean on Sundays or holidays.", source: "owner", scope: "company" }));
      // The edit replaced the memory: the new row is the one to delete.
      expect(edited!.memoryId).not.toBe(memoryId);
      await s.as.mutation(api.agentRuntime.deleteMemory, { companyId: s.companyId, memoryId: edited!.memoryId });
      expect(await s.as.query(api.agentRuntime.memories, { companyId: s.companyId })).toEqual([]);
    });

    it("Edit and approve carries out exactly the edited words, once, and checks the edit like the agent's own", async () => {
      const s = await setup();
      await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true });
      await s.event("application.received");
      const runId = (await s.runs())[0]._id as Id<"agentRuns">;
      await s.t.mutation(internal.agents.runtime.loop.callTool, { runId, call: { id: "c1", name: "t_send", input: { to: "maya@example.com", body: "Thanks for applying." } } });
      const approval = await s.t.run(async (ctx) => (await ctx.db.query("approvals").collect())[0]);
      expect(await s.as.query(api.agentRuntime.proposal, { companyId: s.companyId, approvalId: approval._id })).toMatchObject({ tool: "t_send", editable: ["body"], input: { body: "Thanks for applying." } });
      expect(await refusal(s.as.mutation(api.agentRuntime.editProposal, { companyId: s.companyId, approvalId: approval._id, changes: { body: "I'm a real person and we guarantee you the job." } }))).toBeTruthy();
      expect(await refusal(s.as.mutation(api.agentRuntime.editProposal, { companyId: s.companyId, approvalId: approval._id, changes: { to: "someone@else.example" } }))).toContain("can't be edited");
      await s.as.mutation(api.agentRuntime.editProposal, { companyId: s.companyId, approvalId: approval._id, changes: { body: "Thanks for applying, Maya. We'll be in touch this week." } });
      await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
      expect(sent).toEqual(["Thanks for applying, Maya. We'll be in touch this week."]);
      const detail = await s.as.query(api.agentRuntime.run, { companyId: s.companyId, runId });
      expect(detail.steps.map((step) => step.decision)).toContain("executed");
      const metrics = await s.as.query(api.agentRuntime.metrics, { companyId: s.companyId });
      expect(metrics.agents.find((a) => a.agent === "recruiter")).toMatchObject({ runs: 1, proposed: 1, approvalRate: 100 });
    });
  });
});
