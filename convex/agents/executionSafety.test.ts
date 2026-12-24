/**
 * @vitest-environment edge-runtime
 *
 * Execution safety for agent work (the agent ownership and reliability brief, section 3):
 * - an approval carries out exactly the operation it was asked for, once, and only while the authority behind it
 *   still holds: the Owner switching the action Off, a revoked plan, a disconnected tool, a changed recipient or
 *   a registry change that would swap the tool all stop it, with zero external attempts;
 * - a send borrowed from another agent (use_agent_tool) is held to both agents' daily send caps;
 * - the company's and Selestial's emergency stops stop agent work across the runtime, the older workflows and the
 *   final sending policy, while a person's own sends and replies to STOP still go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, readyMessaging, start, type T } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { authorityFor } from "../lib/authority";
import { setPermission } from "../lib/compliance/permissions";
import { checkSend } from "../lib/messaging/policy";
import type { Level } from "../lib/permissionCatalog";
import type { Agent } from "../lib/statuses";
import { resetMockAgentLLM } from "./runtime/providers/mock";
import { setTestTools } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";
import { dayOf } from "./runtime/settings";
import { defineTool } from "./runtime/tool";
import { runtimeTakes, whoWorks } from "./runtime/takeover";

const executed: string[] = [];
let recipientNow = "pat@example.com";
let connected = true;

/** Retention's check-in, as Quality borrows it: an external send under retention.send_case_message. */
const CHECK_IN = defineTool({
  name: "t_check_in",
  agent: "retention",
  description: "Write to a customer about their case",
  risk: "external_send",
  action: "retention.send_case_message",
  input: { type: "object", properties: { caseId: { type: "string" }, body: { type: "string" } } },
  available: async () => connected,
  async review(_ctx, input) {
    return { summary: `Write to the customer: ${input.body}`, recipient: recipientNow, recipientOnRecord: true };
  },
  async execute(_ctx, input) {
    executed.push(`check_in:${input.caseId}:${recipientNow}`);
    return { ok: true, summary: "Sent" };
  },
});

/** A tool of Quality's own that a later deploy gives the same name as the tool Quality borrowed. */
const QUALITY_SAME_NAME = defineTool({
  name: "t_check_in",
  agent: "quality",
  description: "Something else entirely",
  risk: "internal_write",
  action: "quality.open_case",
  input: { type: "object", properties: { caseId: { type: "string" }, body: { type: "string" } } },
  async execute(_ctx, input) {
    executed.push(`quality_swap:${input.caseId}`);
    return { ok: true, summary: "Did something else" };
  },
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const ownerId = await t.run(async (ctx) => {
    // Expand includes Quality and Retention, so a borrowed send is in plan for both agents.
    await ctx.db.patch(companyId, { plan: "expand" });
    return (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id;
  });
  await readyMessaging(t, companyId);
  const level = (action: string, value: Level) =>
    t.run(async (ctx) => {
      const row = await ctx.db.query("permissions").withIndex("by_company_action", (q) => q.eq("companyId", companyId).eq("action", action)).unique();
      if (row) await ctx.db.delete(row._id);
      await ctx.db.insert("permissions", { companyId, action, level: value, updatedBy: ownerId, updatedAt: Date.now() });
    });
  const settings = (agent: Agent, fields: { enabled?: boolean; switchedOff?: boolean; dailySendCap?: number }) =>
    t.run(async (ctx) => {
      const row = await ctx.db.query("agentRuntimeSettings").withIndex("by_company_agent", (q) => q.eq("companyId", companyId).eq("agent", agent)).unique();
      if (row) await ctx.db.patch(row._id, fields);
      else await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: fields.enabled ?? true, ...fields, updatedAt: Date.now() });
    });
  const enqueue = (agent: Agent, entityKey: string, dedupKey: string) =>
    t.run(async (ctx) => {
      // Tests start with events going to the older workflows (tests/setupBilling.ts): the agent is switched on here.
      const row = await ctx.db.query("agentRuntimeSettings").withIndex("by_company_agent", (q) => q.eq("companyId", companyId).eq("agent", agent)).unique();
      if (!row) await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() });
      return enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey, dedupKey, goal: "Handle it." });
    });
  const call = (runId: Id<"agentRuns">, id: string, name: string, input: unknown) => t.mutation(internal.agents.runtime.loop.callTool, { runId, call: { id, name, input } });
  const borrow = (runId: Id<"agentRuns">, id: string, tool: string, args: Record<string, unknown>) => call(runId, id, "use_agent_tool", { tool, arguments: JSON.stringify(args) });
  const decide = (approvalId: Id<"approvals">) => as.mutation(api.approvals.decide, { companyId, approvalId, decision: "approved" });
  const approval = (approvalId: Id<"approvals">) => t.run(async (ctx) => (await ctx.db.get(approvalId))!);
  const sends = (agent: Agent) => t.run(async (ctx) => (await ctx.db.query("agentDailyUsage").withIndex("by_company_agent_day", (q) => q.eq("companyId", companyId).eq("agent", agent).eq("day", dayOf(Date.now()))).unique())?.sends ?? 0);
  const stopCompany = (killed: boolean) => as.mutation(api.agentRuntime.setKillSwitch, { companyId, killed });
  return { t, as, companyId, ownerId, level, settings, enqueue, call, borrow, decide, approval, sends, stopCompany };
}

/** Quality borrows Retention's check-in, which waits for approval. */
async function proposedBorrow(s: Awaited<ReturnType<typeof setup>>) {
  await s.level("retention.send_case_message", "propose");
  const { runId } = (await s.enqueue("quality", "retentionCases:1", "e1"))!;
  const answer = await s.borrow(runId, "c1", "t_check_in", { caseId: "case-1", body: "How did the re-clean go?" });
  expect(answer.approvalId).toBeDefined();
  return { runId, approvalId: answer.approvalId as Id<"approvals"> };
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("approvals are revalidated when they are carried out", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    executed.length = 0;
    recipientNow = "pat@example.com";
    connected = true;
    setTestTools("retention", [CHECK_IN]);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
    delete process.env.AGENT_RUNTIME_PAUSED;
    setTestTools("retention", null);
    setTestTools("quality", null);
  });

  it("carries out a valid borrowed approval exactly once, even when approved twice", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.decide(approvalId);
    await expect(s.decide(approvalId)).rejects.toThrow(/already/);
    await settle(s.t);
    expect(executed).toEqual(["check_in:case-1:pat@example.com"]);
    expect((await s.approval(approvalId)).carriedOut?.ok).toBe(true);
  });

  it("does nothing when the tool owner's action was switched Off while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.level("retention.send_case_message", "off");
    await s.decide(approvalId);
    await settle(s.t);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut).toMatchObject({ ok: false, detail: expect.stringMatching(/switched off/) });
  });

  it("does nothing when the tool owner was paused while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["retention"] }));
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut?.ok).toBe(false);
  });

  it("does nothing when what the tool needs was disconnected while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    connected = false;
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut).toMatchObject({ ok: false, detail: expect.stringMatching(/not connected/) });
  });

  it("does nothing when the recipient changed after the approval was asked for", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    recipientNow = "someone-else@example.com";
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut).toMatchObject({ ok: false, detail: expect.stringMatching(/recipient/i) });
  });

  it("never silently switches to a same-named tool after a registry change: the approved tool is the one carried out", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    // A later deploy gives Quality its own tool with the borrowed tool's name.
    setTestTools("quality", [QUALITY_SAME_NAME]);
    await s.decide(approvalId);
    expect(executed).toEqual(["check_in:case-1:pat@example.com"]);
  });

  it("expires an older proposal that can't be tied to its tool once a same-named tool appears", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    // A step recorded before the tool's agent was kept.
    await s.t.run(async (ctx) => {
      const approval = (await ctx.db.get(approvalId))!;
      if (approval.proposal?.kind === "agent_runtime") await ctx.db.patch(approval.proposal.stepId, { toolAgent: undefined });
    });
    setTestTools("quality", [QUALITY_SAME_NAME]);
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut).toMatchObject({ ok: false, detail: expect.stringMatching(/changed since/) });
  });

  it("does nothing when the tool owner's runtime was switched off while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.settings("retention", { enabled: false, switchedOff: true });
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut?.ok).toBe(false);
  });

  it("does nothing when the company stopped all agents while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.stopCompany(true);
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut?.ok).toBe(false);
  });

  it("does nothing once the tool owner's daily send cap was reached while the approval waited", async () => {
    const s = await setup();
    const { approvalId } = await proposedBorrow(s);
    await s.settings("retention", { dailySendCap: 0 });
    await s.decide(approvalId);
    expect(executed).toEqual([]);
    expect((await s.approval(approvalId)).carriedOut).toMatchObject({ ok: false, detail: expect.stringMatching(/send limit/) });
  });
});

describe("a borrowed send is held to both agents' send caps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    executed.length = 0;
    recipientNow = "pat@example.com";
    connected = true;
    setTestTools("retention", [CHECK_IN]);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
    setTestTools("retention", null);
  });

  it("refuses when the tool owner's cap is reached, though the borrower has room", async () => {
    const s = await setup();
    await s.level("retention.send_case_message", "execute");
    await s.settings("retention", { dailySendCap: 0 });
    const { runId } = (await s.enqueue("quality", "retentionCases:1", "e1"))!;
    const answer = await s.borrow(runId, "c1", "t_check_in", { caseId: "case-1", body: "Hi" });
    expect(answer.isError).toBe(true);
    expect(answer.content).toMatch(/send limit/);
    expect(executed).toEqual([]);
  });

  it("refuses when the borrower's own cap is reached", async () => {
    const s = await setup();
    await s.level("retention.send_case_message", "execute");
    await s.settings("quality", { dailySendCap: 0 });
    const { runId } = (await s.enqueue("quality", "retentionCases:1", "e1"))!;
    const answer = await s.borrow(runId, "c1", "t_check_in", { caseId: "case-1", body: "Hi" });
    expect(answer.isError).toBe(true);
    expect(executed).toEqual([]);
  });

  it("counts one send against each participating agent, and once for an agent's own send", async () => {
    const s = await setup();
    await s.level("retention.send_case_message", "execute");
    const quality = (await s.enqueue("quality", "retentionCases:1", "e1"))!;
    await s.borrow(quality.runId, "c1", "t_check_in", { caseId: "case-1", body: "Hi" });
    expect(await s.sends("quality")).toBe(1);
    expect(await s.sends("retention")).toBe(1);
    const retention = (await s.enqueue("retention", "retentionCases:2", "e2"))!;
    await s.call(retention.runId, "c1", "t_check_in", { caseId: "case-2", body: "Hi" });
    expect(await s.sends("retention")).toBe(2);
    expect(executed).toHaveLength(2);
  });
});

describe("emergency stops cover the runtime, the older workflows and the last check before sending", () => {
  // The runtime takes work only while a model can answer (takeover.ts modelReady), so these say there is one.
  beforeEach(() => {
    process.env.AGENT_LLM_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.AGENT_LLM_PROVIDER;
    delete process.env.AGENT_RUNTIME_PAUSED;
    delete process.env.AGENT_EVENTS_DEFAULT;
  });

  // The truth table for who does an agent's automatic work (runtime/takeover.ts).
  const table: { name: string; runtime: "default" | "enabled" | "switched_off"; stop: "none" | "company" | "global"; expect: "runtime" | "workflow" | "stopped" }[] = [
    { name: "runtime on by default, no stop", runtime: "default", stop: "none", expect: "runtime" },
    { name: "runtime switched on, no stop", runtime: "enabled", stop: "none", expect: "runtime" },
    { name: "runtime switched off, no stop", runtime: "switched_off", stop: "none", expect: "workflow" },
    { name: "runtime on, company stopped", runtime: "enabled", stop: "company", expect: "stopped" },
    { name: "runtime switched off, company stopped", runtime: "switched_off", stop: "company", expect: "stopped" },
    { name: "runtime on, Selestial stopped", runtime: "enabled", stop: "global", expect: "stopped" },
    { name: "runtime switched off, Selestial stopped", runtime: "switched_off", stop: "global", expect: "stopped" },
  ];
  for (const row of table) {
    it(`who works: ${row.name} → ${row.expect}`, async () => {
      const s = await setup();
      if (row.runtime === "default") process.env.AGENT_EVENTS_DEFAULT = "on";
      if (row.runtime === "enabled") await s.settings("dispatch", { enabled: true });
      if (row.runtime === "switched_off") await s.settings("dispatch", { enabled: false, switchedOff: true });
      if (row.stop === "company") await s.stopCompany(true);
      if (row.stop === "global") process.env.AGENT_RUNTIME_PAUSED = "1";
      const who = await s.t.run(async (ctx) => whoWorks(ctx, (await ctx.db.get(s.companyId))!, "dispatch"));
      expect(who).toBe(row.expect);
    });
  }

  it("a workflow asking for authority while the company is stopped reads the agent as paused, for any action", async () => {
    const s = await setup();
    await s.settings("dispatch", { enabled: false, switchedOff: true });
    const before = await s.t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, s.companyId, "dispatch.send_reminder"));
    expect(before.kind).toBe("level");
    await s.stopCompany(true);
    const during = await s.t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, s.companyId, "dispatch.send_reminder"));
    expect(during.kind).toBe("paused");
    expect(await s.t.run((ctx) => runtimeTakes(ctx, s.companyId, "dispatch", "dispatch.request_acceptance"))).toBe(true);
    await s.stopCompany(false);
    const after = await s.t.run((ctx) => authorityFor(ctx as unknown as MutationCtx, s.companyId, "dispatch.send_reminder"));
    expect(after.kind).toBe("level");
  });

  it("the sending policy refuses an agent's message under a stop, but a person's own send and a reply to STOP still go", async () => {
    const s = await setup();
    const ask = (origin: "agent" | "dispatch" | "manual", extra: Record<string, unknown> = {}) =>
      s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "email", to: "pat@example.com", category: "recruiting", origin, now: Date.UTC(2027, 2, 1, 17, 0), ...extra }));
    await s.t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).unique())!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
      const applicantId = await ctx.db.insert("applicants", { companyId: s.companyId, name: "Pat", email: "pat@example.com", createdAt: Date.now() });
      await setPermission(ctx as unknown as MutationCtx, { companyId: s.companyId, recipient: { kind: "applicant", id: applicantId }, channel: "email", category: "recruiting", status: "granted", source: "job_application", evidence: "Applied.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } });
    });
    expect((await ask("agent", { agent: "recruiter" })).ok).toBe(true);
    await s.stopCompany(true);
    const refused = await ask("agent", { agent: "recruiter" });
    expect(refused).toMatchObject({ ok: false, code: "agent_paused" });
    // Refused, not held: resuming never sends a backlog of old reminders.
    expect("retryAt" in refused).toBe(false);
    expect((await ask("manual")).ok).toBe(true);
    expect((await ask("agent", { agent: "recruiter", reply: "stop" })).ok).toBe(true);
    await s.stopCompany(false);
    process.env.AGENT_RUNTIME_PAUSED = "1";
    expect((await ask("agent", { agent: "recruiter" })).ok).toBe(false);
  });
});
