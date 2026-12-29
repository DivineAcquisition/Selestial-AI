/**
 * Shared by the tests of agents working together: a synthetic cleaning company in Baltimore with an isolated clock, and
 * model stand-ins that answer from what they were really shown (tool results and the goal), never from fixed numbers.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { LLMMessage, LLMTool } from "../convex/agents/runtime/provider";
import { mockAgentLLM, type MockTurn } from "../convex/agents/runtime/providers/mock";
import type { Agent } from "../convex/lib/statuses";
import { mockOutbox } from "../convex/lib/messaging/provider";
import { company, readyMessaging, start, workTextsAllowed, type T } from "./harness";

export type As = ReturnType<T["withIdentity"]>;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Monday, March 1, 2027, 9:00 AM in Baltimore. The clocks change on March 14, inside every eight-week check. */
export const NOW = Date.UTC(2027, 2, 1, 14, 0);
export const BALTIMORE = "America/New_York";
export const ZIP = "21230";
const THURSDAY = 4;
const FRIDAY = 5;

export function collabEnv() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.AGENT_LLM_PROVIDER = "mock";
  process.env.MESSAGING_PROVIDER = "mock";
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  mockAgentLLM.script = [];
  mockAgentLLM.seen = [];
  mockAgentLLM.respond = undefined;
  mockOutbox.length = 0;
  return () => {
    vi.useRealTimers();
    mockAgentLLM.respond = undefined;
    for (const key of ["AGENT_LLM_PROVIDER", "MESSAGING_PROVIDER", "ACTION_LINK_SECRET", "COLLABORATION_STOPPED"]) delete process.env[key];
  };
}

/**
 * Runs what is due within `ms`, in separate transactions as the scheduler would, and nothing later: a deadline two days
 * off stays two days off.
 */
export async function soon(t: T, ms = 2 * MINUTE): Promise<void> {
  const until = Date.now() + ms;
  for (let round = 0; round < 400; round += 1) {
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.scheduledTime <= until).map((row) => row.scheduledTime));
    if (!due.length) return;
    vi.advanceTimersByTime(Math.max(1, Math.min(...due) - Date.now() + 1));
    await t.finishInProgressScheduledFunctions();
  }
  throw new Error("Work kept scheduling more work.");
}

/** Steps the scheduler one due moment at a time until `there`, so a test can act between two transactions. */
export async function until(t: T, there: () => Promise<boolean>, ms = 10 * MINUTE): Promise<void> {
  const end = Date.now() + ms;
  for (let round = 0; round < 400; round += 1) {
    await t.finishInProgressScheduledFunctions();
    if (await there()) return;
    const next = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.scheduledTime <= end).map((row) => row.scheduledTime));
    if (!next.length) break;
    vi.advanceTimersByTime(Math.max(1, Math.min(...next) - Date.now()));
  }
  await t.finishInProgressScheduledFunctions();
  if (!(await there())) throw new Error("It never got there.");
}

export type Shown = { system: string; messages: LLMMessage[]; tools: LLMTool[] };
/** What the model was last given: its goal (first message) and, after a tool, that tool's parsed answer. */
export const goalOf = (shown: Pick<Shown, "messages">) => (shown.messages[0].role === "user" ? shown.messages[0].text : "");
export const lastTools = (shown: Pick<Shown, "messages">): { status: string; result?: Record<string, unknown>; why?: string; summary?: string }[] => {
  const last = shown.messages[shown.messages.length - 1];
  return last.role === "tool" ? last.results.map((row) => JSON.parse(row.content)) : [];
};
export const calledBefore = (shown: Pick<Shown, "messages">, name: string) => shown.messages.some((row) => row.role === "assistant" && row.toolCalls.some((call) => call.name === name));
export const agentIn = (shown: Pick<Shown, "system">): string => /^You are ([^,]+),/.exec(shown.system)?.[1] ?? "";
export const requestIn = (text: string) => /requestId (\w+)/.exec(text)?.[1] ?? "";

/** Each agent's stand-in, by its name in the prompt ("Sales", "Dispatch"). */
export function play(parts: Record<string, (shown: Shown) => MockTurn | undefined>) {
  mockAgentLLM.respond = (request) => parts[agentIn(request)]?.(request as Shown);
}

export type World = Awaited<ReturnType<typeof world>>;

export async function world(options: { collaboration?: boolean; plan?: string } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Harbor Home Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: (options.plan ?? "expand") as "expand", timezone: BALTIMORE }));
  const smsNumber = await readyMessaging(t, companyId, "Harbor Home Cleaning");
  if (options.collaboration !== false) await switchOn(t, companyId);
  const owner = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!);
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Imani Brooks", kind: "home" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "14 Light St", city: "Baltimore", region: "MD", postalCode: ZIP } });
  const s = {
    t,
    as,
    companyId,
    smsNumber,
    owner,
    customerId,
    propertyId,
    /** A ready cleaner who serves the area on these weekdays, 8 to 5. */
    cleaner: async (name: string, weekdays: number[] = [THURSDAY, FRIDAY], areas: string[] = [ZIP]) => {
      const cleanerId = await as.mutation(api.cleaners.create, { companyId, name, engagement: "contractor", skills: [], serviceAreas: areas });
      await as.mutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
      await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: weekdays.map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 17 * 60 })) });
      await workTextsAllowed(as, companyId, cleanerId);
      await as.mutation(api.cleaners.setPay, { companyId, cleanerId, pay: { kind: "share", shareBps: 5000 } });
      return cleanerId;
    },
    /** Away for the whole of these local dates. */
    away: (cleanerId: Id<"cleaners">, dates: string[]) => t.run(async (ctx) => {
      for (const date of dates) await ctx.db.insert("availabilityExceptions", { companyId, cleanerId, date, kind: "unavailable", by: { kind: "system" }, createdAt: Date.now() } as never);
    }),
    chat: async (text: string, agent: Agent = "sales", threadId?: Id<"agentThreads">, who: As = as) => who.mutation(api.agentChat.send, { companyId, agent, text, ...(threadId ? { threadId } : {}) }),
    thread: async (threadId: Id<"agentThreads">, who: As = as) => (await who.query(api.agentChat.thread, { companyId, threadId }))!,
    /** What the chat says as answers, oldest first. */
    answers: async (threadId: Id<"agentThreads">, who: As = as) => (await who.query(api.agentChat.thread, { companyId, threadId }))!.messages.map((row) => row.run).filter((run) => run?.status === "done" && run.result).map((run) => run!.result!),
    runs: () => t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).filter((row) => row.companyId === companyId)),
    steps: (runId: Id<"agentRuns">) => t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", runId)).collect()),
    requests: () => t.run((ctx) => ctx.db.query("agentRequests").collect()),
    conversations: () => t.run((ctx) => ctx.db.query("agentConversations").collect()),
    continuations: () => t.run((ctx) => ctx.db.query("agentContinuations").collect()),
    messages: (conversationId?: Id<"agentConversations">) => t.run(async (ctx) => (await ctx.db.query("agentConversationMessages").collect()).filter((row) => !conversationId || row.conversationId === conversationId).sort((a, b) => a.seq - b.seq)),
    subscriptions: () => t.run((ctx) => ctx.db.query("agentSubscriptions").collect()),
    /** Messages to anyone outside the company. The account's own notices to the Owner are not one. */
    outbound: () => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.companyId === companyId && row.purpose !== "member_notice")),
    table: <K extends "jobs" | "bookings" | "bookingHolds" | "capacityHolds" | "assignments" | "approvals" | "tasks" | "salesQuotes" | "hiringNeeds" | "agentHandoffs" | "situations">(name: K) => t.run(async (ctx) => (await ctx.db.query(name).collect()) as Doc<K>[]),
    sweep: () => t.mutation(internal.agents.collab.deliver.sweep, {}),
    enable: async (agent: Agent) => t.run(async (ctx) => void (await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() }))),
  };
  return s;
}

/** Two cleaners who both work Thursdays and Fridays, one of them away on two Fridays. */
export async function team(s: World) {
  const maya = await s.cleaner("Maya");
  const devon = await s.cleaner("Devon");
  await s.away(devon, ["2027-03-19", "2027-04-09"]);
  return { maya, devon };
}

export async function switchOn(t: T, companyId: Id<"companies">) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("collaborationSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
    if (row) await ctx.db.patch(row._id, { enabled: true, stopped: false, onSince: Date.now(), updatedAt: Date.now() });
    else await ctx.db.insert("collaborationSettings", { companyId, enabled: true, stopped: false, onSince: Date.now(), updatedAt: Date.now() });
  });
}
export async function switchOff(t: T, companyId: Id<"companies">) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("collaborationSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
    if (row) await ctx.db.patch(row._id, { stopped: true, updatedAt: Date.now() });
  });
}

// ── The acceptance scenario ──────────────────────────────────────────────────────────────────────

export const OWNER_ASKS = "Can we take a three-hour clean every Friday at 9 AM in Baltimore for the next eight weeks? If Friday is unreliable, find a better day. Don’t contact the customer or book anything yet.";
export const OWNER_ANSWERS = "Two cleaners. Keep the same lead if possible.";

/** Sales and Dispatch as the scenario has them. Every number they say is read from the tool or the goal in front of them. */
export function capacityScene(s: { customerId: Id<"customers">; propertyId: Id<"properties"> }, more: { sales?: (shown: Shown) => MockTurn | undefined; dispatch?: (shown: Shown) => MockTurn | undefined } = {}) {
  play({
    Sales: (shown) => more.sales?.(shown) ?? sales(shown, s),
    Dispatch: (shown) => more.dispatch?.(shown) ?? dispatch(shown),
  });
}

function sales(shown: Shown, s: { customerId: Id<"customers">; propertyId: Id<"properties"> }): MockTurn {
  const goal = goalOf(shown);
  if (goal.includes("can't answer your question yet")) {
    // Its own missing detail: looks for it in the services, then asks the person once.
    if (!calledBefore(shown, "look_up")) return { toolCalls: [{ name: "look_up", input: { tool: "list_services" } }] };
    if (!calledBefore(shown, "request_clarification")) return { toolCalls: [{ name: "request_clarification", input: { requestId: requestIn(goal), question: "Does this clean need one cleaner or two?", field: "crew size", reason: "No quote or service on record says it.", askPerson: true } }] };
    return { text: "One question for you above, then I can finish checking." };
  }
  if (goal.includes("Your work in this chat was waiting for")) return { text: finalWords(goal) };
  if (goal.includes("Waiting for this person to answer")) {
    if (!calledBefore(shown, "reply_to_agent")) return { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goal), answer: "Two cleaners, same lead if possible." } }] };
    return { text: "Thanks. I'm checking the dates with that." };
  }
  if (!calledBefore(shown, "ask_agent")) {
    return { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Can we cover all eight visits of a three-hour clean every Friday at 9 AM, including travel time? Compare Thursday if Friday has gaps.", expected: "Dates fully covered for each day, the conflicts, and whether one lead can take them all.", about: [`customers:${s.customerId}`, `properties:${s.propertyId}`] } }] };
  }
  return { text: "I'm checking the dates with Dispatch." };
}

function dispatch(shown: Shown): MockTurn {
  const goal = goalOf(shown);
  const requestId = requestIn(goal);
  const crew = /answered: <said by="[^"]*">[^<]*\b(one|two|three|1|2|3)\b/i.exec(goal)?.[1]?.toLowerCase();
  const propertyId = /properties:(\w+)/.exec(goal)?.[1];
  const customerId = /customers:(\w+)/.exec(goal)?.[1];
  const last = lastTools(shown)[0];
  if (!calledBefore(shown, "check_recurring_coverage")) return { toolCalls: [{ name: "check_recurring_coverage", input: { weekdays: ["Friday", "Thursday"], time: "09:00", durationMinutes: 180, visits: 8, propertyId, customerId, ...(crew ? { crew: { one: 1, two: 2, three: 3 }[crew] ?? Number(crew) } : {}) } }] };
  if (last?.status === "not_found") return { toolCalls: [{ name: "request_clarification", input: { requestId, question: "Does this require one cleaner or two? The quote has no crew size.", field: "crew size", reason: "Whether a date is covered depends on it." } }] };
  if (last?.status === "ok" && last.result?.findings) {
    const found = last.result.findings as Record<string, { value: number; outOf?: number }>;
    const best = String(last.result.stronger);
    return { toolCalls: [{ name: "reply_to_agent", input: { requestId, answer: `${best} is the stronger day: a full crew is free on ${best.startsWith("Thursday") ? found.thursdaysFullyCovered.value : found.fridaysFullyCovered.value} of 8 dates.`, findings: ["fridaysFullyCovered", "thursdaysFullyCovered"].map((metric) => ({ metric, value: String(found[metric].value), outOf: 8 })), unknowns: ["No cleaner has been asked or has accepted."], recommendation: `Offer ${best} after checking again.` } }] };
  }
  return { text: "Sent." };
}

/** Sales's final words, put together from what it was given: the stronger day and the figures the schedule shows. */
export function finalWords(goal: string): string {
  const line = (day: string) => new RegExp(`${day}s at 9:00 AM: full crew of (\\d+) free on (\\d+) of (\\d+) dates`).exec(goal);
  const thursday = line("Thursday");
  const friday = line("Friday");
  const best = /the stronger day is (\w+)s at/.exec(goal)?.[1];
  if (!thursday || !friday || !best) return "I couldn't confirm the dates.";
  const of = (day: RegExpExecArray) => `${day[2]} of ${day[3]}`;
  return `${best} at 9 AM is the stronger option. A crew of ${thursday[1]} is free on ${of(best === "Thursday" ? thursday : friday)} ${best}s and ${of(best === "Thursday" ? friday : thursday)} ${best === "Thursday" ? "Friday" : "Thursday"}s. No slots have been reserved. Would you like a draft proposal?`;
}
