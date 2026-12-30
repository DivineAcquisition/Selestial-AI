/**
 * @vitest-environment edge-runtime
 *
 * Agents beyond their fixed workflow: every agent can look anything up, prepare drafts, ask another agent and come
 * back later; Recruiter builds a missing role and application and publishes it only with the Owner's approval.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, readyMessaging, start, type T } from "../../tests/harness";

type As = ReturnType<T["withIdentity"]>;
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Agent } from "../lib/statuses";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { AGENT_TOOLS, lentTools, toolsFor } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";
import { DRAFTERS, LOOKUPS } from "./tools/workspace";
import { PERSON_LIMITS } from "./runtime/runs";

describe("agents beyond their fixed workflow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
  });

  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  async function setup() {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    await readyMessaging(t, companyId);
    return { t, companyId };
  }

  async function enable(t: T, companyId: Id<"companies">, agent: Agent) {
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("agentRuntimeSettings").collect();
      if (!rows.some((row) => row.companyId === companyId && row.agent === agent)) await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() });
    });
  }

  async function runOnce(t: T, companyId: Id<"companies">, agent: Agent, script: typeof mockAgentLLM.script, goal = "Do what was asked.") {
    await enable(t, companyId, agent);
    mockAgentLLM.script = script;
    const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey: `${agent}:1`, dedupKey: `${agent}:e1`, goal }));
    if (!queued) throw new Error("not queued");
    await settle(t);
    const run = await t.run(async (ctx) => (await ctx.db.get(queued.runId))!);
    const steps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", queued.runId)).collect());
    return { run, steps: steps.filter((step) => step.kind === "tool") };
  }

  it("offers every agent the workspace tools, and only chat tools that work outside a chat", () => {
    for (const agent of ["recruiter", "sales", "dispatch", "customer-care", "retention", "quality", "marketing"] as const) {
      const names = toolsFor(agent).map((tool) => tool.name);
      for (const name of ["look_up", "prepare_draft", "view_visit_photos", "search_saved_drafts", "ask_agent", "follow_up_later", "notify_owner"]) expect(names, agent).toContain(name);
      expect(new Set(names).size, agent).toBe(names.length);
    }
    // Each lane's own setup, from its own chat.
    expect(toolsFor("dispatch").map((tool) => tool.name)).toContain("set_dispatch_rules");
    expect(toolsFor("sales").map((tool) => tool.name)).toEqual(expect.arrayContaining(["publish_service", "approve_service_change", "publish_booking_form"]));
    expect(toolsFor("customer-care").map((tool) => tool.name)).toEqual(expect.arrayContaining(["set_messaging_rules", "set_email_names_and_signature", "approve_company_knowledge"]));
    // Every agent can be asked, Prospector included.
    const ask = toolsFor("sales").find((tool) => tool.name === "ask_agent")!;
    expect(JSON.stringify(ask.input)).toContain("prospector");
    expect(LOOKUPS.every((tool) => tool.kind === "read")).toBe(true);
    expect(DRAFTERS.every((tool) => tool.kind === "draft")).toBe(true);
    expect(LOOKUPS.map((tool) => tool.name)).toEqual(expect.arrayContaining(["find_records", "list_jobs", "recruiter_setup_state"]));
    expect(LOOKUPS.map((tool) => tool.name)).not.toContain("read_agent_chat");
    // An agent chat answers "how is my objective going?" by reading, the same as Company Chat.
    expect(LOOKUPS.map((tool) => tool.name)).toEqual(expect.arrayContaining(["list_objectives", "explain_objective"]));
  });

  it("offers every agent every other agent's tools, and Selestial's actions, with no lane held back", () => {
    const agents = ["recruiter", "sales", "dispatch", "customer-care", "retention", "quality", "marketing", "prospector"] as const;
    for (const agent of agents) {
      const names = toolsFor(agent).map((tool) => tool.name);
      expect(names, agent).toContain("use_agent_tool");
      expect(names, agent).toContain("use_app_action");
      const lent = lentTools(agent).map((tool) => tool.name);
      // Its own tools are its own; every other agent's lane tool is reachable.
      for (const other of agents) {
        if (other === agent) continue;
        for (const tool of AGENT_TOOLS[other]) {
          if (tool.name === "prepare_configuration_plan") continue;
          expect(names.includes(tool.name) || lent.includes(tool.name), `${agent} can't reach ${other}'s ${tool.name}`).toBe(true);
        }
      }
      expect(lent.some((name) => names.includes(name))).toBe(false);
    }
  });

  it("dispatch looks up customers through Company Chat's lookup, and a bad request is explained", async () => {
    const { t, companyId } = await setup();
    await t.run((ctx) => ctx.db.insert("customers", { companyId, name: "Jane Smith", kind: "home", status: "active", createdAt: Date.now() } as never));
    const { run, steps } = await runOnce(t, companyId, "dispatch", [
      { toolCalls: [{ name: "look_up", input: { tool: "find_records", arguments: JSON.stringify({ kind: "customers", query: "smith" }) } }] },
      { toolCalls: [{ name: "look_up", input: { tool: "find_records", arguments: "{not json" } }] },
      { text: "Found her." },
    ]);
    expect(run.status, run.error).toBe("done");
    expect(steps[0].decision).toBe("read");
    expect(JSON.stringify(steps[0].output)).toContain("Jane Smith");
    expect(steps[1].decision).toBe("read");
    expect(JSON.stringify(steps[1].output)).toContain("not valid JSON");
  });

  it("passes work on up to three times, and no further", async () => {
    const { t, companyId } = await setup();
    for (const agent of ["sales", "dispatch", "quality"] as const) await enable(t, companyId, agent);
    const pass = (agent: Agent, task: string) => [{ toolCalls: [{ name: "ask_agent", input: { agent, task } }] }, { text: "Asked." }];
    const { run } = await runOnce(t, companyId, "customer-care", [...pass("sales", "Quote a deep clean for customer X."), ...pass("dispatch", "Staff it."), ...pass("quality", "Check the visit after."), ...pass("retention", "Follow up."), { text: "Done." }]);
    expect(run.status, run.error).toBe("done");
    const runs = await t.run((ctx) => ctx.db.query("agentRuns").collect());
    const asked = runs.find((row) => row.agent === "sales")!;
    expect(asked).toMatchObject({ trigger: { kind: "manual", name: "agent.ask" } });
    expect(asked.goal).toMatch(/Care asked you: Quote a deep clean/);
    expect(runs.map((row) => row.agent).sort()).toEqual(["customer-care", "dispatch", "quality", "sales"]);
    const quality = runs.find((row) => row.agent === "quality")!;
    const qualitySteps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", quality._id)).collect());
    const passOn = qualitySteps.find((step) => step.tool === "ask_agent")!;
    expect(JSON.stringify(passOn.output ?? passOn.why)).toContain("can't be passed on again");
  });


  it("looks things up as the person whose chat it answers, never above their role", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    await readyMessaging(t, companyId);
    await enable(t, companyId, "dispatch");
    await enable(t, companyId, "sales");
    const manager = await addMember(t, owner, companyId, "manager-b", "manager");
    const lookups = async (who: typeof owner, agent: Agent, script: typeof mockAgentLLM.script) => {
      mockAgentLLM.script = script;
      const { threadId } = await who.mutation(api.agentChat.send, { companyId, agent, text: "What do we owe and spend?" });
      await settle(t);
      const runs = await t.run((ctx) => ctx.db.query("agentRuns").collect());
      const chat = runs.find((row) => row.trigger.ref?.id === threadId)!;
      const steps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", chat._id)).collect());
      return { chat, runs, steps: steps.filter((step) => step.kind === "tool").map((step) => JSON.stringify(step.output ?? step.why)) };
    };
    const ownerOnly = { name: "look_up", input: { tool: "list_expenses", arguments: "{}" } };

    // A manager's chat reads what a manager may read, and is refused what only the Owner may.
    const asManager = await lookups(manager, "dispatch", [{ toolCalls: [ownerOnly, { name: "look_up", input: { tool: "list_jobs", arguments: "{}" } }] }, { text: "Done." }]);
    expect(asManager.chat.status, asManager.chat.error).toBe("done");
    expect(asManager.steps[0]).toContain("isn't open to the person you're working for");
    expect(asManager.steps[1]).not.toContain("isn't open");

    // Work it asks of another agent is still the manager's: the asked run is held to the same role.
    resetMockAgentLLM();
    const asked = await lookups(manager, "dispatch", [{ toolCalls: [{ name: "ask_agent", input: { agent: "sales", task: "Tell me the expenses." } }] }, { text: "Asked." }, { toolCalls: [ownerOnly] }, { text: "Can't." }]);
    const salesRun = asked.runs.find((row) => row.agent === "sales" && row.trigger.name === "agent.ask")!;
    const salesSteps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", salesRun._id)).collect());
    expect(JSON.stringify(salesSteps.filter((step) => step.kind === "tool").map((step) => step.output ?? step.why))).toContain("isn't open to the person you're working for");

    // The Owner's own chat reads it.
    resetMockAgentLLM();
    const asOwner = await lookups(owner, "dispatch", [{ toolCalls: [ownerOnly] }, { text: "Done." }]);
    expect(asOwner.steps[0]).not.toContain("isn't open");
  });

  it("comes back to its work later", async () => {
    const { t, companyId } = await setup();
    const { run } = await runOnce(t, companyId, "retention", [{ toolCalls: [{ name: "follow_up_later", input: { hours: 48, note: "Check whether customer X answered." } }] }, { text: "I'll check in two days." }, { text: "Checked." }]);
    expect(run.status, run.error).toBe("done");
    const later = await t.run((ctx) => ctx.db.query("agentRuns").collect()).then((rows) => rows.find((row) => row.trigger.name === "agent.follow_up"));
    expect(later?.goal).toContain("Check whether customer X answered.");
  });

  it("recruiter builds a missing role and application, and publishing waits for the Owner", async () => {
    const { t, companyId } = await setup();
    const { run, steps } = await runOnce(
      t,
      companyId,
      "recruiter",
      [
        { toolCalls: [{ name: "look_up", input: { tool: "recruiter_setup_state" } }] },
        {
          toolCalls: [
            {
              name: "prepare_draft",
              input: { tool: "save_role_draft", arguments: JSON.stringify({ kind: "residential", title: "House Cleaner", openings: 2, engagement: "contractor", location: "Austin, TX", requiredAvailability: "Weekdays", responsibilities: "Clean homes to the company's checklist.", source: "owner" }) },
            },
          ],
        },
        { toolCalls: [{ name: "prepare_draft", input: { tool: "edit_application", arguments: JSON.stringify({ ops: [{ op: "add_question", label: "Do you have a car?", kind: "yes_no", required: true }] }) } }] },
        { toolCalls: [{ name: "publish_application", input: {} }] },
        { text: "The application is ready for the Owner's approval." },
      ],
      "Send Maria the application link.",
    );
    // The run waits on the Owner's decision about publishing.
    expect(run.status, run.error).toBe("waiting_approval");
    expect(steps.map((step) => `${step.tool}:${step.decision}`).slice(0, 3)).toEqual(["look_up:read", "prepare_draft:executed", "prepare_draft:executed"]);
    const need = await t.run((ctx) => ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", companyId)).first());
    expect(need).toMatchObject({ title: "House Cleaner", status: "draft" });
    const changes = await t.run((ctx) => ctx.db.query("recruiterSetupChanges").collect());
    expect(changes.every((change) => change.via === "agent")).toBe(true);
    const publish = steps.find((step) => step.tool === "publish_application")!;
    expect(publish.decision, publish.why).toBe("proposed");
    const approval = await t.run((ctx) => ctx.db.query("approvals").collect()).then((rows) => rows.find((row) => row.action === "recruiter.publish_application"));
    expect(approval?.summary).toContain("House Cleaner");
    // Nothing is open until the Owner approves.
    const still = await t.run(async (ctx) => (await ctx.db.get(need!._id))!);
    expect(still.status).toBe("draft");
  });

  async function chatRun(t: T, companyId: Id<"companies">, agent: Agent, key: string, script: typeof mockAgentLLM.script) {
    await enable(t, companyId, agent);
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId && row.role === "owner")!);
    const threadId = await t.run((ctx) => ctx.db.insert("agentThreads", { companyId, agent, kind: "chat", memberId: owner._id, title: "Chat", lastAt: Date.now(), createdAt: Date.now() }));
    mockAgentLLM.script = script;
    const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "chat", ref: { table: "agentThreads", id: threadId } }, entityKey: `chat:${key}`, dedupKey: key, goal: "The person asked in chat.", requestedBy: { memberId: owner._id, via: "person" } }));
    if (!queued) throw new Error("not queued");
    await settle(t);
    const run = await t.run(async (ctx) => (await ctx.db.get(queued.runId))!);
    const steps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", queued.runId)).collect());
    return { run, steps: steps.filter((step) => step.kind === "tool") };
  }

  const task = JSON.stringify({ agent: "dispatch", title: "Call the Smiths back", nextAction: "Call about Friday's visit.", due: "2099-01-05", completionCondition: "They confirmed Friday." });

  it("does what the person asked in chat with the app's own actions, and asks first when nobody asked", async () => {
    const { t, companyId } = await setup();
    const { run, steps } = await chatRun(t, companyId, "dispatch", "c1", [{ toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: task } }] }, { text: "Done." }]);
    expect(run.status, run.error).toBe("done");
    expect(steps[0].decision, steps[0].why).toBe("executed");
    expect(await t.run((ctx) => ctx.db.query("tasks").collect()).then((rows) => rows.map((row) => row.title))).toContain("Call the Smiths back");

    // The same action, started by the agent on its own, waits for a person.
    const own = await runOnce(t, companyId, "dispatch", [{ toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: task.replace("Smiths", "Joneses") } }] }, { text: "Asked." }]);
    expect(own.steps[0].decision, own.steps[0].why).toBe("proposed");
    expect(await t.run((ctx) => ctx.db.query("tasks").collect()).then((rows) => rows.map((row) => row.title))).not.toContain("Call the Joneses back");
  });

  it("refuses an action the person's role can't take, and offers Marketing the same actions as everyone", async () => {
    const { t, companyId } = await setup();
    const { steps } = await chatRun(t, companyId, "dispatch", "c2", [{ toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: "{}" } }] }, { text: "Hm." }]);
    expect(steps[0].decision).toBe("refused");
    const marketing = toolsFor("marketing").find((tool) => tool.name === "use_app_action")!;
    expect(JSON.stringify(marketing.input)).toContain("create_task");
  });

  it("sales builds a booking form in chat, and publishing waits for the Owner", async () => {
    const { t, companyId } = await setup();
    const built = await chatRun(t, companyId, "sales", "b1", [{ toolCalls: [{ name: "use_app_action", input: { tool: "create_booking_experience", arguments: JSON.stringify({ kind: "residential", name: "Home cleaning" }) } }] }, { text: "Drafted." }]);
    expect(built.steps[0].decision, built.steps[0].why).toBe("executed");
    const experience = await t.run((ctx) => ctx.db.query("bookingExperiences").first());
    expect(experience?.name).toBe("Home cleaning");
    const published = await chatRun(t, companyId, "sales", "b2", [{ toolCalls: [{ name: "publish_booking_form", input: { experienceId: experience!._id } }] }, { text: "Waiting for the Owner." }]);
    expect(published.steps[0].decision, published.steps[0].why).toBe("proposed");
    const approval = await t.run((ctx) => ctx.db.query("approvals").collect()).then((rows) => rows.find((row) => row.action === "sales.publish_booking_form"));
    expect(approval?.summary).toContain("Home cleaning");
  });

  async function chatOnce(t: T, who: As, companyId: Id<"companies">, agent: Agent, script: typeof mockAgentLLM.script, text = "Please do it.") {
    mockAgentLLM.script = script;
    const { threadId } = await who.mutation(api.agentChat.send, { companyId, agent, text });
    await settle(t);
    const run = await t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).find((row) => row.trigger.ref?.id === threadId)!);
    const steps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", run._id)).collect());
    return { run, steps: steps.filter((step) => step.kind === "tool") };
  }
  const due = () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const createTask = (title: string) => ({ name: "use_app_action", input: { tool: "create_task", arguments: JSON.stringify({ agent: "dispatch", title, nextAction: "Call the client back.", due: due(), completionCondition: "The client has a new time." }) } });

  it("does what a person asks in its chat, without being switched on, with as many steps as a long job takes", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    expect(await t.run((ctx) => ctx.db.query("agentRuntimeSettings").collect())).toEqual([]);
    const { run, steps } = await chatOnce(t, owner, companyId, "dispatch", [{ toolCalls: [createTask("Move the Smiths' visit")] }, { text: "Done." }]);
    expect(run.status, run.error).toBe("done");
    expect(run.limits.maxSteps).toBe(PERSON_LIMITS.maxSteps);
    expect(steps[0].decision, steps[0].why).toBe("executed");
    const task = await t.run((ctx) => ctx.db.query("tasks").collect()).then((rows) => rows.find((row) => row.title === "Move the Smiths' visit"));
    expect(task).toBeTruthy();

    // Work nobody asked for still waits for the Owner to switch the agent on.
    const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "dispatch", trigger: { kind: "manual", name: "test" }, entityKey: "dispatch:1", dedupKey: "dispatch:e1", goal: "Check today." }));
    expect(queued).toBeNull();

    // Once the Owner switches it off, its chat stops too.
    await owner.mutation(api.agentRuntime.setAgent, { companyId, agent: "dispatch", enabled: true });
    await owner.mutation(api.agentRuntime.setAgent, { companyId, agent: "dispatch", enabled: false });
    await expect(owner.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "Hello" })).rejects.toThrow(/switched off/);
  });

  it("keeps setup with the Owner in a manager's chat, and asks a person first when nobody asked", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const manager = await addMember(t, owner, companyId, "manager-b", "manager");
    // Saving Dispatch's rules is the Owner's: a manager's request is refused, not held.
    const asManager = await chatOnce(t, manager, companyId, "dispatch", [{ toolCalls: [{ name: "set_dispatch_rules", input: { offerWindowMinutes: 90 } }] }, { text: "Can't." }]);
    expect(asManager.steps[0].decision).toBe("refused");
    expect(asManager.steps[0].why).toMatch(/Owner/);

    // An event run (no person) proposes even an ordinary change.
    resetMockAgentLLM();
    const { run, steps } = await runOnce(t, companyId, "dispatch", [{ toolCalls: [createTask("Nobody asked")] }, { text: "Asked the Owner." }]);
    expect(run.status, run.error).toBe("waiting_approval");
    expect(steps[0].decision).toBe("proposed");
    expect(await t.run((ctx) => ctx.db.query("tasks").collect()).then((rows) => rows.some((row) => row.title === "Nobody asked"))).toBe(false);
  });

  it("holds what Company Chat would hold for the Owner's approval of the exact preview, and drops it once things change", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const ask = (minutes: number) => chatOnce(t, owner, companyId, "dispatch", [{ toolCalls: [{ name: "set_dispatch_rules", input: { offerWindowMinutes: minutes } }] }, { text: "It's waiting for you." }], "Give cleaners longer to answer offers.");
    const approvalFor = async (runId: Id<"agentRuns">) => (await t.run((ctx) => ctx.db.query("approvals").collect())).find((row) => JSON.stringify(row.proposal).includes(runId))!;
    const offerWindow = () => t.run(async (ctx) => (await ctx.db.get(companyId))!.dispatch?.offerWindowMinutes);

    const first = await ask(90);
    expect(first.steps[0].decision, first.steps[0].why).toBe("proposed");
    expect(first.steps[0].bindsTo).toBeTruthy();
    const approval = await approvalFor(first.run._id);
    expect(approval.summary).toContain("Change Dispatch's rules");
    expect(await offerWindow()).not.toBe(90);
    await owner.mutation(api.approvals.decide, { companyId, approvalId: approval._id, decision: "approved" });
    await settle(t);
    expect(await offerWindow()).toBe(90);

    // Asked for again, then the rules change before the Owner approves: the approval no longer applies.
    resetMockAgentLLM();
    const second = await ask(120);
    const stale = await approvalFor(second.run._id);
    await t.run(async (ctx) => ctx.db.patch(companyId, { dispatch: { ...(await ctx.db.get(companyId))!.dispatch!, offerWindowMinutes: 45 } }));
    await owner.mutation(api.approvals.decide, { companyId, approvalId: stale._id, decision: "approved" });
    await settle(t);
    expect(await offerWindow()).toBe(45);
    const after = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", second.run._id)).collect());
    expect(JSON.stringify(after.map((step) => step.why ?? ""))).toContain("changed after the approval was asked for");
  });

  it("looks at a visit's photos and searches the person's saved drafts", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    const ownerId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id);
    await t.run(async (ctx) => {
      const artifactId = await ctx.db.insert("chatArtifacts", { companyId, createdBy: ownerId, title: "Window cleaning terms", kind: "sop", currentVersion: 1, state: "draft", createdAt: Date.now(), updatedAt: Date.now() } as never);
      await ctx.db.insert("chatArtifactVersions", { companyId, artifactId, version: 1, content: "Exterior windows are cleaned twice a year.", author: { kind: "member", memberId: ownerId }, createdAt: Date.now() } as never);
    });
    const { steps } = await chatOnce(t, owner, companyId, "quality", [
      { toolCalls: [{ name: "view_visit_photos", input: { jobId: "nope" } }, { name: "search_saved_drafts", input: { query: "exterior windows" } }, { name: "search_saved_drafts", input: { query: "gutters" } }] },
      { text: "Done." },
    ]);
    expect(JSON.stringify(steps[0].output ?? steps[0].why)).toContain("no such visit");
    expect(JSON.stringify(steps[1].output)).toContain("Window cleaning terms");
    expect(JSON.stringify(steps[2].output)).not.toContain("Window cleaning terms");
  });
});
