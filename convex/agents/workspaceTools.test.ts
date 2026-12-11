/**
 * @vitest-environment edge-runtime
 *
 * Agents beyond their fixed workflow: every agent can look anything up, prepare drafts, ask another agent and come
 * back later; Recruiter builds a missing role and application and publishes it only with the Owner's approval.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, readyMessaging, start, type T } from "../../tests/harness";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Agent } from "../lib/statuses";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { toolsFor } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";
import { DRAFTERS, LOOKUPS } from "./tools/workspace";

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
      for (const name of ["look_up", "prepare_draft", "ask_agent", "follow_up_later", "notify_owner"]) expect(names, agent).toContain(name);
    }
    expect(LOOKUPS.every((tool) => tool.kind === "read")).toBe(true);
    expect(DRAFTERS.every((tool) => tool.kind === "draft")).toBe(true);
    expect(LOOKUPS.map((tool) => tool.name)).toEqual(expect.arrayContaining(["find_records", "list_jobs", "recruiter_setup_state"]));
    expect(LOOKUPS.map((tool) => tool.name)).not.toContain("read_agent_chat");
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

  it("asks another agent once, and an asked agent can't pass the work on", async () => {
    const { t, companyId } = await setup();
    await enable(t, companyId, "sales");
    const { run } = await runOnce(t, companyId, "customer-care", [{ toolCalls: [{ name: "ask_agent", input: { agent: "sales", task: "Quote a deep clean for customer X." } }] }, { text: "Asked Sales." }, { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Staff it." } }] }, { text: "Done." }]);
    expect(run.status, run.error).toBe("done");
    const runs = await t.run((ctx) => ctx.db.query("agentRuns").collect());
    const asked = runs.find((row) => row.agent === "sales")!;
    expect(asked).toMatchObject({ trigger: { kind: "manual", name: "agent.ask" } });
    expect(asked.goal).toMatch(/Care asked you: Quote a deep clean/);
    const askedSteps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", asked._id)).collect());
    const passOn = askedSteps.find((step) => step.tool === "ask_agent")!;
    expect(JSON.stringify(passOn.output ?? passOn.why)).toContain("can't pass it on");
    expect(runs.some((row) => row.agent === "dispatch")).toBe(false);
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

  it("refuses an action the person's role can't take, and Marketing only drafts", async () => {
    const { t, companyId } = await setup();
    const { steps } = await chatRun(t, companyId, "dispatch", "c2", [{ toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: "{}" } }] }, { text: "Hm." }]);
    expect(steps[0].decision).toBe("refused");
    const marketing = toolsFor("marketing").find((tool) => tool.name === "use_app_action")!;
    expect(JSON.stringify(marketing.input)).not.toContain("create_task");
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
});
