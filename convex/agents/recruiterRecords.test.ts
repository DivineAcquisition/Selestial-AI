/**
 * @vitest-environment edge-runtime
 *
 * Recruiter keeping the applicant list in order, as production asked of it: match an application to a role, and
 * clear out pending applicants with the Owner's approval.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { emailsTo, flush, indeedApplication, recruiterTestEnv, setup, type Setup } from "../../tests/recruiterHarness";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Agent } from "../lib/statuses";
import { mockOutbox } from "../lib/messaging/provider";
import { SYSTEM } from "../lib/recruiter/applications";
import { recordTextConsent } from "../lib/recruiter/consent";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { enqueueAgentRun } from "./runtime/runs";

describe("Recruiter's applicant records", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    undo();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function run(s: Setup, script: typeof mockAgentLLM.script, key: string, agent: Agent = "recruiter") {
    await s.t.run(async (ctx) => {
      const rows = await ctx.db.query("agentRuntimeSettings").collect();
      if (!rows.some((row) => row.agent === agent)) await ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent, enabled: true, updatedAt: Date.now() });
    });
    mockAgentLLM.script = script;
    const queued = await s.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey: `${agent}:${key}`, dedupKey: key, goal: "Do what was asked." }));
    for (let i = 0; i < 20; i += 1) {
      await flush(s.t);
      const row = await s.t.run((ctx) => ctx.db.get(queued!.runId));
      if (row && row.status !== "queued" && row.status !== "running") break;
    }
    const steps = await s.t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", queued!.runId)).collect());
    return steps.filter((step) => step.kind === "tool");
  }

  it("matches an unmatched application to a role", async () => {
    const s = await setup();
    await s.receive(indeedApplication());
    const [row] = await s.applications();
    await s.t.run((ctx) => ctx.db.patch(row.applicationId, { needId: undefined }));
    const [step] = await run(s, [{ toolCalls: [{ name: "assign_role", input: { applicationId: row.applicationId, needId: s.needId } }] }, { text: "Matched." }], "assign");
    expect(step.decision, step.why).toBe("executed");
    const after = await s.t.run(async (ctx) => (await ctx.db.get(row.applicationId as Id<"applications">))!);
    expect(after.needId).toBe(s.needId);
  }, 30_000);

  it("closes pending applications in bulk only once the Owner approves, contacting no one", async () => {
    const s = await setup();
    await s.receive(indeedApplication());
    const before = await s.applications();
    expect(before.length).toBeGreaterThan(0);
    const [step] = await run(s, [{ toolCalls: [{ name: "close_applications", input: { stages: ["received", "invitation_awaiting_approval", "contact_needed"], reason: "other" } }] }, { text: "Waiting for the Owner." }], "close");
    expect(step.decision, step.why).toBe("proposed");
    const approval = (await s.approvals()).find((row) => row.action === "recruiter.close_applications")!;
    expect(approval.summary).toContain("Nobody is contacted");
    // Nothing changed yet.
    expect((await s.applications()).every((row) => row.stage !== "closed")).toBe(true);
    await s.decide(approval._id);
    for (let i = 0; i < 5; i += 1) await flush(s.t);
    const after = await s.t.run((ctx) => ctx.db.query("applications").collect());
    expect(after.every((row) => row.stage === "closed")).toBe(true);
  }, 30_000);

  it("texts the application link when asked, only to an applicant who agreed to texts, after a person approves", async () => {
    const s = await setup();
    await s.receive(indeedApplication());
    const [row] = await s.applications();
    const application = await s.t.run(async (ctx) => (await ctx.db.get(row.applicationId))!);
    // Not agreed yet: refused, nothing sent.
    const [refused] = await run(s, [{ toolCalls: [{ name: "send_application_invitation", input: { applicationId: row.applicationId, by: "text" } }] }, { text: "Can't." }], "text-1");
    expect(refused.decision).toBe("refused");
    expect(refused.why).toContain("has not agreed to be texted");
    await s.t.run(async (ctx) => {
      await ctx.db.patch(application.applicantId, { smsConsent: { at: Date.now(), wording: "I agree to receive texts.", phone: "15125550142" } });
      await recordTextConsent(ctx, (await ctx.db.get(application.applicantId))!, true, SYSTEM);
    });
    const [step] = await run(s, [{ toolCalls: [{ name: "send_application_invitation", input: { applicationId: row.applicationId, by: "text" } }] }, { text: "Waiting." }], "text-2");
    expect(step.decision, step.why).toBe("proposed");
    expect(mockOutbox).toEqual([]);
    const approval = (await s.approvals()).find((item) => item.action === "recruiter.send_invitation" && item.summary.startsWith("Text"))!;
    await s.decide(approval._id);
    for (let i = 0; i < 5; i += 1) await flush(s.t);
    expect(mockOutbox).toHaveLength(1);
    expect(mockOutbox[0]).toMatchObject({ to: "+15125550142" });
    expect(emailsTo("maria.lopez@example.test")).toHaveLength(0);
  }, 30_000);

  it("lets another agent use Recruiter's tools, under Recruiter's own permissions and approvals", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
    await s.receive(indeedApplication());
    const [row] = await s.applications();
    await s.t.run((ctx) => ctx.db.patch(row.applicationId, { needId: undefined }));
    // Sales matches the application to the role with Recruiter's own tool.
    const [matched] = await run(s, [{ toolCalls: [{ name: "use_agent_tool", input: { tool: "assign_role", arguments: JSON.stringify({ applicationId: row.applicationId, needId: s.needId }) } }] }, { text: "Matched." }], "lend-1", "sales");
    expect(matched.tool).toBe("assign_role");
    expect(matched.decision, matched.why).toBe("executed");
    expect((await s.t.run((ctx) => ctx.db.get(row.applicationId)))!.needId).toBe(s.needId);
    // A held action waits for the Owner exactly as it would for Recruiter, and the approval carries it out.
    const [held] = await run(s, [{ toolCalls: [{ name: "use_agent_tool", input: { tool: "close_applications", arguments: JSON.stringify({ applicationIds: [row.applicationId], reason: "other" }) } }] }, { text: "Waiting." }], "lend-2", "sales");
    expect(held.decision, held.why).toBe("proposed");
    const approval = (await s.approvals()).find((item) => item.action === "recruiter.close_applications")!;
    await s.decide(approval._id);
    for (let i = 0; i < 5; i += 1) await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(row.applicationId)))!.stage).toBe("closed");
  }, 30_000);

  it("refuses another agent's tool while that agent is paused, and explains an unknown one", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
    await s.receive(indeedApplication());
    const [row] = await s.applications();
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["recruiter"] }));
    const steps = await run(
      s,
      [
        { toolCalls: [{ name: "use_agent_tool", input: { tool: "close_applications", arguments: JSON.stringify({ applicationIds: [row.applicationId], reason: "other" }) } }] },
        { toolCalls: [{ name: "use_agent_tool", input: { tool: "no_such_tool" } }] },
        { text: "Done." },
      ],
      "lend-3",
      "sales",
    );
    expect(steps[0].decision).toMatch(/blocked|refused/);
    expect(steps[0].why).toContain("paused");
    expect(steps[1].decision).toBe("invalid");
    expect((await s.t.run((ctx) => ctx.db.get(row.applicationId)))!.stage).not.toBe("closed");
  }, 30_000);
});
