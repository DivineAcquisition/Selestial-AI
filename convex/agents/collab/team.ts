/**
 * One question from Selestial AI to several agents (docs/agents/collaboration.md, "One question, several agents"). Each
 * agent looks at its own records and answers; the answers are put together from the records when every one that is needed
 * is in, or the time is up (deliver.ts `combined`). Selestial AI waits for nothing: its own answer in the chat is written
 * already, and a live card under it shows where the question stands.
 *
 * About an objective, the question goes with the plan version in force: it adds no step, starts none of the plan's steps,
 * counts against the objectives' daily limit, and is asked again if the plan changes while it is out. Every run is a
 * consultation: nothing here can start, publish, spend, hire, discount or contact anyone.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { dailyRunCap, runsToday } from "../../lib/objectives/engine";
import { objectivesOff } from "../../lib/objectives/guard";
import { mayWork } from "../../lib/objectives/lifecycle";
import type { Role } from "../../lib/roles";
import type { Agent } from "../../lib/statuses";
import { availability } from "../chat/start";
import type { Ref, Restriction } from "./schema";
import { collaborationOff, HOUR, MAX_FAN_OUT } from "./settings";
import { addMessage, checkedRefs, continuationsOf, dueWithin, insertRequest, nameOf, openConversation, refresh, requestsOf, SYSTEM, type Conversation } from "./store";

export type TeamPart = { agent: Agent; question: string; required: boolean };
export type AskedTeam = { ok: true; conversation: Conversation; asked: { agent: Agent; ok: boolean; why?: string }[] } | { ok: false; why: string };

export async function askTeam(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; member: Doc<"members">; role: Role; chatId?: Id<"conversations">; question: string; parts: TeamPart[]; objectiveId?: string; about?: string[]; dueInHours?: number; restrictions: Restriction[]; key: string },
): Promise<AskedTeam> {
  const { company, member, role } = input;
  const companyId = company._id;
  const off = await collaborationOff(ctx, companyId);
  if (off) return { ok: false, why: off };
  const parts = [...new Map(input.parts.map((part) => [part.agent, part])).values()].slice(0, MAX_FAN_OUT);
  if (parts.length < 2) return { ok: false, why: "Name at least two agents. For one agent, use hand_to_agent." };
  const now = Date.now();

  let objective: Conversation["objective"];
  let about = (await checkedRefs(ctx, companyId, input.about ?? [])).refs;
  if (input.objectiveId) {
    const id = ctx.db.normalizeId("objectives", input.objectiveId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== companyId) return { ok: false, why: "There is no such objective." };
    const stopped = await objectivesOff(ctx, companyId);
    if (stopped) return { ok: false, why: stopped };
    if (row.activated && mayWork(row, row.revision)) {
      const cap = dailyRunCap();
      if ((await runsToday(ctx, companyId, now, cap)) + parts.length > cap) return { ok: false, why: `Your objectives have reached today's limit of ${cap} agent runs. Ask again tomorrow, or without the objective.` };
      objective = { objectiveId: row._id, revision: row.revision, step: "question" };
    }
    about = [{ table: "objectives", id: row._id } as Ref, ...about];
  }

  const asked: { agent: Agent; ok: boolean; why?: string }[] = [];
  const can: TeamPart[] = [];
  for (const part of parts) {
    const state = await availability(ctx, { member, role, company, companyId }, part.agent);
    if (state.ok) can.push(part);
    else asked.push({ agent: part.agent, ok: false, why: state.why });
  }
  if (!can.length) return { ok: false, why: asked.map((row) => `${nameOf(row.agent)}: ${row.why}`).join(" ") };

  const conversation = await openConversation(ctx, { companyId, subject: input.question, origin: { kind: "selestial", ...(input.chatId ? { chatId: input.chatId } : {}) }, audience: "member", memberId: member._id, ...(objective ? { objective } : {}), participants: can.map((part) => part.agent), restrictions: input.restrictions });
  await addMessage(ctx, conversation._id, { kind: "instruction", from: { kind: "selestial" }, text: input.question });
  const dueAt = dueWithin(now, input.dueInHours ? now + input.dueInHours * HOUR : undefined);
  const continuationId = await ctx.db.insert("agentContinuations", { companyId, conversationId: conversation._id, purpose: "answer", entityKey: `selestial:${conversation._id}`, waitingOn: [], parked: [], state: "waiting", revision: 1, key: `team:${conversation._id}`, attempts: 0, dueAt, createdAt: now, updatedAt: now });

  const requests = [];
  for (const part of can) {
    const request = await insertRequest(ctx, { conversation: (await ctx.db.get(conversation._id))!, to: part.agent, mode: "consult", question: part.question, expected: `Your part of a wider question: ${input.question}`, restrictions: input.restrictions, subjects: about, required: part.required, requestedBy: { memberId: member._id, via: "selestial" }, depth: 1, dueAt, dedupKey: `${input.key}:${part.agent}` });
    await ctx.db.patch(request._id, { continuationId });
    requests.push({ request, part });
  }
  // Every question is on the list before any agent starts, so an early answer never finds the rest missing.
  await ctx.db.patch(continuationId, { waitingOn: requests.map(({ request, part }) => ({ requestId: request._id, required: part.required })) });
  for (const row of asked) await addMessage(ctx, conversation._id, { kind: "note", from: SYSTEM, text: `${nameOf(row.agent)} wasn't asked: ${row.why}` });
  for (const { part } of requests) asked.push({ agent: part.agent, ok: true });
  // Started straight after this is saved, each in its own step: the card shows any that could not take it, and why.
  await ctx.scheduler.runAfter(0, internal.agents.collab.deliver.startAsked, { conversationId: conversation._id });
  await refresh(ctx, conversation._id);
  return { ok: true, conversation: (await ctx.db.get(conversation._id))!, asked };
}

/** Where a team question stands, for Selestial AI to report. The answers are the records' own, with what is missing. */
export async function teamState(ctx: QueryCtx | MutationCtx, conversation: Conversation) {
  const requests = await requestsOf(ctx, conversation._id);
  const parts = [];
  for (const request of requests) {
    const answer = request.answerId ? await ctx.db.get(request.answerId) : null;
    parts.push({ agent: request.to, name: nameOf(request.to), state: request.state, needed: request.required, answer: answer?.text ?? null, checkedAgainstRecords: (answer?.evidence ?? []).some((row) => row.kind === "verified"), notConfirmed: answer?.unknowns ?? [], suggestion: answer?.recommendation ?? null, why: request.closedWhy ?? null });
  }
  const done = (await continuationsOf(ctx, conversation._id)).some((row) => row.purpose === "answer" && row.state === "consumed");
  return { status: conversation.status, finished: done, together: conversation.outcome ?? null, parts };
}
