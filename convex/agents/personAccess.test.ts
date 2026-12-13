/**
 * @vitest-environment edge-runtime
 *
 * Work a person asked an agent for stops once that person no longer has access (section 18: permissions are read again
 * immediately before anything consequential, delayed and scheduled work included):
 * - removed from the company: the agent's own actions are refused, even on Act;
 * - the Owner takes away the area an agent works in: the same;
 * - an approval decided after they left does not carry it out for them;
 * - a repeating task they set up stops by itself, and says why;
 * - a follow-up they scheduled is stopped before its first model turn;
 * - work nobody asked for (events, schedules) is not affected;
 * - stopping an agent in its chat, or deleting the chat, withdraws what it proposed and nobody decided (section 17:
 *   nothing continues after a person cancels it).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, readyMessaging, start, type T } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setPermission } from "../lib/compliance/permissions";
import type { Level } from "../lib/permissionCatalog";
import type { Agent } from "../lib/statuses";
import { THREAD_PREFIX } from "./chat/feed";
import { PERSON_GONE, PERSON_NO_ACCESS } from "./runtime/person";
import { resetMockAgentLLM } from "./runtime/providers/mock";
import { setTestTools } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";
import { defineTool } from "./runtime/tool";

const executed: string[] = [];

const SEND = defineTool({
  name: "t_send",
  agent: "recruiter",
  description: "Send a message",
  risk: "external_send",
  action: "recruiter.reply_inquiry",
  input: { type: "object", properties: { to: { type: "string" }, body: { type: "string" } } },
  async review(_ctx, input) {
    return { summary: `Email ${input.to}`, recipient: String(input.to), recipientOnRecord: true };
  },
  async execute(_ctx, input) {
    executed.push(`send:${input.to}`);
    return { ok: true, summary: `Sent to ${input.to}` };
  },
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  await readyMessaging(t, companyId);
  const ownerId = await t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique())!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
    const applicantId = await ctx.db.insert("applicants", { companyId, name: "Maya", email: "maya@example.com", createdAt: Date.now() });
    await setPermission(ctx as unknown as MutationCtx, { companyId, recipient: { kind: "applicant", id: applicantId }, channel: "email", category: "recruiting", status: "granted", source: "job_application", evidence: "Applied.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } });
    return (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id;
  });
  const manager = await addMember(t, as, companyId, "manager-m", "manager");
  const managerId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect()).find((m) => m.email === "manager-m@example.com")!._id);
  const level = (action: string, value: Level) =>
    t.run(async (ctx) => {
      const row = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", companyId).eq("action", action)).unique();
      if (row) await ctx.db.delete(row._id);
      await ctx.db.insert("permissions", { companyId, action, level: value, updatedBy: ownerId, updatedAt: Date.now() });
    });
  /** A run the manager asked for, as agent chat starts one. */
  const askedBy = (memberId: Id<"members">, agent: Agent, dedupKey: string, delayMs?: number) =>
    t.run((ctx) =>
      enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey: `chat:${dedupKey}`, dedupKey, goal: "Reply to Maya.", requestedBy: { memberId, via: "person" }, ...(delayMs ? { delayMs } : {}) }),
    );
  const call = (runId: Id<"agentRuns">, id: string, input: unknown) => t.mutation(internal.agents.runtime.loop.callTool, { runId, call: { id, name: "t_send", input } });
  return { t, as, companyId, ownerId, manager, managerId, level, askedBy, call };
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const MAYA = { to: "maya@example.com", body: "Thanks for applying." };

describe("agent work stops for a person who no longer has access", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    executed.length = 0;
    setTestTools("recruiter", [SEND]);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
    setTestTools("recruiter", null);
  });

  it("acts for the person while they have access, and refuses once they are removed, even on Act", async () => {
    const s = await setup();
    await s.level("recruiter.reply_inquiry", "execute");
    const { runId } = (await s.askedBy(s.managerId, "recruiter", "chat-1"))!;
    expect(await s.call(runId, "c1", MAYA)).toMatchObject({ isError: false });
    expect(executed).toEqual(["send:maya@example.com"]);

    await s.as.mutation(api.members.remove, { companyId: s.companyId, memberId: s.managerId });
    const refused = await s.call(runId, "c2", MAYA);
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain(PERSON_GONE);
    expect(executed).toEqual(["send:maya@example.com"]);
    // Nothing new is started for them either.
    expect(await s.askedBy(s.managerId, "recruiter", "chat-2")).toBeNull();
  });

  it("refuses once the Owner takes away the area the agent works in", async () => {
    const s = await setup();
    await s.level("recruiter.reply_inquiry", "execute");
    const { runId } = (await s.askedBy(s.managerId, "recruiter", "chat-1"))!;
    await s.as.mutation(api.members.setAreas, { companyId: s.companyId, memberId: s.managerId, areas: ["operations"] });
    const refused = await s.call(runId, "c1", MAYA);
    expect(refused.content).toContain(PERSON_NO_ACCESS);
    expect(executed).toEqual([]);
  });

  it("does not carry out an approval for someone who left after it was asked for", async () => {
    const s = await setup();
    await s.level("recruiter.reply_inquiry", "propose");
    const { runId } = (await s.askedBy(s.managerId, "recruiter", "chat-1"))!;
    const { approvalId } = await s.call(runId, "c1", MAYA);
    expect(approvalId).toBeDefined();
    await s.as.mutation(api.members.remove, { companyId: s.companyId, memberId: s.managerId });
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approvalId as Id<"approvals">, decision: "approved" });
    await settle(s.t);
    expect(executed).toEqual([]);
    const approval = await s.t.run(async (ctx) => (await ctx.db.get(approvalId as Id<"approvals">))!);
    expect(approval.carriedOut).toMatchObject({ ok: false, detail: PERSON_GONE });
  });

  it("stops a follow-up before its first model turn, and a repeating task for good", async () => {
    const s = await setup();
    // A follow-up the manager's chat scheduled for later: the run exists now, its loop starts later.
    const later = (await s.askedBy(s.managerId, "recruiter", "follow-up", 60 * 60_000))!;
    const routineId = await s.t.run(async (ctx) =>
      ctx.db.insert("agentRoutines", { companyId: s.companyId, agent: "recruiter", note: "Check new applicants.", everyHours: 24, nextAt: Date.now() + 60 * 60_000, until: Date.now() + 30 * 24 * 60 * 60_000, timesRun: 0, active: true, requestedBy: { memberId: s.managerId, via: "person" }, createdByRun: later.runId, createdAt: Date.now() }),
    );
    await s.t.run((ctx) => ctx.scheduler.runAt(Date.now() + 60 * 60_000, internal.agents.runtime.routines.fire, { routineId }));
    await s.as.mutation(api.members.remove, { companyId: s.companyId, memberId: s.managerId });
    await settle(s.t);

    const run = await s.t.run(async (ctx) => (await ctx.db.get(later.runId))!);
    expect(run.status).toBe("stopped");
    expect(run.turns).toBe(0);
    const routine = await s.t.run(async (ctx) => (await ctx.db.get(routineId))!);
    expect(routine).toMatchObject({ active: false, timesRun: 0, stoppedWhy: PERSON_GONE });
    const runs = await s.t.run(async (ctx) => ctx.db.query("agentRuns").collect());
    expect(runs).toHaveLength(1);
  });

  it("leaves work nobody asked for, and the Owner's own requests, as they were", async () => {
    const s = await setup();
    await s.level("recruiter.reply_inquiry", "execute");
    await s.as.mutation(api.members.remove, { companyId: s.companyId, memberId: s.managerId });
    await s.t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent: "recruiter", enabled: true, updatedAt: Date.now() }));
    const event = (await s.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent: "recruiter", trigger: { kind: "event", name: "test" }, entityKey: "applications:1", dedupKey: "event-1", goal: "Reply to Maya." })))!;
    expect(await s.call(event.runId, "c1", MAYA)).toMatchObject({ isError: false });
    const owner = (await s.askedBy(s.ownerId, "recruiter", "owner-chat"))!;
    expect(await s.call(owner.runId, "c1", { ...MAYA, body: "Hello again." })).toMatchObject({ isError: false });
    expect(executed).toEqual(["send:maya@example.com", "send:maya@example.com"]);
  });

  it("withdraws what a stopped or deleted chat proposed, so approving it later does nothing", async () => {
    const s = await setup();
    await s.level("recruiter.reply_inquiry", "propose");
    const chat = async (title: string) => {
      const threadId = await s.t.run((ctx) => ctx.db.insert("agentThreads", { companyId: s.companyId, agent: "recruiter", kind: "chat", memberId: s.managerId, title, lastAt: Date.now(), createdAt: Date.now() }));
      const { runId } = (await s.t.run((ctx) =>
        enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent: "recruiter", trigger: { kind: "manual", name: "chat", ref: { table: "agentThreads", id: threadId } }, entityKey: `${THREAD_PREFIX}${threadId}`, dedupKey: title, goal: "Reply to Maya.", requestedBy: { memberId: s.managerId, via: "person" } }),
      ))!;
      const { approvalId } = await s.call(runId, "c1", MAYA);
      return { threadId, runId, approvalId: approvalId as Id<"approvals"> };
    };

    const stopped = await chat("stopped");
    await s.manager.mutation(api.agentChat.stop, { companyId: s.companyId, threadId: stopped.threadId });
    const deleted = await chat("deleted");
    await s.manager.mutation(api.agentChat.remove, { companyId: s.companyId, threadId: deleted.threadId });

    for (const { approvalId, runId } of [stopped, deleted]) {
      const approval = await s.t.run(async (ctx) => (await ctx.db.get(approvalId))!);
      expect(approval).toMatchObject({ status: "skipped", decidedBy: s.managerId, carriedOut: { ok: false } });
      expect(approval.note).toMatch(/^Withdrawn: manager-m (stopped this work|deleted the chat)/);
      await expect(s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId, decision: "approved" })).rejects.toThrow(/already skipped/);
      expect(await s.t.run(async (ctx) => (await ctx.db.get(runId))!.waitingOn)).toEqual([]);
    }
    await settle(s.t);
    expect(executed).toEqual([]);
  });
});
