/**
 * @vitest-environment edge-runtime
 *
 * Two-way work between agents (docs/agents/collaboration.md), through the real chat, runtime, scheduler and schedule
 * engine, with the model and message delivery stood in for.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentIn, calledBefore, capacityScene, collabEnv, goalOf, lastTools, OWNER_ANSWERS, OWNER_ASKS, play, requestIn, soon, team, until, world, type World } from "../../tests/collabHarness";
import { addMember } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mockAgentLLM } from "./runtime/providers/mock";

const LONG = 60_000;
let restore: () => void;
beforeEach(() => {
  restore = collabEnv();
});
afterEach(() => restore());

const nothingHappened = async (s: World) => {
  expect(await s.outbound()).toEqual([]);
  for (const table of ["jobs", "bookings", "bookingHolds", "capacityHolds", "assignments", "approvals", "salesQuotes"] as const) expect(await s.table(table), table).toEqual([]);
};

describe("Sales and Dispatch: a recurring visit", () => {
  it("shows on the client a person attached, though the agent named no record in its question", async () => {
    const s = await world();
    await team(s);
    play({
      Sales: (shown) => (calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Is there room on Fridays?" } }] }),
      Dispatch: () => ({ text: "Looking." }),
    });
    await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "sales", text: "Ask Dispatch about Fridays.", records: [{ table: "customers", id: s.customerId }, { table: "properties", id: s.propertyId }] });
    await soon(s.t, 10_000);
    const [conversation] = await s.conversations();
    const onClient = await s.as.query(api.agentCollab.forRecord, { companyId: s.companyId, table: "customers", id: s.customerId });
    expect(onClient.map((row) => row.id)).toEqual([conversation._id]);
    expect((await s.requests())[0].subjects).toEqual([{ table: "customers", id: s.customerId }, { table: "properties", id: s.propertyId }]);
  }, 60_000);

  it("answers the owner once, after one question, from the eight real dates", async () => {
    const s = await world();
    await team(s);
    capacityScene(s);

    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);

    // Dispatch lacked the crew size, Sales found no record of it, and the owner is asked once, in the chat.
    const [request] = await s.requests();
    expect(request).toMatchObject({ from: "sales", to: "dispatch", mode: "consult", state: "needs_information", revision: 1, rounds: 1 });
    expect(request.holder).toMatchObject({ kind: "person", memberId: s.owner._id });
    expect(request.missing?.question).toBe("Does this clean need one cleaner or two?");
    // Read from the owner's own words: neither agent was told to pass them on.
    expect(request.restrictions).toEqual(["no_contact", "no_booking"]);
    expect((await s.thread(threadId)).messages.filter((row) => row.role === "user")).toHaveLength(1);
    // Nobody pretends to be finished, and nothing is charged or running while the owner thinks.
    expect((await s.runs()).map((run) => [run.agent, run.status])).toEqual([["sales", "waiting_reply"], ["dispatch", "waiting_reply"], ["sales", "waiting_reply"]]);

    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t);

    const answers = await s.answers(threadId);
    expect(answers.at(-1)).toBe("Thursday at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 Thursdays and 6 of 8 Fridays. No slots have been reserved. Would you like a draft proposal?");
    expect(answers.filter((text) => text.includes("stronger option"))).toHaveLength(1);
    // The owner wrote twice and carried nothing between agents: the question went out once and came back once.
    expect((await s.thread(threadId)).messages.filter((row) => row.role === "user")).toHaveLength(2);
    expect(await s.requests()).toHaveLength(1);

    const [conversation] = await s.conversations();
    expect(conversation).toMatchObject({ status: "resolved", audience: "member", memberId: s.owner._id });
    const said = await s.messages(conversation._id);
    expect(said.map((row) => row.kind)).toEqual(["question", "clarification", "clarification", "reply", "check", "answer", "resolution"]);
    expect(said.map((row) => row.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // The owner's words are kept as theirs, and Dispatch's figures as checked.
    expect(said[3]).toMatchObject({ from: { kind: "person", memberId: s.owner._id }, text: OWNER_ANSWERS });
    expect(said[5].findings).toEqual([{ metric: "fridaysFullyCovered", value: 6, outOf: 8, support: "verified" }, { metric: "thursdaysFullyCovered", value: 8, outOf: 8, support: "verified" }]);
    expect(said[5].evidence?.[0]).toMatchObject({ kind: "verified" });
    expect(said[5].actions).toBeUndefined();
    const check = said[4].check!;
    expect(check.options.map((option) => [option.label, option.covered, option.outOf])).toEqual([["Fridays at 9:00 AM", 6, 8], ["Thursdays at 9:00 AM", 8, 8]]);
    expect(check.options[0].dates.filter((row) => row.state === "short").map((row) => [row.date, row.conflicts])).toEqual([["2027-03-19", [{ name: "Devon", reason: "said they cannot work that day" }]], ["2027-04-09", [{ name: "Devon", reason: "said they cannot work that day" }]]]);
    expect(check.options[1].sameLead.map((person) => person.name)).toEqual(["Devon", "Maya"]);
    // 9 AM stays 9 AM across the clock change on March 14.
    expect(new Set(check.options[1].dates.map((row) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric" }).format(row.startsAt)))).toEqual(new Set(["9 AM"]));
    await nothingHappened(s);
  }, LONG);

  it("recommends the other day when the records say so", async () => {
    const s = await world();
    const maya = await s.cleaner("Maya");
    await s.cleaner("Devon");
    // Thursdays are the thin day this time.
    await s.away(maya, ["2027-03-11", "2027-03-18", "2027-04-01"]);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t);
    expect((await s.answers(threadId)).at(-1)).toBe("Friday at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 Fridays and 5 of 8 Thursdays. No slots have been reserved. Would you like a draft proposal?");
  }, LONG);

  it("checks again before it answers when the schedule changed under Dispatch's answer", async () => {
    const s = await world();
    const { maya } = await team(s);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await until(s.t, async () => (await s.requests())[0].state === "answered");
    // Between Dispatch's answer and Sales reading it, Maya takes three Thursdays off.
    await s.away(maya, ["2027-03-04", "2027-03-11", "2027-03-25"]);
    await soon(s.t);

    const answers = await s.answers(threadId);
    expect(answers.at(-1)).toContain("6 of 8 Fridays and 5 of 8 Thursdays");
    expect(answers.join(" ")).not.toContain("8 of 8 Thursdays");
    const [request] = await s.requests();
    expect(request).toMatchObject({ revision: 2, rechecks: 1, state: "resolved" });
    const old = (await s.messages()).filter((row) => row.kind === "answer" && row.revision === 1);
    expect(old[0].outdated?.why).toContain("The schedule changed after Dispatch checked it. Thursdays at 9:00 AM: 8 of 8 dates were covered, now 5.");
  }, LONG);

  it("starts over with the new question when the owner changes it while Dispatch is checking", async () => {
    const s = await world();
    await team(s);
    capacityScene(s, {
      sales: (shown) => {
        const goal = goalOf(shown);
        if (!goal.includes("Make it Tuesdays instead")) return undefined;
        if (goal.includes("Your work in this chat was waiting for")) return { text: "Tuesdays don't work." };
        if (!calledBefore(shown, "ask_agent")) return { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", changes: requestIn(goal), task: "Now Tuesdays at 9 AM, three hours, eight visits, two cleaners." } }] };
        return { text: "Changed it. Checking Tuesdays now." };
      },
      dispatch: (shown) => {
        const goal = goalOf(shown);
        if (!goal.includes("Now Tuesdays")) return undefined;
        const last = lastTools(shown)[0];
        const propertyId = /properties:(\w+)/.exec(goal)![1];
        if (!calledBefore(shown, "check_recurring_coverage")) return { toolCalls: [{ name: "check_recurring_coverage", input: { weekdays: ["Tuesday"], time: "09:00", durationMinutes: 180, visits: 8, crew: 2, crewFrom: "record", propertyId } }] };
        if (last?.result?.findings) return { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goal), answer: `Tuesdays have a full crew on ${(last.result.findings as Record<string, { value: number }>).tuesdaysFullyCovered.value} of 8 dates.` } }] };
        return { text: "Sent." };
      },
    });
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat("Actually, make it Tuesdays instead. Make it Tuesdays instead of Friday, two cleaners.", "sales", threadId);
    mockAgentLLM.seen = [];
    await soon(s.t);
    const [request] = await s.requests();
    // One question, on its second version: the Friday one is kept and marked, and nobody answers it any more.
    expect(await s.requests()).toHaveLength(1);
    expect(request).toMatchObject({ revision: 2, state: "resolved", question: "Now Tuesdays at 9 AM, three hours, eight visits, two cleaners." });
    const final = mockAgentLLM.seen.filter((shown) => agentIn(shown) === "Sales" && goalOf(shown).includes("Your work in this chat was waiting for"));
    expect(final).toHaveLength(1);
    expect(goalOf(final[0])).toContain("Tuesdays have a full crew on 0 of 8 dates.");
    expect(goalOf(final[0])).not.toContain("Fridays at 9:00 AM");
    await nothingHappened(s);
  }, LONG);

  it("takes the owner's answer on the card, for exactly the question it shows", async () => {
    const s = await world();
    await team(s);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    const [request] = await s.requests();
    const card = (await s.as.query(api.agentCollab.card, { companyId: s.companyId, conversationId: request.conversationId }))!;
    expect(card.waiting).toEqual([expect.objectContaining({ requestId: request._id, revision: 1, question: "Does this clean need one cleaner or two?", askedBy: "Sales", needs: "Dispatch", mayAnswer: true })]);
    await expect(s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: 7, text: "Two" })).rejects.toThrow(/question changed/);
    const before = (await s.runs()).filter((run) => run.agent === "sales").length;
    expect(await s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: 1, text: "Two cleaners" })).toEqual({ going: true, why: null });
    // Pressing it twice, or from two tabs, gives one answer.
    await expect(s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: 1, text: "Three" })).rejects.toThrow(/already answered/);
    await soon(s.t);
    expect((await s.answers(threadId)).at(-1)).toContain("8 of 8 Thursdays");
    // The answer went straight to Dispatch: no Sales run was spent passing it on.
    expect((await s.runs()).filter((run) => run.agent === "sales").length).toBe(before + 1);
  }, LONG);
});

describe("what stays as it was", () => {
  const oneWay = (task: string) => play({
    Sales: (shown) => (calledBefore(shown, "ask_agent") ? { text: "Asked." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task } }] }),
    Dispatch: () => ({ text: "Looked at it." }),
  });

  it.each([true, false])("asks an agent one way, with a run and nothing else (working together on: %s)", async (collaboration) => {
    const s = await world({ collaboration });
    oneWay("Please staff visit 12.");
    const { threadId } = await s.chat("Get it staffed.");
    await soon(s.t);
    const runs = await s.runs();
    expect(runs.map((run) => [run.agent, run.trigger.name, run.status])).toEqual([["sales", "chat", "done"], ["dispatch", "agent.ask", "done"]]);
    expect(runs[1].entityKey).toMatch(/^ask:/);
    expect(await s.requests()).toEqual([]);
    expect(await s.conversations()).toEqual([]);
    expect(await s.answers(threadId)).toEqual(["Asked."]);
  }, LONG);

  it("offers none of the new tools or words while it is off, and an answer asked for goes out one way", async () => {
    const s = await world({ collaboration: false });
    play({ Sales: (shown) => (calledBefore(shown, "ask_agent") ? { text: "Asked." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Friday?", needAnswer: true } }, { name: "reply_to_agent", input: { requestId: "x", answer: "y" } }] }), Dispatch: () => ({ text: "Fine." }) });
    await s.chat("Can we do Friday? Don't book it.");
    await soon(s.t);
    const sales = mockAgentLLM.seen.find((shown) => agentIn(shown) === "Sales")!;
    for (const name of ["reply_to_agent", "request_clarification", "share_context", "get_shared_context", "get_agent_activity", "get_agent_status", "subscribe_to_event"]) expect(sales.tools).not.toContain(name);
    expect(sales.system).not.toContain("Working with the other agents");
    const run = (await s.runs()).find((row) => row.agent === "sales")!;
    expect(run.restrictions).toBeUndefined();
    expect((await s.steps(run._id)).find((step) => step.tool === "reply_to_agent")).toMatchObject({ decision: "blocked" });
    expect(await s.requests()).toEqual([]);
    expect((await s.runs()).map((row) => row.status)).toEqual(["done", "done"]);
  }, LONG);
});

/** A question to Dispatch that it answers from a look-up, and a Sales reply that repeats it. */
function simpleScene(options: { ask?: Record<string, unknown>; dispatch?: Parameters<typeof play>[0]["Dispatch"] } = {}) {
  play({
    Sales: (shown) => {
      const goal = goalOf(shown);
      if (goal.includes("Your work in this chat was waiting for")) return { text: `Final: ${/answered: <said by="Dispatch">([^<]*)</.exec(goal)?.[1] ?? /No answer: ([^\n]*)/.exec(goal)?.[1] ?? "nothing"}` };
      if (!calledBefore(shown, "ask_agent")) return { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Is there room on Friday?", ...options.ask } }] };
      return { text: "Checking with Dispatch." };
    },
    Dispatch: (shown) => options.dispatch?.(shown) ?? (!calledBefore(shown, "look_up") ? { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } }] } : !calledBefore(shown, "reply_to_agent") ? { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: `There is room (${requestIn(goalOf(shown)).slice(-6)}).` } }] } : { text: "Sent." }),
  });
}

describe("one answer, one way back", () => {
  it.each([
    { how: "shared", collaboration: true, needAnswer: true },
    { how: "one way", collaboration: true, needAnswer: false },
    { how: "one way, switched off", collaboration: false, needAnswer: true },
  ])("says what came of it in the chat once: $how", async ({ how, collaboration, needAnswer }) => {
    const s = await world({ collaboration });
    const shared = how === "shared";
    play({
      Sales: (shown) => (goalOf(shown).includes("Your work in this chat was waiting for") ? { text: "Final: Friday works." } : calledBefore(shown, "ask_agent") ? { text: "Asked Dispatch." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", task: "Can we do Friday?", needAnswer } }] }),
      Dispatch: (shown) => (shared && !calledBefore(shown, "reply_to_agent") ? { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: "Dispatch says Friday works." } }] } : { text: "Dispatch says Friday works." }),
    });
    const { threadId } = await s.chat("Can we do Friday?");
    await soon(s.t);
    // Shared, Sales answers with it, and nothing is posted beside that. One way nobody brings it back, so Dispatch says it.
    const posted = (await s.thread(threadId)).messages.filter((row) => row.role === "agent").map((row) => row.text);
    expect(posted.filter((text) => text.includes("Dispatch says"))).toEqual(shared ? [] : ["Dispatch: Dispatch says Friday works."]);
    expect((await s.answers(threadId)).filter((text) => text.startsWith("Final"))).toHaveLength(shared ? 1 : 0);
  }, LONG);

  it("keeps two private chats about the same customer apart", async () => {
    const s = await world();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-b", "manager");
    simpleScene({ ask: { about: [`customers:${s.customerId}`] } });
    const mine = await s.chat("Room on Friday for Imani?");
    const theirs = await s.chat("Room on Friday for Imani Brooks?", "sales", undefined, manager);
    await soon(s.t);
    const requests = await s.requests();
    expect(requests).toHaveLength(2);
    expect(new Set(requests.map((row) => row.conversationId)).size).toBe(2);
    const [a] = (await s.answers(mine.threadId)).slice(-1);
    const [b] = (await s.answers(theirs.threadId, manager)).slice(-1);
    // Each chat got the answer to its own question (the stand-in signs with the question's id).
    expect(a).toContain(requests[0]._id.slice(-6));
    expect(b).toContain(requests[1]._id.slice(-6));
    expect(requests.map((row) => row.requestedBy?.memberId)).toEqual([s.owner._id, expect.not.stringMatching(s.owner._id)]);
  }, LONG);

  it("delivers once however often it is asked to", async () => {
    const s = await world();
    simpleScene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.continuations())[0]?.state === "ready");
    const [row] = await s.continuations();
    const again = () => s.t.mutation(internal.agents.collab.deliver.deliver, { continuationId: row._id, revision: row.revision });
    expect(await again()).toBe("started");
    expect(await again()).toBe("left");
    await s.sweep();
    await soon(s.t, 20 * 60_000);
    await s.sweep();
    expect(await again()).toBe("left");
    await soon(s.t, 20 * 60_000);
    expect((await s.answers(threadId)).filter((text) => text.startsWith("Final"))).toHaveLength(1);
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.reply")).toHaveLength(1);
    expect((await s.continuations())[0]).toMatchObject({ state: "consumed" });
  }, LONG);

  it("accepts one answer when the agent replies twice", async () => {
    const s = await world();
    simpleScene({
      dispatch: (shown) => {
        const requestId = requestIn(goalOf(shown));
        if (!calledBefore(shown, "look_up")) return { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } }] };
        if (!calledBefore(shown, "reply_to_agent")) return { toolCalls: [{ name: "reply_to_agent", input: { requestId, answer: "First." } }, { name: "reply_to_agent", input: { requestId, answer: "Second." } }] };
        return { text: "Sent." };
      },
    });
    const { threadId } = await s.chat("Room on Friday?");
    await soon(s.t);
    expect((await s.answers(threadId)).at(-1)).toBe("Final: First.");
    expect((await s.messages()).filter((row) => row.kind === "answer")).toHaveLength(1);
  }, LONG);

  it("never gives a typed answer to one of two questions for the person", async () => {
    const s = await world();
    const asks = (agent: string) => ({ name: "ask_agent", input: { agent, needAnswer: true, task: `Question for ${agent}?` } });
    const missing = (field: string) => (shown: Parameters<NonNullable<Parameters<typeof play>[0]["Dispatch"]>>[0]) => (calledBefore(shown, "request_clarification") ? { text: "Asked." } : { toolCalls: [{ name: "request_clarification", input: { requestId: requestIn(goalOf(shown)), question: `What is the ${field}?`, field, reason: "It decides the answer." } }] });
    play({
      Sales: (shown) => {
        const goal = goalOf(shown);
        if (goal.includes("can't answer your question yet")) return calledBefore(shown, "request_clarification") ? { text: "Asked you above." } : { toolCalls: [{ name: "request_clarification", input: { requestId: requestIn(goal), question: /needs one thing: <said by="[^"]*">([^<]*)</.exec(goal)![1], field: "x", reason: "y", askPerson: true } }] };
        if (goal.includes("Questions from this chat that are still open")) return calledBefore(shown, "reply_to_agent") ? { text: "Which question is that for? Please answer on its card." } : { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goal), answer: "Two" } }] };
        return calledBefore(shown, "ask_agent") ? { text: "Checking." } : { toolCalls: [asks("dispatch"), asks("quality")] };
      },
      Dispatch: missing("crew size"),
      Quality: missing("room count"),
    });
    const { threadId } = await s.chat("Plan the Friday clean.");
    await soon(s.t);
    expect((await s.requests()).map((row) => [row.to, row.state, row.holder.kind])).toEqual([["dispatch", "needs_information", "person"], ["quality", "needs_information", "person"]]);
    await s.chat("Two", "sales", threadId);
    await soon(s.t);
    // Still both open: "Two" could be cleaners or rooms, and nobody chose.
    expect((await s.requests()).map((row) => row.state)).toEqual(["needs_information", "needs_information"]);
    const refused = (await s.runs()).at(-1)!;
    expect((await s.steps(refused._id)).find((step) => step.tool === "reply_to_agent")?.why).toMatch(/2 questions are waiting/);
    // The cards say which is which.
    const [first] = await s.requests();
    const card = (await s.as.query(api.agentCollab.card, { companyId: s.companyId, conversationId: first.conversationId }))!;
    expect(card.waiting.map((row) => row.question)).toEqual(["What is the crew size?", "What is the room count?"]);
  }, LONG);

  it("lets the chat do something else meanwhile, and doesn't mix the two", async () => {
    const s = await world();
    await team(s);
    capacityScene(s, { sales: (shown) => (goalOf(shown).includes("What are our hours") ? { text: "Eight to five." } : undefined) });
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.chat("Unrelated: What are our hours?", "sales", threadId);
    await soon(s.t);
    expect((await s.answers(threadId)).at(-1)).toBe("Eight to five.");
    expect((await s.requests())[0]).toMatchObject({ state: "needs_information", holder: { kind: "person" } });
    const [request] = await s.requests();
    await s.as.mutation(api.agentCollabWork.answer, { companyId: s.companyId, conversationId: request.conversationId, requestId: request._id, revision: 1, text: "Two" });
    await soon(s.t);
    expect((await s.answers(threadId)).at(-1)).toContain("8 of 8 Thursdays");
  }, LONG);

  it("waits for every answer it needs, and not for one it doesn't", async () => {
    const s = await world();
    const replies = (answer: string) => (shown: Parameters<NonNullable<Parameters<typeof play>[0]["Dispatch"]>>[0]) => (!calledBefore(shown, "look_up") ? { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } }] } : !calledBefore(shown, "reply_to_agent") ? { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer } }] } : { text: "Sent." });
    play({
      Sales: (shown) => {
        const goal = goalOf(shown);
        if (goal.includes("Your work in this chat was waiting for")) return { text: `Final. ${["Dispatch says yes", "Care says no", "Marketing late"].filter((text) => goal.includes(text)).join("; ")}. ${goal.includes("No answer: it has not answered yet") ? "One is still out." : ""}` };
        return calledBefore(shown, "ask_agent")
          ? { text: "Checking." }
          : { toolCalls: [
              { name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "One?" } },
              { name: "ask_agent", input: { agent: "customer-care", needAnswer: true, task: "Two?" } },
              { name: "ask_agent", input: { agent: "marketing", needAnswer: true, required: false, task: "Three?" } },
            ] };
      },
      Dispatch: replies("Dispatch says yes."),
      Care: replies("Care says no."),
      "Customer Care": replies("Care says no."),
      Marketing: () => ({ text: "", error: "down" }),
    });
    const { threadId } = await s.chat("Can we?");
    await soon(s.t, 30_000);
    const final = (await s.answers(threadId)).filter((text) => text.startsWith("Final"));
    expect(final).toHaveLength(1);
    expect(final[0]).toContain("Dispatch says yes; Care says no");
    // A late optional answer is kept and starts nothing.
    await soon(s.t, 60 * 60_000);
    expect((await s.answers(threadId)).filter((text) => text.startsWith("Final"))).toHaveLength(1);
  }, LONG);
});

describe("stopping it", () => {
  it("ends the question, its run and the wait when the owner presses Stop", async () => {
    const s = await world();
    await team(s);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.as.mutation(api.agentChat.stop, { companyId: s.companyId, threadId });
    expect((await s.conversations())[0].status).toBe("cancelled");
    expect((await s.requests())[0]).toMatchObject({ state: "cancelled", closedWhy: "Stopped by owner-a." });
    expect((await s.runs()).every((run) => ["done", "stopped"].includes(run.status))).toBe(true);
    const before = (await s.runs()).length;
    await soon(s.t, 3 * 24 * 60 * 60_000);
    expect((await s.runs()).length).toBe(before);
    const note = (await s.messages()).at(-1)!;
    expect(note.text).toBe("Stopped by owner-a. Nothing had been sent, booked or changed.");
  }, LONG);

  it("suppresses an answer that arrives after it was cancelled", async () => {
    const s = await world();
    simpleScene();
    const { threadId } = await s.chat("Room on Friday?");
    await until(s.t, async () => (await s.requests())[0]?.state === "answered");
    const [conversation] = await s.conversations();
    await s.as.mutation(api.agentCollabWork.cancel, { companyId: s.companyId, conversationId: conversation._id });
    await soon(s.t, 60 * 60_000);
    expect((await s.answers(threadId)).some((text) => text.startsWith("Final"))).toBe(false);
    expect((await s.runs()).filter((run) => run.trigger.name === "agent.reply")).toEqual([]);
  }, LONG);

  it("removes the shared work with the chat it came from", async () => {
    const s = await world();
    await team(s);
    capacityScene(s);
    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);
    await s.as.mutation(api.agentChat.remove, { companyId: s.companyId, threadId: threadId as Id<"agentThreads"> });
    for (const rows of [await s.conversations(), await s.requests(), await s.messages(), await s.continuations()]) expect(rows).toEqual([]);
    await soon(s.t, 3 * 24 * 60 * 60_000);
    expect((await s.runs()).every((run) => run.status !== "running" && run.status !== "queued")).toBe(true);
  }, LONG);
});
