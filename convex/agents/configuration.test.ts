/**
 * @vitest-environment edge-runtime
 *
 * Configuration from Recruiter's own chat (docs/chat/configuration-actions.md): Recruiter prepares and publishes its
 * hiring setup with the same shared actions the setup workspace and Company Chat use, as the person who asked, under
 * the runtime gate. Background work acts for nobody; a stale request, a lost plan, a manager's request and another
 * company's member are all refused; publishing waits for the Owner's approval of the exact preview.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { RECRUITER_SETUP_ALLOWANCE } from "../lib/billing/allowance";
import { RECRUITER_SETUP_ACTIONS } from "../lib/actions/recruiterSetup";
import { CONFIGURATION_ACTIONS } from "../lib/actions/registry";
import { authorize, defineAction } from "../lib/actions/contract";
import { actionDef } from "../lib/permissionCatalog";
import { ALL_TOOLS } from "../lib/chat/tools";
import { STALE_SETUP } from "../lib/recruiter/setupWork";
import { STALE_APPROVAL } from "./runtime/approvals";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { toolsFor } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";

type T = ReturnType<typeof start>;
type As = ReturnType<T["withIdentity"]>;

async function world(subject = "owner-a", name = "Alpha Cleaning") {
  const t = start();
  const { as, companyId } = await company(t, subject, name);
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "recruiter" }));
  await as.mutation(api.agentRuntime.setAgent, { companyId, agent: "recruiter", enabled: true });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, as, companyId, settle };
}
type World = Awaited<ReturnType<typeof world>>;

const workspace = async (w: World) => {
  await w.as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
  return (await w.as.query(api.recruiterSetup.workspace, { companyId: w.companyId })).setup!;
};

async function ask(w: World, text: string, as: As = w.as) {
  const { threadId } = await as.mutation(api.agentChat.send, { companyId: w.companyId, agent: "recruiter", text });
  await w.settle();
  const message = await w.t.run(async (ctx) => ctx.db.query("agentThreadMessages").withIndex("by_thread_created", (q) => q.eq("threadId", threadId)).first());
  const runId = message!.runId!;
  const run = (await w.t.run((ctx) => ctx.db.get(runId)))!;
  const steps = await w.t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", runId)).collect());
  return { threadId, run, steps, tool: (name: string) => steps.find((step) => step.kind === "tool" && step.tool === name)! };
}

async function ownerId(w: World): Promise<Id<"members">> {
  return w.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", w.companyId)).first())!._id);
}

/** A role with everything the Owner must say, so it can be published, prepared through the workspace's own controls. */
async function readyRole(w: World) {
  await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "residential" });
  await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] });
  await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, openings: 1, engagement: "employee", location: "Austin, TX", requiredAvailability: "Weekdays", responsibilities: "Clean homes." });
  const ready = await workspace(w);
  expect(ready.readiness.canPublish).toBe(true);
  return ready;
}

describe("configuration from Recruiter's chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("offers the same setup actions in Company Chat and in Recruiter's chat, and only to Recruiter", () => {
    const names = RECRUITER_SETUP_ACTIONS.map((action) => action.tool);
    const chat = new Set(ALL_TOOLS.map((tool) => tool.name));
    const recruiter = new Set(toolsFor("recruiter").map((tool) => tool.name));
    for (const name of names) {
      expect(chat.has(name)).toBe(true);
      expect(recruiter.has(name)).toBe(true);
      expect(toolsFor("sales").some((tool) => tool.name === name)).toBe(false);
    }
    // Every change an agent may ask for names a catalog action, so the Owner's level for it applies; nothing changes live
    // without its exact preview. Services are Sales's own setup; Sales publishes booking forms with its own tool.
    for (const action of CONFIGURATION_ACTIONS) {
      if (action.risk !== "read" && action.agents.length) for (const agent of action.agents) expect(actionDef(action.catalogActionFor?.(agent) ?? action.catalogAction!), action.id).toBeTruthy();
      if (action.domain === "booking" && action.risk !== "read") expect(action.agents).toEqual([]);
      if (action.domain === "services" && action.risk !== "read") expect(action.agents).toEqual(["sales"]);
      if (action.risk === "live") expect(action.approval).toBe("exact_preview");
    }
    expect(() => defineAction({ ...RECRUITER_SETUP_ACTIONS[1], id: "x", risk: "live", approval: "none" })).toThrow(/exact preview/);
  });

  it("keeps one reviewed weekend application across chat, controls, publication and a role switch", async () => {
    const w = await world();
    const { companyId, as } = w;
    const { revision } = await workspace(w);
    resetMockAgentLLM([
      { toolCalls: [{ name: "save_role_draft", input: { revision, kind: "residential", title: "Weekend cleaner", location: "Baltimore", openings: 2, engagement: "employee", requiredAvailability: "Saturday", responsibilities: "Clean homes." } }] },
      { toolCalls: [{ name: "edit_application", input: { revision, ops: [
        { op: "shorten" },
        { op: "add_question", kind: "number", label: "Years of cleaning experience?" },
        { op: "add_question", kind: "yes_no", label: "Available on Sunday?", required: true },
      ] } }] },
      { text: "Draft ready for review." },
    ]);
    const request = { companyId, agent: "recruiter" as const, text: "Create a short application for weekend cleaners in Baltimore. Ask about experience and availability.", clientKey: "weekend-application-01" };
    const { threadId } = await as.mutation(api.agentChat.send, request);
    await w.settle();
    expect(await as.mutation(api.agentChat.send, request)).toMatchObject({ threadId, duplicate: true });
    const first = await workspace(w);
    const formId = first.application!.formId;
    const needId = first.role!.needId;
    expect(first.link.url).toBeNull();
    expect(await as.query(api.agentChat.thread, {companyId, threadId, agent:"sales"})).toBeNull();
    expect(await as.query(api.agentChat.thread, {companyId, threadId})).toMatchObject({recruiting:{formId,needId}});
    expect((await as.query(api.agentChat.history, {companyId,agent:"recruiter",paginationOpts:{cursor:null,numItems:10}})).page.map(r=>r.id)).toEqual([threadId]);
    await as.mutation(api.recruiterSetup.editApplication, {companyId,formId,expectedRevision:first.application!.draftRevision,ops:[{op:"add_question",kind:"text",label:"Preferred start date?"}]});
    const direct = await workspace(w);
    resetMockAgentLLM([
      { toolCalls: [{ name: "edit_application", input: { revision:direct.revision, ops: [
        { op:"set_required",match:"Available on Sunday?",required:false },
        { op:"add_question",label:"Do you have reliable transportation?",kind:"yes_no" },
      ] } }] },
      { text:"Updated." },
    ]);
    await as.mutation(api.agentChat.send,{companyId,threadId,agent:"recruiter",text:"Make Sunday optional and add a question about reliable transportation."});
    await w.settle();
    const changed = await workspace(w);
    expect(changed.application!.sections.flatMap(s=>s.fields)).toEqual(expect.arrayContaining([
      expect.objectContaining({label:"Available on Sunday?",required:false}),
      expect.objectContaining({label:"Preferred start date?"}),
      expect.objectContaining({label:"Years of cleaning experience?"}),
      expect.objectContaining({label:"Do you have reliable transportation?"}),
    ]));
    const publish = (expectedRevision:number)=>as.mutation(api.recruiterSetup.publish,{companyId,expectedRevision});
    expect(await publish(direct.revision)).toMatchObject({ok:false,conflict:true});
    expect(await publish(changed.revision)).toMatchObject({ok:true,version:1});
    expect(await publish(changed.revision)).toMatchObject({ok:false});
    expect(await as.query(api.applicationForms.get,{companyId,formId})).toMatchObject({form:{publishedVersion:1}});
    const published=await workspace(w);
    await as.mutation(api.recruiterSetup.open,{companyId,freshFrom:needId,expectedRevision:published.revision});
    expect((await workspace(w)).role).toBeNull();
    expect(await as.mutation(api.recruiterSetup.editApplication,{companyId,formId,ops:[]})).toMatchObject({ok:false,conflict:true});
    await as.mutation(api.recruiterSetup.open,{companyId,needId});
    expect((await workspace(w)).application).toMatchObject({formId,publishedVersion:1});
    expect(await w.t.run(ctx=>ctx.db.query("sendIntents").collect())).toHaveLength(0);
  });

  it("prepares the role draft the workspace shows, as the person who asked", async () => {
    const w = await world();
    const before = await workspace(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "recruiter_setup_state", input: {} }] }, { toolCalls: [{ name: "save_role_draft", input: { kind: "residential", revision: before.revision } }] }, { text: "Your role draft is saved." }]);
    const done = await ask(w, "Prepare my hiring setup using the company information I already provided.");
    expect(done.run.requestedBy).toMatchObject({ via: "person" });
    expect(done.tool("recruiter_setup_state").decision).toBe("read");
    expect(done.tool("save_role_draft").decision).toBe("executed");

    const after = await workspace(w);
    expect(after.role).toMatchObject({ title: "Residential Cleaner", status: "draft" });
    expect(after.changes[0]).toMatchObject({ via: "agent", kind: "role" });
    const change = await w.t.run(async (ctx) => ctx.db.query("recruiterSetupChanges").collect());
    expect(change[0]).toMatchObject({ actor: await ownerId(w), agentRunId: done.run._id, via: "agent" });
    // The Playbook's own list shows the same record: one role, a draft, nothing published or sent.
    expect((await w.as.query(api.hiringNeeds.list, { companyId: w.companyId, status: "draft" })).map((row) => row.title)).toEqual(["Residential Cleaner"]);
    // Only the welcome notice from signing up exists; setup queued nothing for anyone.
    expect((await w.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose !== "member_notice")).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.query("sendIntents").collect())).toHaveLength(0);
  });

  it("applies the same validation as the workspace's own controls", async () => {
    const w = await world();
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "residential" });
    const controls = await w.as.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "add_question", label: "What is your Social Security number?", kind: "text" }] });
    expect(controls.ok && controls.refused.length).toBeTruthy();
    const refusedWords = controls.ok ? controls.refused[0] : "";
    const { revision } = await workspace(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "edit_application", input: { ops: [{ op: "add_question", label: "What is your Social Security number?", kind: "text" }], revision } }] }, { text: "I couldn't add that." }]);
    const done = await ask(w, "Ask applicants for their SSN.");
    const step = done.tool("edit_application");
    expect(step.decision).toBe("refused");
    expect(step.why).toContain(refusedWords);
  });

  it("never overwrites an edit made after the agent read the setup", async () => {
    const w = await world();
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "residential" });
    const seen = await workspace(w);
    // The Owner edits on screen after Recruiter read the setup.
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, title: "Home Cleaner" });
    resetMockAgentLLM([{ toolCalls: [{ name: "save_role_draft", input: { title: "Residential Cleaning Pro", revision: seen.revision } }] }, { text: "Done." }]);
    const done = await ask(w, "Rename the role.");
    expect(done.tool("save_role_draft")).toMatchObject({ decision: "refused", why: STALE_SETUP });
    expect((await workspace(w)).role!.title).toBe("Home Cleaner");

    // Without a revision at all, it is refused too: an agent always works from what it read.
    resetMockAgentLLM([{ toolCalls: [{ name: "save_role_draft", input: { title: "Residential Cleaning Pro" } }] }, { text: "Done." }]);
    const again = await ask(w, "Rename the role.");
    expect(again.tool("save_role_draft").why).toMatch(/Read the setup first/);
  });

  it("lets a Manager draft the role and application from Recruiter chat, and keeps live changes with the Owner", async () => {
    const w = await world();
    const manager = await addMember(w.t, w.as, w.companyId, "manager-a", "manager");
    await manager.mutation(api.recruiterSetup.open, { companyId: w.companyId });
    const { revision } = (await manager.query(api.recruiterSetup.workspace, { companyId: w.companyId })).setup!;
    resetMockAgentLLM([
      { toolCalls: [{ name: "save_role_draft", input: { kind: "residential", revision } }] },
      { toolCalls: [{ name: "set_reminder_timing", input: { maxFollowUps: 0, revision } }] },
      { toolCalls: [{ name: "save_message_wording", input: { message: "followUp", subject: "Finish applying", body: "Finish here: [Application link]", revision } }] },
      { toolCalls: [{ name: "publish_application", input: { revision } }] },
      { text: "Drafted; the rest is the Owner's." },
    ]);
    const done = await ask(w, "Start a residential role, stop reminders and publish it.", manager);
    expect(done.tool("save_role_draft").decision).toBe("executed");
    expect(done.tool("set_reminder_timing")).toMatchObject({ decision: "refused", why: "Only the Owner can do this." });
    expect(done.tool("save_message_wording")).toMatchObject({ decision: "refused", why: expect.stringMatching(/go out as soon as they're saved/) });
    expect(done.tool("publish_application")).toMatchObject({ decision: "refused", why: "Only the Owner can do this." });
    const managerId = await w.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.role === "manager")!._id);
    expect(await w.t.run(async (ctx) => (await ctx.db.query("recruiterSetupChanges").collect())[0])).toMatchObject({ actor: managerId, via: "agent", kind: "role" });
    expect((await w.as.query(api.hiringNeeds.list, { companyId: w.companyId, status: "draft" })).map((row) => row.title)).toEqual(["Residential Cleaner"]);
    // Live settings were not touched.
    expect((await w.t.run((ctx) => ctx.db.get(w.companyId)))!.recruiter?.templates?.followUp).toBeUndefined();
  });

  it("lets a Manager draft in the workspace's own controls, but not change pay, live wording, timing, an open role or publish", async () => {
    const w = await world();
    const manager = await addMember(w.t, w.as, w.companyId, "manager-a", "manager");
    expect(await manager.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "residential" })).toMatchObject({ ok: true, created: true });
    expect(await manager.mutation(api.recruiterSetup.editApplication, { companyId: w.companyId, ops: [{ op: "shorten" }] })).toMatchObject({ ok: true });
    expect(await manager.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "invitation", subject: "Apply to [Company name]", body: "Apply here: [Application link]" })).toMatchObject({ ok: true });
    expect(await manager.mutation(api.recruiterSetup.saveMessage, { companyId: w.companyId, key: "followUp", subject: "Reminder", body: "Finish: [Application link]" })).toMatchObject({ ok: false, why: expect.stringMatching(/Owner sets them/) });
    expect(await manager.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, title: "Lead Cleaner", confirmPublished: true })).toMatchObject({ ok: false, why: expect.stringMatching(/Only the Owner/) });
    await expect(manager.mutation(api.recruiterSetup.saveTiming, { companyId: w.companyId, maxFollowUps: 0 })).rejects.toThrow();
    await expect(manager.mutation(api.recruiterSetup.setPay, { companyId: w.companyId, pay: { kind: "hourly", hourlyCents: 2000 } })).rejects.toThrow();
    await expect(manager.mutation(api.recruiterSetup.publish, { companyId: w.companyId, expectedRevision: 0 })).rejects.toThrow();
  });

  it("keeps an office member's request from changing setup", async () => {
    const w = await world();
    const office = await addMember(w.t, w.as, w.companyId, "office-a", "office");
    await expect(office.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "residential" })).rejects.toThrow();
    expect(await w.as.query(api.hiringNeeds.list, { companyId: w.companyId, status: "draft" })).toHaveLength(0);
  });

  it("acts for nobody when the agent works on its own, and never for another company's member", async () => {
    const w = await world();
    const other = await company(w.t, "owner-b", "Beta Cleaning");
    const outsider = await w.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", other.companyId)).first())!._id);
    resetMockAgentLLM([{ toolCalls: [{ name: "save_role_draft", input: { kind: "residential", revision: 0 } }] }, { text: "Done." }, { toolCalls: [{ name: "save_role_draft", input: { kind: "residential", revision: 0 } }] }, { text: "Done." }]);
    const background = await w.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: w.companyId, agent: "recruiter", trigger: { kind: "event", name: "application.received" }, entityKey: "applications:1", dedupKey: "bg-1", goal: "Set up hiring." }));
    await w.settle();
    // Work "for" another company's member is never started at all (agents/runtime/person.ts).
    const crossed = await w.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: w.companyId, agent: "recruiter", trigger: { kind: "manual", name: "chat" }, entityKey: "agentThreads:x", dedupKey: "cross-1", goal: "Set up hiring.", requestedBy: { memberId: outsider, via: "person" } }));
    await w.settle();
    const stepOf = async (runId: Id<"agentRuns">) => (await w.t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", runId)).collect())).find((step) => step.tool === "save_role_draft")!;
    expect(await stepOf(background!.runId)).toMatchObject({ decision: "refused", why: expect.stringMatching(/needs a person's request/) });
    expect(crossed).toBeNull();
    expect(await w.t.run((ctx) => ctx.db.query("agentRuns").withIndex("by_company_dedup", (q) => q.eq("companyId", w.companyId).eq("dedupKey", "cross-1")).first())).toBeNull();
    expect(await w.t.run((ctx) => ctx.db.query("hiringNeeds").collect())).toHaveLength(0);
  });

  it("publishes only after the Owner approves the exact preview, then verifies what went live", async () => {
    const w = await world();
    const ready = await readyRole(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "publish_application", input: { revision: ready.revision } }] }, { text: "Waiting for your approval." }]);
    const proposed = await ask(w, "Publish it.");
    expect(proposed.run.status).toBe("waiting_approval");
    const step = proposed.tool("publish_application");
    expect(step.decision).toBe("proposed");
    const approval = (await w.t.run((ctx) => ctx.db.get(step.approvalId!)))!;
    expect(approval).toMatchObject({ status: "pending", action: "recruiter.publish_application", proposal: { ownerOnly: true } });
    expect(approval.summary).toContain("Publish the");
    expect(approval.summary).toContain("Sends no messages.");
    // Nothing went live while it waits.
    expect((await workspace(w)).role!.status).toBe("draft");

    resetMockAgentLLM([{ text: "Published." }]);
    const decided = await w.as.mutation(api.approvals.decide, { companyId: w.companyId, approvalId: approval._id, decision: "approved" });
    expect(decided).toMatchObject({ carriedOut: { ok: true } });
    await w.settle();
    const live = await workspace(w);
    expect(live.role!.status).toBe("open");
    const published = await w.t.run(async (ctx) => (await ctx.db.query("recruiterSetupChanges").collect()).find((row) => row.kind === "publish")!);
    expect(published).toMatchObject({ via: "agent", actor: await ownerId(w) });
    const executed = await w.t.run(async (ctx) => (await ctx.db.query("agentRunSteps").collect()).find((row) => row.decision === "executed" && row.tool === "publish_application")!);
    expect(executed.output).toContain("is open and the application's version 1 is live");
  });

  it("does not carry out an approval once the setup changed or the plan no longer includes Recruiter", async () => {
    const w = await world();
    const ready = await readyRole(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "publish_application", input: { revision: ready.revision } }] }, { text: "Waiting." }]);
    const first = await ask(w, "Publish it.");
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, responsibilities: "Clean homes and offices." });
    const stale = await w.as.mutation(api.approvals.decide, { companyId: w.companyId, approvalId: first.tool("publish_application").approvalId!, decision: "approved" });
    expect(stale).toMatchObject({ carriedOut: { ok: false, detail: STALE_APPROVAL } });
    expect((await workspace(w)).role!.status).toBe("draft");
    // The first run reads the outcome and finishes.
    resetMockAgentLLM([{ text: "It changed, so I didn't publish." }]);
    await w.settle();

    const again = await workspace(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "publish_application", input: { revision: again.revision } }] }, { text: "Waiting." }]);
    const second = await ask(w, "Publish it now.");
    await w.t.run((ctx) => ctx.db.patch(w.companyId, { plan: undefined }));
    const lapsed = await w.as.mutation(api.approvals.decide, { companyId: w.companyId, approvalId: second.tool("publish_application").approvalId!, decision: "approved" });
    expect(lapsed).toMatchObject({ carriedOut: { ok: false } });
    expect(await w.t.run(async (ctx) => (await ctx.db.query("hiringNeeds").collect())[0].status)).toBe("draft");
  });

  it("pays for setup work in Recruiter's chat from the same free setup answers, and charges anything else", async () => {
    const w = await world();
    billing.seed(w.companyId, { plan: "recruiter" });
    await w.t.action(internal.billing.syncCompany, { companyId: w.companyId });
    const runExecution = async (runId: Id<"agentRuns">) => w.t.run(async (ctx) => ctx.db.get((await ctx.db.get(runId))!.executionId!));
    const allowance = () => w.t.run(async (ctx) => ctx.db.query("billingAllowances").first());

    const { revision } = await workspace(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "recruiter_setup_state", input: {} }] }, { toolCalls: [{ name: "save_role_draft", input: { kind: "residential", revision } }] }, { text: "Saved." }]);
    const setupRun = await ask(w, "Start a residential role.");
    expect(await runExecution(setupRun.run._id)).toMatchObject({ task: "agent_run", state: "completed", allowance: "recruiter_setup", charged: 0, credits: 0 });
    expect(await allowance()).toMatchObject({ kind: "recruiter_setup", used: 1, cap: RECRUITER_SETUP_ALLOWANCE.answers });

    // A run that does anything else (here, only answers) is ordinary Recruiter work and is charged.
    resetMockAgentLLM([{ text: "You have no applicants yet." }]);
    const other = await ask(w, "Who applied today?");
    expect(await runExecution(other.run._id)).toMatchObject({ state: "completed", charged: 1 });
    expect((await runExecution(other.run._id))!.allowance).toBeUndefined();
    expect((await allowance())!.used).toBe(1);

    // Once the shared allowance is used up, setup runs are charged like any Recruiter work.
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("billingAllowances").first())!;
      await ctx.db.patch(row._id, { used: row.cap });
    });
    const next = await workspace(w);
    resetMockAgentLLM([{ toolCalls: [{ name: "save_role_draft", input: { title: "Home Cleaner", revision: next.revision } }] }, { text: "Saved." }]);
    const paid = await ask(w, "Rename the role.");
    expect(await runExecution(paid.run._id)).toMatchObject({ state: "completed", charged: 1 });
  });

  it("authorizes from the action's own declaration, whatever adapter asks", async () => {
    const w = await world();
    const member = await w.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", w.companyId)).first())!);
    const companyDoc = (await w.t.run((ctx) => ctx.db.get(w.companyId)))!;
    const save = RECRUITER_SETUP_ACTIONS.find((action) => action.tool === "save_role_draft")!;
    const runId = "x" as Id<"agentRuns">;
    expect(authorize({ company: companyDoc, member, role: "owner", origin: { kind: "controls" } }, save)).toBeNull();
    // A person's request in any agent's chat is not tied to that agent's lane.
    expect(authorize({ company: companyDoc, member, role: "owner", origin: { kind: "agent_chat", agent: "sales", agentRunId: runId } }, save)).toBeNull();
    expect(authorize({ company: companyDoc, member, role: "owner", origin: { kind: "background", agent: "sales", agentRunId: runId } }, save)).toMatch(/isn't part of this agent's work/);
    // An agent working on its own may prepare a draft a Manager could (prepare_draft), never publish or set owner-only settings.
    const background = { company: companyDoc, member, role: "owner" as const, origin: { kind: "background" as const, agent: "recruiter" as const, agentRunId: runId } };
    expect(authorize(background, save)).toBeNull();
    const publish = RECRUITER_SETUP_ACTIONS.find((action) => action.tool === "publish_application")!;
    expect(authorize(background, publish)).toMatch(/needs a person's request/);
    expect(authorize(background, RECRUITER_SETUP_ACTIONS.find((action) => action.tool === "set_reminder_timing")!)).toMatch(/needs a person's request/);
    expect(authorize({ company: companyDoc, member, role: "manager", origin: { kind: "controls" } }, save)).toBeNull();
    expect(authorize({ company: companyDoc, member, role: "office", origin: { kind: "controls" } }, save)).toBe("Only Owners and Managers can do this.");
    expect(authorize({ company: companyDoc, member, role: "manager", origin: { kind: "controls" } }, publish)).toBe("Only the Owner can do this.");
    expect(authorize({ company: companyDoc, member: { ...member, areas: ["operations"] }, role: "manager", origin: { kind: "controls" } }, save)).toMatch(/Recruiting/);
    expect(authorize({ company: { ...companyDoc, plan: undefined }, member, role: "owner", origin: { kind: "controls" } }, save)).toMatch(/plan/);
    expect(mockAgentLLM.seen).toHaveLength(0);
  });
});
