/**
 * @vitest-environment edge-runtime
 *
 * Shared work between agents when something goes wrong or takes long: a model outage, a lost worker, a deadline, a pause, a
 * switch, and what each of them charges.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { calledBefore, capacityScene, collabEnv, DAY, goalOf, HOUR, MINUTE, OWNER_ANSWERS, OWNER_ASKS, play, requestIn, soon, switchOff, switchOn, team, until, world, type Shown, type World } from "../../tests/collabHarness";
import { person, type T } from "../../tests/harness";
import { staffWith } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { api, internal } from "../_generated/api";
import type { MockTurn } from "./runtime/providers/mock";
import { redactAbout, scrubShared } from "./collab/erase";
import { enqueueAgentRun } from "./runtime/runs";

const LONG = 60_000;
let restore: () => void;
beforeEach(() => {
  restore = collabEnv();
});
afterEach(() => restore());

const look = { name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } };
const WAITING = "Your work in this chat was waiting for";
const answered = (shown: Shown): MockTurn => (calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [look, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: "There is room." } }] });

/** Sales asks Dispatch and repeats what came back. Each side can be given a turn of its own first. */
function scene(parts: { dispatch?: (shown: Shown) => MockTurn | undefined; final?: (shown: Shown) => MockTurn | undefined } = {}) {
  play({
    Sales: (shown) => {
      const goal = goalOf(shown);
      if (goal.includes(WAITING)) return parts.final?.(shown) ?? { text: `Final: ${/answered: <said by="Dispatch">([^<]*)</.exec(goal)?.[1] ?? /No answer: ([^\n]*)/.exec(goal)?.[1] ?? "nothing"}` };
      return calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Is there room on Friday?" } }] };
    },
    Dispatch: (shown) => parts.dispatch?.(shown) ?? answered(shown),
  });
}
const finals = async (s: World, threadId: Parameters<World["answers"]>[0]) => (await s.answers(threadId)).filter((text) => text.startsWith("Final"));
const pendingTasks = async (s: World) => (await s.table("tasks")).filter((task) => task.key?.startsWith("collab:"));
/** A worker or scheduler that died: what was due never happens. */
const loseTheWorker = (t: T) => t.run(async (ctx) => {
  for (const row of await ctx.db.system.query("_scheduled_functions").collect()) if (row.state.kind === "pending") await ctx.scheduler.cancel(row._id);
});

describe("when an agent can't answer", () => {
  it("tries again after a model outage, and answers once", async () => {
    const s = await world();
    let failures = 2;
    scene({ dispatch: () => (failures-- > 0 ? { error: "overloaded" } : undefined) });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t, 2 * HOUR);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
    expect((await s.requests())[0]).toMatchObject({ state: "resolved", attempts: expect.any(Number) });
    expect(await pendingTasks(s)).toEqual([]);
  }, LONG);

  it("stops after a bounded number of tries, says so in the chat, and never asks someone else", async () => {
    const s = await world();
    scene({ dispatch: () => ({ text: "" }) });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t, DAY);
    const [request] = await s.requests();
    expect(request).toMatchObject({ state: "blocked", attempts: 3 });
    expect((await s.runs()).filter((run) => run.agent === "dispatch")).toHaveLength(3);
    expect(await finals(s, threadId)).toEqual([expect.stringMatching(/^Final: Dispatch finished without an answer\./)]);
    expect((await s.conversations())[0].status).toBe("resolved");
  }, LONG);

  it("tells the asker at once when the other agent is paused, and leaves nothing waiting", async () => {
    const s = await world();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["dispatch"] }));
    const heard: string[] = [];
    play({ Sales: (shown) => (calledBefore(shown, "ask_agent") ? (heard.push(JSON.stringify(shown.messages.at(-1))), { text: "Dispatch is paused, so I can't check." }) : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Room?" } }] }) });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t, HOUR);
    expect(heard[0]).toContain("this agent is paused");
    expect(await s.answers(threadId)).toEqual(["Dispatch is paused, so I can't check."]);
    expect((await s.runs()).every((run) => run.status === "done")).toBe(true);
    expect((await s.requests()).map((row) => row.state)).toEqual(["blocked"]);
    expect(await s.runs()).toHaveLength(1);
    expect((await s.conversations())[0]).toMatchObject({ status: "resolved", outcome: "Dispatch is paused, so I can't check." });
  }, LONG);

  it("goes on without the answer, once, when a person doesn't reply in time", async () => {
    const s = await world();
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    expect((await s.requests())[0]).toMatchObject({ state: "needs_information", holder: { kind: "person" } });
    await soon(s.t, 3 * DAY);
    for (let i = 0; i < 3; i += 1) {
      await s.sweep();
      await soon(s.t, HOUR);
    }
    const [request] = await s.requests();
    expect(request).toMatchObject({ state: "expired", closedWhy: expect.stringContaining("Nobody answered the question in time") });
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.reply")).toHaveLength(1);
    expect((await s.answers(threadId)).at(-1)).toBe("I couldn't confirm the dates.");
    // An answer that comes after that is told so, and starts nothing.
    await expect(s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: request.revision, text: "Two" })).rejects.toThrow(/closed/);
  }, LONG);

  it("tells a person once, by a task, when nobody is in a chat to hear it", async () => {
    const s = await world();
    await s.enable("retention");
    play({ Retention: (shown) => (goalOf(shown).includes("was waiting for") ? { text: "Noted without it." } : calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Can the crew go back?" } }] }), Dispatch: () => ({ text: "" }) });
    await s.t.run((ctx) => enqueueAgentRun(ctx, { companyId: s.companyId, agent: "retention", trigger: { kind: "event", name: "retention_case.opened" }, entityKey: `customers:${s.customerId}`, dedupKey: "e1", goal: "Look at this case." }));
    await soon(s.t, DAY);
    for (let i = 0; i < 3; i += 1) {
      await s.sweep();
      await soon(s.t, HOUR);
    }
    const [request] = await s.requests();
    expect(request.state).toBe("blocked");
    expect(request.requestedBy).toBeUndefined();
    const tasks = await pendingTasks(s);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: "open" });
    expect((await s.conversations())[0].audience).toBe("managers");
  }, LONG);
});

describe("when the record is gone", () => {
  it("takes a name out of every place shared work keeps words: findings, a missing detail and a watch included", async () => {
    const s = await world();
    scene();
    await s.chat("Room on Friday?");
    await soon(s.t);
    const cleanerId = await s.cleaner("Zelda Quill");
    const [conversation] = await s.conversations();
    const [request] = await s.requests();
    const [message] = await s.messages(conversation._id);
    await s.t.run(async (ctx) => {
      await ctx.db.patch(message._id, { text: "Zelda Quill can go.", findings: [{ metric: "lead", value: "Zelda Quill", support: "suggestion" }] } as never);
      await ctx.db.patch(request._id, { missing: { messageId: message._id, field: "lead", question: "Is Zelda Quill free?", reason: "Zelda Quill said so." } });
      for (const conversationId of [conversation._id, undefined]) await ctx.db.insert("agentSubscriptions", { companyId: s.companyId, agent: "dispatch", conversationId, subject: `cleaners:${cleanerId}`, event: "cleaner_ready", purpose: "To book Zelda Quill", recurring: false, restrictions: [], status: "active", seen: [], timesFired: 0, lastEventAt: Date.now(), expiresAt: Date.now() + DAY, createdAt: Date.now(), pending: { count: 1, words: ["Zelda Quill became ready"], dueAt: Date.now() + DAY } });
    });
    const everything = () => s.t.run(async (ctx) => JSON.stringify([await ctx.db.query("agentConversationMessages").collect(), await ctx.db.query("agentRequests").collect(), await ctx.db.query("agentConversations").collect(), await ctx.db.query("agentSubscriptions").collect()]));
    expect((await everything()).match(/Zelda Quill/g)).toHaveLength(8);
    expect(await s.t.run((ctx) => scrubShared(ctx, s.companyId, (text) => text.replaceAll("Zelda Quill", "Former cleaner")))).toBe(4);
    const after = await everything();
    expect(after).not.toContain("Zelda");
    expect(after.match(/Former cleaner/g)).toHaveLength(8);
    // Ids are not words: the request still points at its message.
    expect((await s.requests())[0].missing?.messageId).toBe(message._id);
    // Erased, a watch on the person ends and says nothing of them.
    await s.t.run((ctx) => redactAbout(ctx, s.companyId, `cleaners:${cleanerId}`));
    expect(await everything()).not.toContain("Former cleaner became ready");
    expect((await s.subscriptions()).map((row) => [row.status, row.purpose])).toEqual([["cancelled", "Removed at the person's request."], ["cancelled", "Removed at the person's request."]]);
  }, LONG);

  it("ends the work and removes its words when the client is erased, and an answer afterwards starts nothing", async () => {
    const s = await world();
    capacityScene(s);
    await s.chat(OWNER_ASKS);
    await soon(s.t);
    const [request] = await s.requests();
    expect(request.state).toBe("needs_information");
    await s.as.mutation(api.dataRights.eraseCustomer, { companyId: s.companyId, customerId: s.customerId, confirm: "ERASE" });
    await soon(s.t);
    expect((await s.conversations())[0]).toMatchObject({ status: "cancelled", subject: "Removed" });
    expect((await s.requests())[0].state).toBe("cancelled");
    const said = await s.messages();
    expect(said.length).toBeGreaterThan(0);
    expect(said.every((row) => row.text === "Removed at the person's request.")).toBe(true);
    const before = (await s.runs()).length;
    await expect(s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: 1, text: "Two" })).rejects.toThrow(/closed/);
    await soon(s.t, 3 * DAY);
    expect((await s.runs()).length).toBe(before);
    const shown = (await s.as.query(api.agentCollab.get, { companyId: s.companyId, conversationId: request.conversationId }))!;
    expect(shown.messages.every((row) => row.redacted)).toBe(true);
    expect(JSON.stringify(shown)).not.toContain("Baltimore");
  }, LONG);
});

describe("doing nothing twice", () => {
  it("tells the run that goes on what was already done before it waited, and in a try that failed", async () => {
    const s = await world();
    const task = (title: string) => ({ name: "use_app_action", input: { tool: "create_task", arguments: JSON.stringify({ agent: "sales", title, nextAction: "Call.", due: "2027-03-05", completionCondition: "Called." }) } });
    const goals: string[] = [];
    let fail = true;
    play({
      Sales: (shown) => {
        const goal = goalOf(shown);
        if (!goal.includes(WAITING)) return calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [task("Call Imani"), { name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Is there room on Friday?" } }] };
        if (!calledBefore(shown, "use_app_action")) goals.push(goal);
        if (goals.length === 1 && !calledBefore(shown, "use_app_action")) return { toolCalls: [task("Send the plan")] };
        if (fail) return ((fail = false), { error: "overloaded" });
        return { text: "Final: both are on the list." };
      },
      Dispatch: answered,
    });
    const { threadId } = await s.chat("Add a task to call Imani, and see if Friday works.");
    await soon(s.t, 3 * HOUR);
    expect((await s.answers(threadId)).at(-1)).toBe("Final: both are on the list.");
    expect(goals[0]).toContain("You already carried this out");
    expect(goals[0]).toContain("Call Imani");
    expect(goals.at(-1)).toContain("Send the plan");
    expect((await s.table("tasks")).filter((row) => ["Call Imani", "Send the plan"].includes(row.title)).map((row) => row.title).sort()).toEqual(["Call Imani", "Send the plan"]);
  }, LONG);
});

describe("when the way back breaks", () => {
  it("keeps the answer when the chat is busy and its run's inbox is full", async () => {
    const s = await world();
    scene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.requests())[0]?.state === "answered");
    // Another run holds the chat, with as many waiting notes as it keeps.
    const busy = await s.t.run(async (ctx) => {
      const origin = (await ctx.db.query("agentRuns").collect()).find((run) => run.agent === "sales")!;
      const { _id, _creationTime, collab, ...rest } = origin;
      void _id;
      void _creationTime;
      void collab;
      return ctx.db.insert("agentRuns", { ...rest, dedupKey: "busy", status: "running", heartbeatAt: Date.now(), inbox: Array.from({ length: 20 }, (_, i) => `[n${i}] note`) });
    });
    await soon(s.t, 10 * MINUTE);
    expect(await finals(s, threadId)).toEqual([]);
    expect((await s.t.run((ctx) => ctx.db.get(busy)))!.inbox).toHaveLength(20);
    expect((await s.continuations())[0].state).toBe("ready");
    await s.t.run((ctx) => ctx.db.patch(busy, { status: "done", finishedAt: Date.now() }));
    vi.advanceTimersByTime(5 * MINUTE);
    await s.sweep();
    await soon(s.t);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
  }, LONG);

  it("tries the final answer again after an outage, and says it once", async () => {
    const s = await world();
    let failures = 2;
    scene({ final: () => (failures-- > 0 ? { error: "overloaded" } : undefined) });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t, 2 * HOUR);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
    // One note per try in the chat, each on its own run; the question itself was asked once.
    expect((await s.runs()).filter((run) => run.agent === "dispatch")).toHaveLength(1);
    expect((await s.continuations())[0].state).toBe("consumed");
  }, LONG);

  it("picks up what a lost worker left between the answer and the asker", async () => {
    const s = await world();
    scene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.continuations())[0]?.state === "ready");
    await loseTheWorker(s.t);
    await soon(s.t, HOUR);
    expect(await finals(s, threadId)).toEqual([]);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(await s.sweep()).toMatchObject({ delivered: 1 });
    await soon(s.t);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
    // The next sweeps find nothing to do.
    vi.advanceTimersByTime(HOUR);
    expect(await s.sweep()).toEqual({ delivered: 0, expired: 0, restarted: 0, overdue: 0 });
  }, LONG);

  it("starts the question again when the agent's own worker was lost", async () => {
    const s = await world();
    scene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.requests()).length === 1);
    const [request] = await s.requests();
    await loseTheWorker(s.t);
    // The runtime gives up on the lost run; the question is still owed.
    await s.t.run((ctx) => ctx.db.patch(request.runId!, { status: "failed", endReason: "interrupted" }));
    const asker = (await s.runs()).find((run) => run.agent === "sales")!;
    if (asker.status !== "waiting_reply") await s.t.run((ctx) => ctx.db.patch(asker._id, { status: "waiting_reply" }));
    vi.advanceTimersByTime(5 * MINUTE);
    expect(await s.sweep()).toMatchObject({ restarted: 1 });
    await soon(s.t, HOUR);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
  }, LONG);

  it("doesn't start a second run beside one the runtime goes on with by itself", async () => {
    const s = await world();
    await s.enable("quality");
    await s.enable("retention");
    let failures = 1;
    play({ Quality: (shown) => (failures-- > 0 ? { error: "overloaded" } : answered(shown)) });
    const runId = await s.t.run(async (ctx) => (await enqueueAgentRun(ctx, { companyId: s.companyId, agent: "quality", trigger: { kind: "event", name: "agent_handoff.opened" }, entityKey: "x:1", dedupKey: "h1", goal: "Look." }))!.runId);
    await s.t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("agentConversations", { companyId: s.companyId, subject: "x", audience: "managers", origin: { kind: "event" }, participants: ["retention", "quality"], restrictions: [], status: "active", holder: { kind: "agent", agent: "quality" }, used: { runs: 1, costMicros: 0, requests: 1 }, limits: { runs: 16, costMicros: 3_000_000, requests: 10 }, nextSeq: 1, lastAt: Date.now(), createdAt: Date.now() });
      const requestId = await ctx.db.insert("agentRequests", { companyId: s.companyId, conversationId, from: "retention", to: "quality", mode: "delegate", question: "Look.", constraints: [], restrictions: [], subjects: [], state: "working", holder: { kind: "agent", agent: "quality" }, required: false, revision: 1, depth: 1, rounds: 0, attempts: 1, rechecks: 0, runId, askedPerson: [], dueAt: Date.now() + DAY, dedupKey: "h1", createdAt: Date.now(), updatedAt: Date.now() });
      await ctx.db.patch(runId, { goal: `requestId ${requestId}`, transcript: JSON.stringify([{ role: "user", text: `requestId ${requestId}` }]), collab: { conversationId, role: "answer", requestId, revision: 1, depth: 1 } });
    });
    await soon(s.t, 2 * MINUTE);
    vi.advanceTimersByTime(4 * MINUTE);
    expect(await s.sweep()).toMatchObject({ restarted: 0 });
    await soon(s.t, HOUR);
    expect((await s.runs()).filter((run) => run.agent === "quality")).toHaveLength(1);
    expect((await s.requests())[0].state).toMatch(/answered|resolved/);
  }, LONG);
});

describe("pausing and switching off", () => {
  it("holds everything while paused, keeps the time that was left, and goes on after", async () => {
    const s = await world();
    scene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.requests()).length === 1);
    const [conversation] = await s.conversations();
    await s.as.mutation(api.agentCollabWork.pause, { companyId: s.companyId, conversationId: conversation._id, paused: true });
    await soon(s.t, 5 * DAY);
    vi.advanceTimersByTime(5 * DAY);
    await s.sweep();
    await soon(s.t);
    expect((await s.requests())[0].state).toBe("working");
    expect(await finals(s, threadId)).toEqual([]);
    expect((await s.conversations())[0]).toMatchObject({ status: "paused", pausedBy: s.owner._id });
    await s.as.mutation(api.agentCollabWork.pause, { companyId: s.companyId, conversationId: conversation._id, paused: false });
    expect((await s.requests())[0].dueAt).toBeGreaterThan(Date.now());
    await soon(s.t);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
  }, LONG);

  it("starts nothing while the Owner has it off, keeps every question, and goes on from there without repeating any", async () => {
    const s = await world();
    scene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.requests())[0]?.state === "answered");
    await s.as.mutation(api.agentCollabWork.saveSettings, { companyId: s.companyId, stopped: true });
    await soon(s.t, 2 * HOUR);
    vi.advanceTimersByTime(HOUR);
    await s.sweep();
    await soon(s.t);
    expect(await finals(s, threadId)).toEqual([]);
    expect((await s.requests())[0].state).toBe("answered");
    expect(await s.as.query(api.agentCollab.status, { companyId: s.companyId })).toMatchObject({ on: false, rolledOut: true, show: true, why: "The Owner has switched off agents working together." });
    // Off, agents ask each other one way as before.
    play({ Sales: (shown) => (calledBefore(shown, "ask_agent") ? { text: "Asked." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Look at Monday." } }] }), Dispatch: () => ({ text: "Looked." }) });
    await s.chat("And Monday?");
    await soon(s.t);
    expect(await s.requests()).toHaveLength(1);

    scene();
    await s.as.mutation(api.agentCollabWork.saveSettings, { companyId: s.companyId, stopped: false });
    vi.advanceTimersByTime(5 * MINUTE);
    await s.sweep();
    await soon(s.t);
    vi.advanceTimersByTime(5 * MINUTE);
    await s.sweep();
    await soon(s.t);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.reply")).toHaveLength(1);
  }, LONG);

  it("is on for a company with no settings row, and every switch works from there", async () => {
    const s = await world();
    const args = { companyId: s.companyId };
    const rows = () => s.t.run((ctx) => ctx.db.query("collaborationSettings").collect());
    const admin = person("staff-ada");
    await staffWith(s.t, admin, []);
    const staffAs = s.t.withIdentity(admin);
    expect(await rows()).toEqual([]);
    // Everyone reads "no row" the same way: the screens, the Owner's settings and the staff console.
    expect(await s.as.query(api.agentCollab.status, args)).toEqual({ on: true, why: null, rolledOut: true, show: true });
    expect(await s.as.query(api.agentCollabWork.settings, args)).toMatchObject({ rolledOut: true, stopped: false, why: null, budgetDollars: 3, notify: "decisions" });
    expect(await staffAs.query(api.agentCollabWork.staffStatus, args)).toMatchObject({ enabled: true, stopped: false, changedAt: null });
    // The Owner's switch, though nothing was ever saved for the company.
    await s.as.mutation(api.agentCollabWork.saveSettings, { ...args, stopped: true });
    expect(await rows()).toMatchObject([{ enabled: true, stopped: true }]);
    expect(await s.as.query(api.agentCollab.status, args)).toMatchObject({ on: false, rolledOut: true });
    await s.as.mutation(api.agentCollabWork.saveSettings, { ...args, stopped: false });
    expect(await s.as.query(api.agentCollab.status, args)).toMatchObject({ on: true });
    // Selestial's, which the Owner can't undo.
    await staffAs.mutation(api.agentCollabWork.setAvailability, { ...args, enabled: false, note: "Something went wrong" });
    expect(await s.as.query(api.agentCollab.status, args)).toMatchObject({ on: false, rolledOut: false, why: "Selestial has switched off agents working together for this company." });
    await expect(s.as.mutation(api.agentCollabWork.saveSettings, { ...args, stopped: false })).rejects.toThrow(/switched off/);
    await staffAs.mutation(api.agentCollabWork.setAvailability, { ...args, enabled: true, note: "Fixed" });
    expect(await s.as.query(api.agentCollab.status, args)).toMatchObject({ on: true });
    // One row, however it was changed.
    expect(await rows()).toHaveLength(1);
  }, LONG);

  it("starts nothing by itself for a company that already has records when it comes on", async () => {
    const s = await world();
    for (let i = 0; i < 30; i++) await s.as.mutation(api.jobs.create, { companyId: s.companyId, customerId: s.customerId, propertyId: s.propertyId, serviceType: "standard", scope: "Clean", startsAt: Date.now() + (i + 3) * DAY, endsAt: Date.now() + (i + 3) * DAY + 2 * HOUR, priceCents: 20000 });
    await soon(s.t, HOUR);
    const before = { runs: (await s.runs()).length, tasks: (await s.table("tasks")).length, out: (await s.outbound()).length };
    await s.sweep();
    await s.t.mutation(internal.agents.collab.subscriptions.expire, {});
    await soon(s.t, 2 * HOUR);
    expect(await s.conversations()).toEqual([]);
    expect({ runs: (await s.runs()).length, tasks: (await s.table("tasks")).length, out: (await s.outbound()).length }).toEqual(before);
  }, LONG);

  it("stops with the deployment's own switch, and passes on nothing that happened while it was off", async () => {
    const s = await world();
    const cleanerId = await s.cleaner("Maya");
    await s.t.run((ctx) => ctx.db.insert("agentSubscriptions", { companyId: s.companyId, agent: "dispatch", subject: `cleaners:${cleanerId}`, event: "cleaner_ready", purpose: "x", recurring: true, restrictions: [], status: "active", seen: [], timesFired: 0, lastEventAt: Date.now(), expiresAt: Date.now() + 9 * DAY, createdAt: Date.now() }));
    process.env.COLLABORATION_STOPPED = "1";
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [{ weekday: 1, startMinute: 480, endMinute: 1020 }] });
    await soon(s.t, HOUR);
    delete process.env.COLLABORATION_STOPPED;
    await s.t.mutation(internal.agents.collab.subscriptions.expire, {});
    await soon(s.t, HOUR);
    expect((await s.subscriptions())[0]).toMatchObject({ timesFired: 0, seen: [] });
    await switchOff(s.t, s.companyId);
    await switchOn(s.t, s.companyId);
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.watch")).toEqual([]);
  }, LONG);
});

describe("what it costs", () => {
  async function paid() {
    process.env.BILLING_RATE_CARD = "2026-12r";
    const s = await world();
    billing.seed(s.companyId, { plan: "expand" });
    await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    const charges = () => s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.source?.table === "agentRuns"));
    return { s, charges };
  }

  it("charges each run that finished its work once, nothing for waiting, and leaves no hold open", async () => {
    const { s, charges } = await paid();
    for (const name of ["Maya", "Rosa"]) await s.cleaner(name);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    // Waiting for the owner: every hold is back, and nothing was charged for stopping to wait.
    const waiting = await charges();
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting.filter((row) => ["reserved", "reserving", "pending"].includes(row.state))).toEqual([]);
    await soon(s.t, DAY);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t);
    const runs = await s.runs();
    const rows = await charges();
    expect(rows.filter((row) => ["reserved", "reserving", "pending"].includes(row.state))).toEqual([]);
    const charged = rows.filter((row) => (row.charged ?? 0) > 0);
    // Dispatch's answer and Sales's final answer finished their work. Every stop to wait, and the message that only
    // passed the owner's words on, was part of the same work.
    expect(charged.map((row) => runs.find((run) => run._id === row.source!.id)!.trigger.name).sort()).toEqual(["agent.ask", "agent.reply"]);
    expect(charged.every((row) => row.charged === 1)).toBe(true);
    expect(new Set(charged.map((row) => row.source!.id)).size).toBe(charged.length);
    const [conversation] = await s.conversations();
    expect(conversation.used.costMicros).toBe(runs.reduce((sum, run) => sum + run.costMicros, 0));
  }, LONG);

  it("charges nothing for tries that failed, and once for the one that worked", async () => {
    const { s, charges } = await paid();
    let failures = 1;
    let finalFailures = 1;
    scene({ dispatch: () => (failures-- > 0 ? { error: "overloaded" } : undefined), final: () => (finalFailures-- > 0 ? { error: "overloaded" } : undefined) });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t, 3 * HOUR);
    expect(await finals(s, threadId)).toEqual(["Final: There is room."]);
    const rows = await charges();
    expect(rows.reduce((sum, row) => sum + (row.charged ?? 0), 0)).toBe(2);
    expect(rows.filter((row) => ["reserved", "reserving", "pending"].includes(row.state))).toEqual([]);
  }, LONG);
});

describe("work handed over", () => {
  const TASK = { name: "use_app_action", input: { tool: "create_task", arguments: JSON.stringify({ agent: "dispatch", title: "Hold Friday for Imani", nextAction: "Keep Friday 9 AM free.", due: "2027-03-05", completionCondition: "Friday is kept." }) } };
  const handOver = { agent: "dispatch", needAnswer: true, mode: "delegate", task: "Put Friday at 9 on Dispatch's list.", actions: ["dispatch.app_action"], doneWhen: "The task is on the list." };
  const parts = (final: string) => ({
    Sales: (shown: Shown): MockTurn => (goalOf(shown).includes("was waiting for") ? { text: final } : calledBefore(shown, "ask_agent") ? { text: "Handed over." } : { toolCalls: [{ name: "ask_agent", input: handOver }] }),
    Dispatch: (shown: Shown): MockTurn => {
      // Told what an earlier try carried out, it reports that instead of doing it again.
      const did = goalOf(shown).includes("You already carried this out") && goalOf(shown).includes("Hold Friday for Imani");
      if (!did && !calledBefore(shown, "use_app_action")) return { toolCalls: [{ name: "offer_visit", input: { jobId: "x", cleanerId: "y" } }, TASK] };
      return calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: "It is on the list." } }] };
    },
  });

  it("stays inside its contract, and closes on what was really carried out", async () => {
    const s = await world();
    play(parts("Done: it is on Dispatch's list."));
    const { threadId } = await s.chat("Get Friday at 9 on Dispatch's list.");
    await soon(s.t);
    const [handoff] = await s.table("agentHandoffs");
    expect(handoff).toMatchObject({ from: "sales", to: "dispatch", kind: "asked_work", capabilities: ["dispatch.app_action"], verification: "The task is on the list.", status: "done", outcome: expect.stringContaining("Hold Friday for Imani") });
    const run = (await s.runs()).find((row) => row.agent === "dispatch")!;
    expect(run.allowedActions).toEqual(["dispatch.app_action"]);
    const steps = (await s.steps(run._id)).filter((step) => step.kind === "tool");
    expect(steps[0]).toMatchObject({ tool: "offer_visit", decision: "refused" });
    expect(steps[1].decision).toMatch(/^executed/);
    expect((await s.table("tasks")).filter((task) => task.title === "Hold Friday for Imani")).toHaveLength(1);
    const answer = (await s.messages()).find((row) => row.kind === "answer")!;
    expect(answer.actions?.join(" ")).toBeTruthy();
    expect((await s.answers(threadId)).at(-1)).toBe("Done: it is on Dispatch's list.");
  }, LONG);

  it("carries out what a person approved even though it was switched off meanwhile, and goes on when it is back", async () => {
    const s = await world();
    await s.enable("sales");
    await s.enable("dispatch");
    play(parts("Noted."));
    await s.t.run((ctx) => enqueueAgentRun(ctx, { companyId: s.companyId, agent: "sales", trigger: { kind: "event", name: "sales_inquiry.received" }, entityKey: `customers:${s.customerId}`, dedupKey: "e1", goal: "Look at this inquiry." }));
    await soon(s.t);
    const approval = (await s.table("approvals")).find((row) => row.status === "pending")!;
    expect((await s.requests())[0]).toMatchObject({ state: "awaiting_approval", holder: { kind: "person" } });
    await s.as.mutation(api.agentCollabWork.saveSettings, { companyId: s.companyId, stopped: true });
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await soon(s.t);
    expect((await s.table("tasks")).filter((task) => task.title === "Hold Friday for Imani")).toHaveLength(1);
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.reply")).toEqual([]);
    await s.as.mutation(api.agentCollabWork.saveSettings, { companyId: s.companyId, stopped: false });
    for (let i = 0; i < 2; i += 1) {
      vi.advanceTimersByTime(5 * MINUTE);
      await s.sweep();
      await soon(s.t);
    }
    expect((await s.table("tasks")).filter((task) => task.title === "Hold Friday for Imani")).toHaveLength(1);
    expect((await s.conversations())[0].status).toBe("resolved");
  }, LONG);
});

describe("a model that writes nothing", () => {
  const silent = { text: "" };
  // Seen on a real backend: an empty reply ended the work as done, and the person's answer was the word "Finished."
  it("is asked once more, and its words are the answer", async () => {
    const s = await world();
    await team(s);
    let empty = 1;
    capacityScene(s, { sales: (shown) => (goalOf(shown).includes("was waiting for") && empty-- > 0 ? silent : undefined) });
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t);
    const answers = await s.answers(threadId);
    expect(answers).not.toContain("Finished.");
    expect(answers.filter((text) => text.includes("stronger option"))).toHaveLength(1);
    expect((await s.conversations()).map((row) => row.status)).toEqual(["resolved"]);
  }, LONG);

  it("has failed when it stays silent, so the answer is delivered again and nothing is charged for the silence", async () => {
    const s = await world();
    await team(s);
    let empty = 2;
    capacityScene(s, { sales: (shown) => (goalOf(shown).includes("was waiting for") && empty-- > 0 ? silent : undefined) });
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t, 10 * MINUTE);
    const replies = (await s.runs()).filter((run) => run.trigger.name === "agent.reply");
    expect(replies.map((run) => [run.status, run.error ?? null])).toEqual([["failed", "The model gave no answer."], ["done", null]]);
    expect((await s.answers(threadId)).filter((text) => text.includes("stronger option"))).toHaveLength(1);
    expect((await s.conversations())[0].outcome).toContain("stronger option");
  }, LONG);

  it("may say nothing after it asked: that run is waiting, and says so", async () => {
    const s = await world();
    await team(s);
    capacityScene(s, { sales: (shown) => (!goalOf(shown).includes("was waiting for") && !goalOf(shown).includes("can't answer") && calledBefore(shown, "ask_agent") ? silent : undefined) });
    const { threadId } = await s.chat(OWNER_ASKS);
    await until(s.t, async () => (await s.runs()).some((run) => run.agent === "sales" && run.status === "waiting_reply"));
    const first = (await s.runs()).find((run) => run.agent === "sales")!;
    expect(first.result).toBe("Asked. This goes on here when the answer comes.");
    expect(first.turns).toBe(2);
    expect(threadId).toBeTruthy();
  }, LONG);
});

describe("an answer that meets an outage", () => {
  const said = async (s: World) => (await s.messages()).filter((row) => row.kind === "reply" && row.from.kind === "person");
  const final = async (s: World, threadId: Parameters<World["answers"]>[0]) => (await s.answers(threadId)).filter((text) => text.includes("stronger option"));

  // Seen on a real backend: the model went down as people answered, and their question stayed open as if they had said nothing.
  it.each([["in a message of their own", false], ["while the agent was still talking", true]])("is kept when the run that has it fails, and goes on by itself (%s)", async (_, joins) => {
    const s = await world();
    await team(s);
    let down = 0;
    let joined: ReturnType<typeof s.chat> | null = null;
    capacityScene(s, {
      sales: (shown) => {
        const words = shown.messages.map((row) => (row.role === "user" ? row.text : "")).join("\n");
        if (words.includes("Waiting for this person to answer") && down++ < 1) return { error: "overloaded" };
        if (joins && !joined && calledBefore(shown, "request_clarification")) joined = s.chat(OWNER_ANSWERS, "sales", thread.threadId);
        return undefined;
      },
    });
    const thread = await s.chat(OWNER_ASKS);
    await soon(s.t, 10_000);
    if (!joins) await s.chat(OWNER_ANSWERS, "sales", thread.threadId);
    await soon(s.t, 10_000);
    // Failed, and says so. The question still waits, and nobody has to do anything.
    expect((await s.runs()).filter((run) => run.status === "failed")).toHaveLength(1);
    expect(await said(s)).toEqual([]);
    await soon(s.t, 10 * MINUTE);
    expect((await said(s)).map((row) => row.text)).toEqual([OWNER_ANSWERS]);
    expect(await final(s, thread.threadId)).toHaveLength(1);
    expect((await s.runs()).filter((run) => run.status === "failed")).toEqual([]);
  }, LONG);

  it("leaves it alone when they answered on the card meanwhile, and never passes it on twice", async () => {
    const s = await world();
    await team(s);
    let down = 0;
    capacityScene(s, { sales: (shown) => (goalOf(shown).includes("Waiting for this person to answer") && down++ < 1 ? { error: "overloaded" } : undefined) });
    const thread = await s.chat(OWNER_ASKS);
    await soon(s.t, 10_000);
    await s.chat(OWNER_ANSWERS, "sales", thread.threadId);
    await soon(s.t, 10_000);
    const [conversation] = await s.conversations();
    const [request] = await s.requests();
    await s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: conversation._id, requestId: request._id, revision: request.revision, text: "Two cleaners." });
    await soon(s.t, 10 * MINUTE);
    expect((await said(s)).map((row) => row.text)).toEqual(["Two cleaners."]);
    expect(await final(s, thread.threadId)).toHaveLength(1);
  }, LONG);

  it("is given up after a bounded number of tries, with the question still open for them", async () => {
    const s = await world();
    await team(s);
    capacityScene(s, { sales: (shown) => (goalOf(shown).includes("Waiting for this person to answer") ? { error: "overloaded" } : undefined) });
    const thread = await s.chat(OWNER_ASKS);
    await soon(s.t, 10_000);
    await s.chat(OWNER_ANSWERS, "sales", thread.threadId);
    await soon(s.t, 3 * HOUR);
    const carrying = (await s.runs()).filter((run) => run.status === "failed");
    expect(carrying.map((run) => run.autoRetries)).toEqual([3]);
    expect((await s.conversations())[0].status).toBe("needs_you");
    expect(await final(s, thread.threadId)).toEqual([]);
  }, LONG);
});

describe("a delivery the backend turned away", () => {
  // Seen on a real backend with forty requests at once: the step ran out of time, and people waited for the five-minute sweep.
  it("is brought again within half a minute, without the sweep, and said once", async () => {
    const s = await world();
    await team(s);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    const ready = async () => (await s.continuations()).find((row) => row.purpose === "answer" && row.state === "ready");
    // Its step is lost the moment it is scheduled.
    let lost = 0;
    await until(s.t, async () => {
      if (!(await ready())) return false;
      lost = await s.t.run(async (ctx) => {
        const due = (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.name.includes("deliver") && row.name.endsWith(":deliver"));
        for (const row of due) await ctx.scheduler.cancel(row._id);
        return due.length;
      });
      return true;
    });
    expect(lost).toBeGreaterThan(0);
    const from = Date.now();
    await soon(s.t, 30_000);
    expect(Date.now() - from).toBeLessThan(31_000);
    expect((await s.answers(threadId)).filter((text) => text.includes("stronger option"))).toHaveLength(1);
    expect((await s.conversations()).map((row) => row.status)).toEqual(["resolved"]);
  }, LONG);
});

describe("an answer that comes while the agent is still talking", () => {
  // Seen on a real backend with a real model: the person was asked, answered within seconds, and Sales, which had their words
  // in front of it, was told they had not answered. The question then waited for good.
  it("is passed on by the run it joined, once, and the work goes on to the end", async () => {
    const s = await world();
    await team(s);
    let joined = "";
    let answer: ReturnType<typeof s.chat> | null = null;
    capacityScene(s, {
      sales: (shown) => {
        const added = shown.messages.slice(1).map((row) => (row.role === "user" ? row.text : "")).find((text) => text.includes("Waiting for this person to answer"));
        if (added) joined = added;
        // The question is on their screen, and they answer it while the model writes its last line.
        else if (calledBefore(shown, "request_clarification")) answer ??= s.chat(OWNER_ANSWERS, "sales", thread.threadId);
        return undefined;
      },
    });
    const thread = await s.chat(OWNER_ASKS);
    await soon(s.t);
    const clarify = (await s.runs()).find((run) => run.trigger.name === "agent.clarify")!;
    expect((await answer!).runId).toBe(clarify._id);
    expect(joined).toContain(OWNER_ANSWERS);
    const replies = (await s.messages()).filter((row) => row.kind === "reply");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ from: { kind: "person" }, text: OWNER_ANSWERS });
    expect((await s.conversations()).map((row) => row.status)).toEqual(["resolved"]);
    expect((await s.answers(thread.threadId)).filter((text) => text.includes("stronger option"))).toEqual(["Thursday at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 Thursdays and 6 of 8 Fridays. No slots have been reserved. Would you like a draft proposal?"]);
  }, LONG);
});

describe("approvals", () => {
  it("withdraws what a run prepared when the answer behind it changes, so the old one can't be approved", async () => {
    const s = await world();
    await s.enable("sales");
    await s.enable("dispatch");
    let prepared = 0;
    play({
      Sales: (shown) => {
        if (!goalOf(shown).includes("was waiting for")) return calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Is there room on Friday?" } }] };
        if (prepared++ > 0) return { text: "Final: nothing to do." };
        return { toolCalls: [{ name: "use_app_action", input: { tool: "create_task", arguments: JSON.stringify({ agent: "sales", title: "Offer Friday", nextAction: "Offer Friday at 9.", due: "2027-03-05", completionCondition: "Offered." }) } }] };
      },
      Dispatch: answered,
    });
    // Work nobody asked for: whatever it wants to change waits for a person.
    await s.t.run((ctx) => enqueueAgentRun(ctx, { companyId: s.companyId, agent: "sales", trigger: { kind: "event", name: "sales_inquiry.received" }, entityKey: `customers:${s.customerId}`, dedupKey: "e1", goal: "Look at this inquiry." }));
    await soon(s.t);
    const approval = (await s.table("approvals")).find((row) => row.status === "pending")!;
    expect(approval.action).toBe("sales.app_action");
    const [conversation] = await s.conversations();
    expect(conversation).toMatchObject({ status: "needs_you", holder: { kind: "person" } });
    const shown = await s.as.query(api.agentCollab.get, { companyId: s.companyId, conversationId: conversation._id });
    expect(shown!.approvals).toEqual([expect.objectContaining({ id: approval._id, agent: "sales" })]);

    const [request] = await s.requests();
    await s.as.mutation(api.agentCollabWork.followUp, { companyId: s.companyId, conversationId: conversation._id, requestId: request._id, text: "What about Mondays instead?" });
    expect(await s.t.run((ctx) => ctx.db.get(approval._id))).toMatchObject({ status: "skipped", note: expect.stringContaining("Withdrawn") });
    await expect(s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" })).rejects.toThrow(/already/i);
    await soon(s.t);
    expect((await s.table("tasks")).filter((task) => task.title === "Offer Friday")).toEqual([]);
    expect((await s.requests())[0]).toMatchObject({ revision: 2, question: "What about Mondays instead?", state: "resolved" });
    expect((await s.conversations())[0]).toMatchObject({ status: "resolved", outcome: "Final: nothing to do." });
  }, LONG);
});
