/**
 * Configuration plans (docs/chat/configuration-actions.md, "Plans"): one reviewable package of shared actions,
 * prepared in Company Chat or in Recruiter's chat, approved by a person for the steps they choose, then carried out
 * one step at a time, each checked again first, each all-or-nothing, never twice.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { LEASE_MS, MAX_ATTEMPTS, STALL_MS } from "./lib/plans/engine";
import { resetMockAgentLLM } from "./agents/runtime/providers/mock";

let keys = 0;
const key = () => `plan-key-${(keys += 1)}`;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function owner() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "recruiter" }));
  return { t, as, companyId };
}
type World = Awaited<ReturnType<typeof owner>>;
type As = World["as"];

const workspace = async (w: World, as: As = w.as) => (await as.query(api.recruiterSetup.workspace, { companyId: w.companyId })).setup!;

/** The first acceptance milestone's request, answered with one plan: role, application, invitation, agreement, then publishing. */
const SETUP_STEPS = [
  { key: "role", save_role_draft: { kind: "residential", openings: 2, engagement: "employee", location: "Austin, TX", requiredAvailability: "Weekdays", responsibilities: "Clean homes to our checklist." } },
  { key: "application", dependsOn: ["role"], edit_application: { ops: [{ op: "shorten" }] } },
  { key: "invitation", dependsOn: ["application"], save_message_wording: { message: "invitation", subject: "Apply to Alpha Cleaning", body: "Hi [Applicant first name], apply for [Role] at [Company name]: [Application link]" } },
  { key: "agreement", draft_hiring_agreement: { docType: "employee_offer", title: "Residential Cleaner offer letter" } },
  { key: "publish", publish_application: {} },
];

/** Asks Company Chat, beside the setup workspace, to prepare a plan; returns the plan and the conversation. */
async function preparedInChat(w: World, steps: unknown[] = SETUP_STEPS, as: As = w.as, extra: Record<string, unknown> = {}) {
  const { setupId } = await as.mutation(api.recruiterSetup.open, { companyId: w.companyId });
  mockChat.script = [{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Prepare my hiring setup", steps, ...extra } }] }, { text: "Here is the plan. Review it beside the chat." }];
  const sent = await as.mutation(api.chat.send, { companyId: w.companyId, text: "Prepare my hiring setup using the company information I already provided.", clientKey: key(), origin: { kind: "recruiter_setup", setupId } });
  await settle(w.t);
  const thread = await as.query(api.chat.thread, { companyId: w.companyId, conversationId: sent.conversationId });
  const part = thread.messages.flatMap((message) => message.parts).find((row) => row.kind === "plan") as { kind: "plan"; planId: Id<"configurationPlans"> } | undefined;
  const steps_ = Object.values(thread.steps) as { tool: string; status: string; summary: string | null }[];
  return { conversationId: sent.conversationId, planId: part?.planId, steps: steps_ };
}

const view = (w: World, planId: Id<"configurationPlans">, as: As = w.as) => as.query(api.configurationPlans.get, { companyId: w.companyId, planId }).then((plan) => plan!);
const tokenOf = (w: World, planId: Id<"configurationPlans">) => w.t.run(async (ctx) => (await ctx.db.get(planId))!.runToken!);
const changesVia = (w: World, via: string) => w.t.run(async (ctx) => (await ctx.db.query("recruiterSetupChanges").collect()).filter((row) => row.via === via));

describe("configuration plans", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    process.env.AGENT_LLM_PROVIDER = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("prepares the whole hiring setup as one plan, changes nothing until approved, then carries out exactly what was approved", async () => {
    const w = await owner();
    const prepared = await preparedInChat(w);
    expect(prepared.steps.map((row) => [row.tool, row.status])).toEqual([["prepare_configuration_plan", "done"]]);
    const planId = prepared.planId!;
    expect(planId).toBeTruthy();

    // Preparing changed nothing: no role, no application, no agreement, no message.
    expect((await workspace(w)).role).toBeNull();
    expect(await w.t.run((ctx) => ctx.db.query("agreements").collect())).toHaveLength(0);
    let plan = await view(w, planId);
    expect(plan).toMatchObject({ state: "ready_for_review", version: 1, usage: { credits: 0 }, answerTo: prepared.conversationId });
    expect(plan.steps.map((step) => [step.key, step.state, step.preview.kind])).toEqual([
      ["role", "proposed", "planned"],
      ["application", "proposed", "planned"],
      ["invitation", "proposed", "planned"],
      ["agreement", "proposed", "planned"],
      ["publish", "proposed", "after_dependencies"],
    ]);
    expect(plan.steps[0].preview.lines).toEqual(expect.arrayContaining(["Openings: 2", "Location: Austin, TX"]));
    expect(plan.steps[0].preview.effects).toMatchObject({ becomesPublic: false, sendsMessages: false, spendsMoney: false });
    expect(plan.steps[3]).toMatchObject({ approverRole: "owner", agent: "recruiter" });
    // Publishing waits for its own exact preview: it can't be approved with the drafts.
    await expect(w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 1, stepKeys: ["role", "publish"] })).rejects.toThrow(/exact preview/);

    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 1, stepKeys: ["role", "application", "invitation", "agreement"] });
    await settle(w.t);
    plan = await view(w, planId);
    expect(plan.steps.slice(0, 4).map((step) => step.state)).toEqual(["done", "done", "done", "done"]);
    expect(plan.steps[0].result).toMatchObject({ verified: { ok: true } });
    expect(plan.steps[3].result!.link!.href).toMatch(/^\/app\/agreements\//);
    // The drafts are done, so publishing now shows its exact preview for its own approval, as a new version.
    expect(plan).toMatchObject({ state: "ready_for_review", version: 2 });
    expect(plan.steps[4].preview).toMatchObject({ kind: "exact", effects: { becomesPublic: true, sendsMessages: false } });

    const setup = await workspace(w);
    expect(setup.role).toMatchObject({ title: "Residential Cleaner", status: "draft" });
    const planChanges = await changesVia(w, "plan");
    expect(planChanges.length).toBeGreaterThanOrEqual(3);
    expect(planChanges.every((row) => row.planId === planId)).toBe(true);
    const agreements = await w.t.run((ctx) => ctx.db.query("agreements").collect());
    expect(agreements).toHaveLength(1);
    expect(agreements[0]).toMatchObject({ workflow: "draft", docType: "employee_offer", conversationId: prepared.conversationId });

    // An approval of version 1 is not an approval of version 2.
    await expect(w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 1, stepKeys: ["publish"] })).rejects.toThrow(/changed since you opened it/);
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 2, stepKeys: ["publish"] });
    await settle(w.t);
    plan = await view(w, planId);
    expect(plan.state).toBe("completed");
    expect(plan.steps[4].result).toMatchObject({ verified: { ok: true } });
    expect((await workspace(w)).role).toMatchObject({ status: "open" });
    expect(plan.remains.map((row) => row.step)).toEqual(["role", "application", "invitation", "agreement", "publish"]);
    // Setup sent nothing to anyone.
    expect((await w.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose !== "member_notice")).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.query("sendIntents").collect())).toHaveLength(0);
  });

  it("asks only for open decisions, and can't be approved until they're answered", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, [{ key: "role", save_role_draft: { kind: "residential", openings: 2 } }], w.as, { questions: [{ key: "engagement", question: "Will they be contractors or employees?", options: ["Contractors", "Employees"] }] });
    const plan = await view(w, planId!);
    expect(plan.state).toBe("needs_information");
    expect(plan.questions).toEqual([{ key: "engagement", question: "Will they be contractors or employees?", options: ["Contractors", "Employees"] }]);
    await expect(w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role"] })).rejects.toThrow(/open questions/);
  });

  it("binds approval to the selection and to what the plan was prepared from", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 2));
    // A step's dependency must be selected too.
    await expect(w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["application"] })).rejects.toThrow(/Select it too/);
    // A manual edit after preparing means the plan no longer shows what would really change.
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, kind: "commercial" });
    await expect(w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role", "application"] })).rejects.toThrow(/edited after it was prepared/);
    expect((await view(w, planId!)).steps.map((step) => step.state)).toEqual(["proposed", "proposed"]);
  });

  it("stops before overwriting a change made while it runs, and never runs a finished step again", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 2));
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role", "application"] });
    const token = await tokenOf(w, planId!);

    const first = await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token });
    expect(first.kind).toBe("step");
    await w.t.mutation(internal.configurationPlans.apply, { planId: planId!, token, stepId: (first as { stepId: Id<"configurationPlanSteps"> }).stepId });
    // Someone edits the role between the plan's steps.
    const role = (await workspace(w)).role!;
    await w.as.mutation(api.recruiterSetup.saveRoleDraft, { companyId: w.companyId, location: "Dallas, TX", baseRev: role.rev });

    const second = (await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })) as { kind: "step"; stepId: Id<"configurationPlanSteps"> };
    const thrown = await w.t.mutation(internal.configurationPlans.apply, { planId: planId!, token, stepId: second.stepId }).catch((error: { data?: { kind?: string; why?: string } }) => error.data);
    expect(thrown).toMatchObject({ kind: "blocked", why: expect.stringContaining("Someone changed this setup") });
    await w.t.mutation(internal.configurationPlans.outcome, { planId: planId!, token, stepId: second.stepId, kind: thrown!.kind!, why: thrown!.why! });
    expect(await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })).toEqual({ kind: "finished", state: "blocked" });

    const plan = await view(w, planId!);
    expect(plan.steps.map((step) => [step.key, step.state, step.attempts])).toEqual([
      ["role", "done", 1],
      ["application", "blocked", 1],
    ]);
    expect((await w.t.run((ctx) => ctx.db.query("hiringNeeds").collect()))[0].location).toBe("Dallas, TX");
    expect(await changesVia(w, "plan")).toHaveLength(1);
    // The executor scheduled at approval wakes up late: its token is gone, so it does nothing.
    await settle(w.t);
    expect((await view(w, planId!)).steps[0].attempts).toBe(1);
    expect(await changesVia(w, "plan")).toHaveLength(1);
  });

  it("retries an error a bounded number of times, then reports it failed with nothing applied", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 1));
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role"] });
    const token = await tokenOf(w, planId!);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const claim = (await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })) as { kind: "step"; stepId: Id<"configurationPlanSteps"> };
      expect(claim.kind).toBe("step");
      const next = await w.t.mutation(internal.configurationPlans.outcome, { planId: planId!, token, stepId: claim.stepId, kind: "error", why: "boom" });
      expect(next.next).toBe(attempt < MAX_ATTEMPTS ? "retry" : "continue");
    }
    expect(await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })).toEqual({ kind: "finished", state: "failed" });
    const plan = await view(w, planId!);
    expect(plan.steps[0]).toMatchObject({ state: "failed", attempts: MAX_ATTEMPTS });
    expect((await workspace(w)).role).toBeNull();
    // Failed steps can be approved again; the rest of the plan is untouched.
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: plan.version, stepKeys: ["role"] });
    await settle(w.t);
    expect((await view(w, planId!)).state).toBe("completed");
  });

  it("cancels pending work and says what was already done and stays in effect", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 2));
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role", "application"] });
    const token = await tokenOf(w, planId!);
    const first = (await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })) as { kind: "step"; stepId: Id<"configurationPlanSteps"> };
    await w.t.mutation(internal.configurationPlans.apply, { planId: planId!, token, stepId: first.stepId });

    const canceled = await w.as.mutation(api.configurationPlans.cancel, { companyId: w.companyId, planId: planId! });
    expect(canceled.remains).toEqual([expect.objectContaining({ step: "role", reversal: expect.stringContaining("Undo") })]);
    expect(await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })).toEqual({ kind: "stopped" });
    await settle(w.t);
    const plan = await view(w, planId!);
    expect(plan.state).toBe("canceled");
    expect(plan.steps.map((step) => step.state)).toEqual(["done", "canceled"]);
    expect((await workspace(w)).role).toMatchObject({ title: "Residential Cleaner" });
  });

  it("pauses between steps and resumes where it stopped", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 2));
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role", "application"] });
    const token = await tokenOf(w, planId!);
    const first = (await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token })) as { kind: "step"; stepId: Id<"configurationPlanSteps"> };
    await w.as.mutation(api.configurationPlans.pause, { companyId: w.companyId, planId: planId! });
    // The claimed step sees the pause, is rolled back and put back in line.
    const stopped = await w.t.mutation(internal.configurationPlans.apply, { planId: planId!, token, stepId: first.stepId }).catch((error: { data?: { kind?: string; why?: string } }) => error.data);
    expect(stopped).toMatchObject({ kind: "stopped" });
    expect(await w.t.mutation(internal.configurationPlans.outcome, { planId: planId!, token, stepId: first.stepId, kind: "stopped", why: "" })).toEqual({ next: "stop" });
    expect((await view(w, planId!)).steps.map((step) => step.state)).toEqual(["approved", "approved"]);
    expect((await workspace(w)).role).toBeNull();

    await w.as.mutation(api.configurationPlans.resume, { companyId: w.companyId, planId: planId! });
    await settle(w.t);
    const plan = await view(w, planId!);
    expect(plan.state).toBe("completed");
    expect(plan.steps.map((step) => step.attempts)).toEqual([1, 1]);
  });

  it("picks up a plan whose executor stopped answering, and the lapsed step runs once", async () => {
    const w = await owner();
    const { planId } = await preparedInChat(w, SETUP_STEPS.slice(0, 1));
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role"] });
    const token = await tokenOf(w, planId!);
    await w.t.mutation(internal.configurationPlans.claim, { planId: planId!, token });
    // The executor dies here. Later, the sweep finds the lapsed lease.
    vi.setSystemTime(NOW + STALL_MS + LEASE_MS + 1000);
    await w.t.mutation(internal.configurationPlans.sweep, {});
    expect(await tokenOf(w, planId!)).not.toBe(token);
    await settle(w.t);
    const plan = await view(w, planId!);
    expect(plan.state).toBe("completed");
    expect(await changesVia(w, "plan")).toHaveLength(1);
  });

  it("checks the approver's role again when each step runs, and leaves the Owner's steps to the Owner", async () => {
    const w = await owner();
    const managerAs = await addMember(w.t, w.as, w.companyId, "manager-a", "manager");
    const { planId } = await preparedInChat(w, [...SETUP_STEPS.slice(0, 1), { key: "timing", set_reminder_timing: { maxFollowUps: 1 } }], managerAs);
    let plan = await view(w, planId!, managerAs);
    expect(plan.steps.map((step) => [step.key, step.approverRole, step.mayApprove])).toEqual([
      ["role", "manager", true],
      ["timing", "owner", false],
    ]);
    await expect(managerAs.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role", "timing"] })).rejects.toThrow(/Only the Owner/);
    await managerAs.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId: planId!, version: 1, stepKeys: ["role"] });
    // The manager becomes Office before the step runs.
    await w.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.role === "manager")!;
      await ctx.db.patch(member._id, { role: "office" });
    });
    await settle(w.t);
    plan = await view(w, planId!);
    expect(plan.steps[0]).toMatchObject({ state: "blocked", why: "Only Owners and Managers can do this." });
    // The Owner sees the same plan and may approve the Owner's step.
    expect((await view(w, planId!)).steps[1].mayApprove).toBe(true);
  });

  it("is prepared the same way from Recruiter's own chat, as the person who asked", async () => {
    const w = await owner();
    await w.as.mutation(api.agentRuntime.setAgent, { companyId: w.companyId, agent: "recruiter", enabled: true });
    resetMockAgentLLM([{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Prepare my hiring setup", steps: SETUP_STEPS.slice(0, 2) } }] }, { text: "The plan is ready for you to review." }]);
    const { threadId } = await w.as.mutation(api.agentChat.send, { companyId: w.companyId, agent: "recruiter", text: "Prepare my hiring setup using the company information I already provided." });
    await settle(w.t);
    const shown = await w.as.query(api.agentChat.thread, { companyId: w.companyId, threadId });
    const display = shown!.messages.flatMap((message) => message.run?.steps ?? []).flatMap((step) => step.display);
    const planId = (display.find((item) => item.kind === "plan") as { planId: Id<"configurationPlans"> }).planId;
    let plan = await view(w, planId);
    expect(plan).toMatchObject({ state: "ready_for_review", origin: { kind: "agent_chat", agent: "recruiter" }, requestedBy: { isYou: true }, answerTo: null });
    expect((await workspace(w)).role).toBeNull();

    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 1, stepKeys: ["role", "application"] });
    await settle(w.t);
    plan = await view(w, planId);
    expect(plan.state).toBe("completed");
    const changes = await changesVia(w, "plan");
    const ownerId = await w.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.role === "owner")!._id);
    expect(changes.every((row) => row.actor === ownerId)).toBe(true);
  });

  it("stops an agent's plan when the agent is paused before its steps run", async () => {
    const w = await owner();
    await w.as.mutation(api.agentRuntime.setAgent, { companyId: w.companyId, agent: "recruiter", enabled: true });
    resetMockAgentLLM([{ toolCalls: [{ name: "prepare_configuration_plan", input: { goal: "Prepare my hiring setup", steps: SETUP_STEPS.slice(0, 1) } }] }, { text: "Ready." }]);
    const { threadId } = await w.as.mutation(api.agentChat.send, { companyId: w.companyId, agent: "recruiter", text: "Prepare the role." });
    await settle(w.t);
    const shown = await w.as.query(api.agentChat.thread, { companyId: w.companyId, threadId });
    const planId = (shown!.messages.flatMap((message) => message.run?.steps ?? []).flatMap((step) => step.display).find((item) => item.kind === "plan") as { planId: Id<"configurationPlans"> }).planId;
    await w.as.mutation(api.configurationPlans.approve, { companyId: w.companyId, planId, version: 1, stepKeys: ["role"] });
    await w.t.run(async (ctx) => ctx.db.patch(w.companyId, { pausedAgents: ["recruiter"] }));
    await settle(w.t);
    expect((await view(w, planId)).steps[0]).toMatchObject({ state: "blocked", why: expect.stringContaining("paused") });
    expect((await workspace(w)).role).toBeNull();
  });
});
