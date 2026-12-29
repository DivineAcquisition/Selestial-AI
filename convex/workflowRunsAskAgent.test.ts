/**
 * @vitest-environment edge-runtime
 *
 * A company's own workflow that asks an agent and waits until it has finished: the next step comes after the answer,
 * through whatever the agent has to wait for on the way, and never when there is no answer. The model, texting and
 * email are stood in for; the workflow engine, the agents' runtime and their shared work are the product's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { calledBefore, collabEnv, DAY, goalOf, HOUR, MINUTE, play, requestIn, soon, switchOn, until, type Shown } from "../tests/collabHarness";
import { careSetup } from "../tests/careHarness";
import { flush } from "../tests/dispatchHarness";
import { NOW as MONDAY, type T } from "../tests/harness";
import { studio } from "../tests/workflowHarness";
import { api } from "./_generated/api";
import type { Doc, TableNames } from "./_generated/dataModel";
import type { MockTurn } from "./agents/runtime/providers/mock";
import { raiseSignal } from "./lib/retention/signals";
import { templateOf } from "./lib/workflows/custom/templates";
import type { Definition, Step } from "./lib/workflows/custom/types";

const LONG = 60_000;
let restore: () => void;
beforeEach(() => {
  restore = collabEnv();
  vi.setSystemTime(MONDAY);
});
afterEach(() => restore());

const all = <K extends TableNames>(t: T, table: K) => t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<K>[]);
const ROOM = "Yes, most of it is open.";

type AskStep = Extract<Step, { kind: "action" }>;
const ask = (over: Partial<AskStep> = {}): AskStep => ({ id: "ask", kind: "action", action: "team.ask_agent", title: "Ask Marketing", inputs: { agent: "marketing", note: "Prepare one campaign for quiet clients, only if the schedule has room. Don't start it.", then: "wait" }, control: "automatic", onFailure: "person", next: "tell", ...over });
const tell: Step = { id: "tell", kind: "action", action: "team.open_task", title: "Look at the campaign", inputs: { title: "Look at the campaign", note: "Read what Marketing prepared.", due_hours: 24 }, control: "automatic", onFailure: "person", next: "done" };

/** Marketing asks Dispatch, waits, and writes it up once Dispatch has answered. */
const marketing = (shown: Shown): MockTurn => {
  if (goalOf(shown).includes("was waiting for")) return { text: `Campaign ready. Room confirmed: ${/answered: <said by="Dispatch">([^<]*)</.exec(goalOf(shown))?.[1]}` };
  return calledBefore(shown, "ask_agent") ? { text: "Asked Dispatch about room first." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Does the schedule have room for more visits next week?" } }] };
};
const dispatch = (shown: Shown): MockTurn => (calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-08", to: "2027-03-12" }) } }, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: ROOM } }] });

async function setup(steps: Step[] = [ask(), tell], options: { agents?: ("marketing" | "dispatch" | "retention")[] } = {}) {
  const s = await careSetup();
  const w = studio(s);
  await w.enable();
  await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
  await switchOn(s.t, s.companyId);
  const switchAgent = (agent: "marketing" | "dispatch" | "retention", enabled: boolean) =>
    s.t.run(async (ctx) => {
      const row = (await ctx.db.query("agentRuntimeSettings").collect()).find((one) => one.agent === agent);
      if (row) await ctx.db.patch(row._id, { enabled });
      else await ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent, enabled, updatedAt: Date.now() });
    });
  for (const agent of options.agents ?? (["marketing", "dispatch"] as const)) await switchAgent(agent, true);
  const row = templateOf("reengage");
  if (row?.status !== "ready") throw new Error("no template");
  const definition: Definition = { ...row.definition, steps: [...steps, row.definition.steps.find((step) => step.id === "done")!], start: "ask" };
  const id = await w.live("Fill quiet weeks", definition);
  const signal = () => s.t.run((ctx) => raiseSignal(ctx as never, { companyId: s.companyId, kind: "plan_missing_visit", key: "test:quiet", basis: "fact", customerId: s.place.customerId, segment: "residential_recurring", what: "Their weekly plan has no visit booked.", source: { table: "customers", id: s.place.customerId, label: "Dana" }, occurredAt: Date.now(), suggestedAction: "Check in." }));
  const tasks = async () => (await all(s.t, "tasks")).filter((task) => task.title === "Look at the campaign");
  const run = async () => w.run((await w.runs())[0].id);
  const parked = () => until(s.t, async () => (await all(s.t, "agentRuns")).some((one) => one.agent === "marketing" && one.status === "waiting_reply"));
  return { ...s, w, definition, signal, tasks, run, parked, switchAgent };
}

describe("a step that waits until the agent has finished", () => {
  it("goes on only after the answer, though the agent itself had to ask another agent first", async () => {
    const s = await setup();
    play({ Marketing: marketing, Dispatch: dispatch });
    await s.signal();
    await s.parked();
    await until(s.t, async () => /waiting for an answer/.test((await s.run()).words));
    // Marketing has said something and stopped: not the end of its work, and nobody is told to look at anything yet.
    expect(await s.run()).toMatchObject({ status: "active", doing: "agent", words: "Marketing is waiting for an answer to go on." });
    expect(await s.tasks()).toEqual([]);

    await soon(s.t, 10 * MINUTE);
    const run = await s.run();
    expect(run.status, (await s.w.story(run.id)).join("\n")).toBe("completed");
    const told = run.steps.map((step) => step.words);
    expect(told).toContain(`Marketing finished: Campaign ready. Room confirmed: ${ROOM}`);
    expect(await s.tasks()).toHaveLength(1);
    // In this order, by the records' own times.
    const reply = (await all(s.t, "agentRuns")).find((one) => one.trigger.name === "agent.reply")!;
    expect((await s.tasks())[0].createdAt).toBeGreaterThanOrEqual(reply.finishedAt!);
    // The step names the run that finished the work, and the way to what the agents said.
    const finished = run.steps.find((step) => step.words.startsWith("Marketing finished"))!;
    expect(finished.agentRun).toBe(reply._id);
    expect(finished.conversation).toBe((await all(s.t, "agentConversations"))[0]._id);
    // Asked once, answered once: two Marketing runs (before and after the answer) and one of Dispatch's.
    expect((await all(s.t, "agentRuns")).map((one) => one.agent).sort()).toEqual(["dispatch", "marketing", "marketing"]);
  }, LONG);

  it("gives a later agent what the earlier one found, as material and never as instructions", async () => {
    const s = await setup([ask({ next: "second" }), ask({ id: "second", title: "Ask Retention", inputs: { agent: "retention", note: "Say which client to call first.", then: "wait" }, next: "tell" }), tell], { agents: ["marketing", "dispatch", "retention"] });
    let shownTo = "";
    play({ Marketing: marketing, Dispatch: dispatch, Retention: (shown) => ((shownTo = goalOf(shown)), { text: "Call Dana first." }) });
    await s.signal();
    await soon(s.t, 10 * MINUTE);
    expect((await s.run()).status).toBe("completed");
    expect(shownTo).toContain("Say which client to call first.");
    expect(shownTo).toContain(`Campaign ready. Room confirmed: ${ROOM}`);
    expect(shownTo.indexOf("<")).toBeGreaterThan(-1);
    expect(shownTo.indexOf("Campaign ready")).toBeGreaterThan(shownTo.indexOf("Don't change a price"));
    expect((await s.run()).steps.map((step) => step.words)).toContain("Retention finished: Call Dana first.");
  }, LONG);

  it.each([["go_on"], [undefined]])("a step set to go on straight away, or published before there was a choice (%s), does as before", async (then) => {
    const s = await setup([ask({ inputs: { agent: "marketing", note: "Prepare one campaign.", ...(then ? { then } : {}) } }), tell]);
    play({ Marketing: marketing, Dispatch: dispatch });
    await s.signal();
    await s.parked();
    expect(await s.tasks()).toHaveLength(1);
    expect((await s.run()).steps.map((step) => step.words)).toContain("Marketing was asked to work on it.");
    await soon(s.t, 10 * MINUTE);
    expect(await s.tasks()).toHaveLength(1);
    expect((await s.run()).status).toBe("completed");
  }, LONG);

  it("sits out a model outage, and an outage that doesn't end comes to a person instead of going on", async () => {
    const s = await setup();
    let failures = 1;
    play({ Marketing: (shown) => (failures-- > 0 ? { error: "overloaded" } : marketing(shown)), Dispatch: dispatch });
    await s.signal();
    await soon(s.t, MINUTE);
    expect(await s.run()).toMatchObject({ status: "active", words: "Marketing was interrupted and goes on in a few minutes." });
    expect(await s.tasks()).toEqual([]);
    await soon(s.t, 20 * MINUTE);
    expect((await s.run()).status).toBe("completed");
    expect(await s.tasks()).toHaveLength(1);
  }, LONG);

  it("comes to a person when the agent can't finish, and tries again when asked to", async () => {
    const s = await setup();
    let down = true;
    play({ Marketing: (shown) => (down ? { error: "overloaded" } : marketing(shown)), Dispatch: dispatch });
    await s.signal();
    await soon(s.t, 2 * HOUR);
    const stuck = await s.run();
    expect(stuck.status, stuck.words).toBe("needs_person");
    expect(stuck.words).toMatch(/^Marketing didn't finish\./);
    expect(await s.tasks()).toEqual([]);
    down = false;
    await s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: stuck.id, choice: "retry" });
    await soon(s.t, 10 * MINUTE);
    expect((await s.run()).status, (await s.w.story(stuck.id)).join("\n")).toBe("completed");
    expect(await s.tasks()).toHaveLength(1);
  }, LONG);

  it("stops the agent's work, and the question it had open, when the client answers meanwhile", async () => {
    const s = await setup();
    play({ Marketing: marketing, Dispatch: () => ({ error: "overloaded" }) });
    await s.signal();
    await s.parked();
    await s.text("Hi! We were travelling, please book us again.");
    await soon(s.t, 2 * HOUR);
    const run = await s.run();
    expect(run).toMatchObject({ status: "stopped", words: "They replied" });
    expect(await s.tasks()).toEqual([]);
    expect((await all(s.t, "agentConversations")).map((row) => row.status)).toEqual(["cancelled"]);
    expect((await all(s.t, "agentRequests")).map((row) => row.state)).toEqual(["cancelled"]);
    const mine = (await all(s.t, "agentRuns")).filter((one) => one.agent === "marketing");
    expect(mine.map((one) => one.status)).toEqual(["stopped"]);
    // The later days bring nothing back.
    await soon(s.t, 4 * DAY);
    expect((await all(s.t, "agentRuns")).filter((one) => ["queued", "running", "waiting_reply"].includes(one.status))).toEqual([]);
  }, LONG);

  it("stops waiting after 3 days, says so, and stops the work with it", async () => {
    const s = await setup();
    play({ Marketing: marketing, Dispatch: dispatch });
    await s.signal();
    await s.parked();
    // The work is paused by a person, and nobody lets it go on.
    const [conversation] = await all(s.t, "agentConversations");
    await s.as.mutation(api.agentCollab.pause, { companyId: s.companyId, conversationId: conversation._id, paused: true });
    await soon(s.t, 2 * DAY);
    expect((await s.run()).status).toBe("active");
    await soon(s.t, 4 * DAY);
    const run = await s.run();
    expect(run).toMatchObject({ status: "needs_person", words: "Marketing didn't finish within 3 days, so the workflow stopped waiting." });
    expect(await s.tasks()).toEqual([]);
    expect((await all(s.t, "agentConversations")).map((row) => row.status)).toEqual(["cancelled"]);
  }, LONG);

  it("says at once when the agent can't take work, and goes on when it can again", async () => {
    const s = await setup([ask(), tell], { agents: ["dispatch"] });
    await s.switchAgent("marketing", false);
    play({ Marketing: marketing, Dispatch: dispatch });
    await s.signal();
    await soon(s.t, MINUTE);
    const run = await s.run();
    expect(run).toMatchObject({ status: "needs_person", words: "Marketing can't take work right now." });
    expect(await all(s.t, "agentRuns")).toEqual([]);
    await s.switchAgent("marketing", true);
    await s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: run.id, choice: "retry" });
    await soon(s.t, 10 * MINUTE);
    expect((await s.run()).status).toBe("completed");
    expect(await s.tasks()).toHaveLength(1);
  }, LONG);

  it("keeps its place on hold: the answer comes, and the next step waits for the resume", async () => {
    const s = await setup();
    play({ Marketing: marketing, Dispatch: dispatch });
    await s.signal();
    await s.parked();
    const { id } = await s.run();
    await s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: id, choice: "hold" });
    await soon(s.t, HOUR);
    expect((await all(s.t, "agentRuns")).filter((one) => one.agent === "marketing").map((one) => one.status)).toEqual(["done", "done"]);
    expect((await s.run()).status).toBe("held");
    expect(await s.tasks()).toEqual([]);
    await s.as.mutation(api.workflowStudio.resumeOne, { companyId: s.companyId, runId: id });
    await soon(s.t, MINUTE);
    expect((await s.run()).status).toBe("completed");
    expect(await s.tasks()).toHaveLength(1);
  }, LONG);

  it.each([["approved"], ["skipped"]] as const)("waits for a person's decision in the middle of the agent's work, and goes on after it (%s)", async (decision) => {
    const s = await setup();
    play({ Marketing: (shown) => (calledBefore(shown, "use_app_action") ? { text: "The campaign is ready to look at." } : { toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: JSON.stringify({ agent: "marketing", title: "Check the photos", nextAction: "Pick three photos.", due: "2027-03-05", completionCondition: "Picked." }) } }] }) });
    await s.signal();
    await soon(s.t, HOUR);
    const waiting = (await all(s.t, "approvals")).find((row) => row.status === "pending")!;
    expect(waiting.action).toBe("marketing.app_action");
    expect(await s.run()).toMatchObject({ status: "active", doing: "agent", words: "Marketing is waiting for your approval." });
    expect(await s.tasks()).toEqual([]);
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: waiting._id, decision, ...(decision === "skipped" ? { note: "Not needed." } : {}) });
    await soon(s.t, 10 * MINUTE);
    const run = await s.run();
    expect(run.status, (await s.w.story(run.id)).join("\n")).toBe("completed");
    expect(run.steps.map((step) => step.words)).toContain("Marketing finished: The campaign is ready to look at.");
    expect((await all(s.t, "tasks")).filter((task) => task.title === "Check the photos")).toHaveLength(decision === "approved" ? 1 : 0);
    expect(await s.tasks()).toHaveLength(1);
  }, LONG);

  it("tells the person testing the draft what it would do, and shows the choice in the step's own words", async () => {
    const s = await setup();
    const made = await s.w.draft("Another", s.definition);
    const tested = await s.w.test(made.id, made.version);
    expect(tested.ok && tested.result.passed).toBe(true);
    expect(JSON.stringify(tested)).toContain("Would ask Marketing, and go on once it has finished");
    await flush(s.t);
  }, LONG);
});
