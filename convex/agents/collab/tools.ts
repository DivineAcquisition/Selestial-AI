/**
 * The tools agents work together with, offered only while agents may work together for the company (registry.ts
 * offeredTools): answering another agent, asking for one missing detail, sharing something it should know, reading what the
 * others know or are doing, and waiting for a change. Asking is ask_agent (tools/workspace.ts).
 *
 * The run says who is speaking, for whom and under which question; no id a model writes can change that. Each tool writes
 * only the shared work's own records.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { runItem } from "../../activity";
import { availability } from "../chat/start";
import { threadOfRun } from "../chat/feed";
import { closeHandoff } from "../../intelligence/handoffs";
import { AGENT_PROFILES } from "../../lib/departments";
import { AGENTS, type Agent } from "../../lib/statuses";
import { roleOf } from "../../lib/roles";
import { memberMayUse } from "../../lib/areas";
import { AGENT_AREAS } from "../runtime/person";
import { defineTool, type AgentTool, type Executed, type ToolCtx } from "../runtime/tool";
import { sharedContext, laneReason } from "./context";
import { askPerson, detailGiven, doneFor, fieldKey, needDetail, settled } from "./deliver";
import { actionsOf, checksFor, evidenceOf, judgeFindings, runSteps } from "./evidence";
import { sameOrigin } from "./ask";
import { restrictionsNow } from "./guard";
import type { Evidence } from "./schema";
import { DAY, HOUR, MAX_ROUNDS } from "./settings";
import { acceptAnswer, addMessage, agentSpeaker, checkedRefs, conversationForRun, joinShared, keyOf, linkRecords, nameOf, refresh, subjectOfRun, type Conversation, type Request } from "./store";
import { cancelSubscription, subscribe, WATCH_NAMES, WATCHES, watchWords } from "./subscriptions";

const together = { together: true as const };

async function requestOf(ctx: ToolCtx, id: unknown): Promise<Request | null> {
  const normal = typeof id === "string" ? ctx.db.normalizeId("agentRequests", id) : null;
  const request = normal ? await ctx.db.get(normal) : null;
  return request && request.companyId === ctx.run.companyId ? request : null;
}

/** The person's own message this run answers, when it answers one: their words, never the model's account of them. */
async function personsWords(ctx: ToolCtx, since: number): Promise<{ id: Id<"agentThreadMessages">; text: string; at: number; memberId: Id<"members"> } | null> {
  const threadId = threadOfRun(ctx.run);
  // Any run in this chat: the one their message started, or one still talking when it came, which it then joined. Either way
  // the message is kept under that run, and only a message they wrote themselves counts.
  if (!threadId) return null;
  const rows = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_created", (q) => q.eq("threadId", threadId))
    .order("desc")
    .take(10);
  const own = rows.find((row) => row.role === "user" && row.via === undefined && row.runId === ctx.run._id && row.createdAt >= since);
  return own?.memberId ? { id: own._id, text: own.text, at: own.createdAt, memberId: own.memberId } : null;
}

/** Questions waiting for this person in this chat. More than one, and a typed answer could be to either. */
export async function waitingForPerson(ctx: MutationCtx, companyId: Id<"companies">, threadId: Id<"agentThreads">): Promise<Request[]> {
  const conversations = await ctx.db
    .query("agentConversations")
    .withIndex("by_thread", (q) => q.eq("origin.threadId", threadId))
    .order("desc")
    .take(20);
  const out: Request[] = [];
  for (const conversation of conversations) {
    if (conversation.companyId !== companyId || conversation.status === "cancelled") continue;
    const rows = await ctx.db
      .query("agentRequests")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .take(40);
    out.push(...rows.filter((row) => row.state === "needs_information" && row.holder.kind === "person"));
  }
  return out;
}

type Findings = { metric: string; value: number | string; outOf?: number }[];

function findingsFrom(input: unknown): Findings {
  if (!Array.isArray(input)) return [];
  return input.map((row) => {
    const item = row as { metric: string; value: string; outOf?: number };
    const number = Number(item.value);
    return { metric: item.metric, value: item.value.trim() !== "" && Number.isFinite(number) ? number : item.value, ...(item.outOf !== undefined ? { outOf: item.outOf } : {}) };
  });
}

/** The receiver's answer. What it looked at and did comes from the run's log; its figures are checked against them. */
async function answer(ctx: ToolCtx, request: Request, input: Record<string, unknown>): Promise<Executed> {
  const steps = await runSteps(ctx, ctx.run);
  const checks = await checksFor(ctx, request);
  const { findings, wrong } = judgeFindings(findingsFrom(input.findings), checks.map((row) => row.check), steps);
  if (wrong.length) return { ok: false, why: `Your figures don't match the check you ran: ${wrong.join("; ")}. Correct them and reply again.` };
  const evidence: Evidence[] = [
    ...checks.map((row): Evidence => ({ kind: "verified", label: `Schedule check: ${row.check.options.map((option) => option.label).join(" and ")}, ${row.check.ask.visits} dates, crew of ${row.check.ask.crew}`, ref: { table: "agentConversationMessages", id: row.id }, asOf: row.check.checkedAt })),
    ...evidenceOf(steps).filter((row) => !row.label.startsWith("Checked recurring coverage")),
  ];
  const named = await checkedRefs(ctx, ctx.run.companyId, (input.sources as string[] | undefined) ?? []);
  await linkRecords(ctx, (await ctx.db.get(request.conversationId))!, named.refs);
  const actions = request.mode === "delegate" ? await doneFor(ctx, request) : actionsOf(steps);
  await acceptAnswer(ctx, request, agentSpeaker(ctx.run.agent), { text: String(input.answer), evidence, findings, unknowns: [...((input.unknowns as string[] | undefined) ?? []), ...(evidence.length ? [] : ["No record was looked at for this answer."])], recommendation: input.recommendation as string | undefined, actions, runId: ctx.run._id });
  // Work handed over under a contract closes on what was really carried out, never on being told about it.
  const handoff = request.handoffId ? await ctx.db.get(request.handoffId) : null;
  if (handoff?.kind === "asked_work" && actions.length) await closeHandoff(ctx, handoff, "done", `Carried out: ${actions.join("; ")}`, { kind: "agent", agent: ctx.run.agent }, { kind: "run_log", ref: { table: "agentRuns", id: ctx.run._id } });
  await settled(ctx, (await ctx.db.get(request._id))!);
  const unmatched = findings.filter((row) => row.support === "suggestion").map((row) => row.metric);
  return { ok: true, summary: `Answered ${request.from ? nameOf(request.from) : "Selestial AI"}.`, result: { received: true, checkedAgainstRecords: evidence.length > 0, ...(unmatched.length ? { notMatchedToARecord: unmatched } : {}), next: "It goes on by itself. Finish with one short line." } };
}

/** The asker's missing detail, from a record it read or from the person's own message. */
async function detail(ctx: ToolCtx, request: Request, input: Record<string, unknown>): Promise<Executed> {
  const to = nameOf(request.to);
  if (request.holder.kind === "person") {
    const words = await personsWords(ctx, request.missing?.personAskedAt ?? 0);
    if (!words) return { ok: false, why: "The person was asked and has not answered in this chat yet. Don't answer for them." };
    const threadId = threadOfRun(ctx.run)!;
    const waiting = await waitingForPerson(ctx, ctx.run.companyId, threadId);
    // Two questions waiting: their words could be to either, and choosing for them would put words in their mouth.
    if (waiting.length > 1) return { ok: false, why: `${waiting.length} questions are waiting for them here (${waiting.map((row) => `"${row.missing!.question}"`).join(" and ")}), and a message could be to either. Ask them to answer on each question's own card above. Don't choose for them.` };
    const started = await detailGiven(ctx, request, { kind: "person", memberId: words.memberId }, words.text, { evidence: [{ kind: "person", label: "Said in the chat", ref: { table: "agentThreadMessages", id: words.id }, asOf: words.at }], runId: ctx.run._id });
    // This chat run waits with the rest of the work now (deliver.ts waitsFor).
    await joinShared(ctx, ctx.run._id, request.conversationId);
    if ("why" in started) return { ok: false, why: started.why };
    return { ok: true, summary: `Passed their answer to ${to}.`, result: { next: `${to} goes on with it, and you go on here when it answers. Say so in one short line, then stop.` } };
  }
  const evidence = evidenceOf(await runSteps(ctx, ctx.run)).filter((row) => row.kind === "verified");
  if (!evidence.length) return { ok: false, why: "You haven't looked at a record that says this. Look it up first; if no record has it, ask the person with request_clarification and askPerson true." };
  const started = await detailGiven(ctx, request, agentSpeaker(ctx.run.agent), String(input.answer), { evidence, runId: ctx.run._id });
  if ("why" in started) return { ok: false, why: started.why };
  return { ok: true, summary: `Gave ${to} the missing detail.`, result: { next: `${to} goes on with it. Finish with one short line.` } };
}

const findingsField = {
  type: "array" as const,
  optional: true,
  maxItems: 12,
  description: "The numbers behind the answer, under the names the check or look-up gave them (its findings, such as fridaysFullyCovered). Words go in answer.",
  items: { type: "object" as const, properties: { metric: { type: "string" as const, max: 80 }, value: { type: "string" as const, max: 200 }, outOf: { type: "number" as const, optional: true } } },
};

type View = { member: Doc<"members">; role: ReturnType<typeof roleOf> } | null;

/** Who the run works for now, for what it may be shown. Null: nobody asked, and it sees what managers' shared work shows. */
async function viewer(ctx: ToolCtx): Promise<View> {
  const member = ctx.run.requestedBy ? await ctx.db.get(ctx.run.requestedBy.memberId) : null;
  return member && member.companyId === ctx.run.companyId && member.status === "active" ? { member, role: roleOf(member.role) } : null;
}

/** Shared work this run may read: managers' for everyone, and one person's own only while it works for that person. */
function seesFor(ctx: ToolCtx, view: View) {
  return (conversation: Conversation) => (conversation.audience === "member" ? view !== null && conversation.memberId === view.member._id : conversation.participants.every((agent) => !view || memberMayUse(view.member, view.role, AGENT_AREAS[agent])));
}

export const COLLAB_TOOLS: AgentTool[] = [
  defineTool({
    name: "reply_to_agent",
    agent: "any",
    ...together,
    description: "Answer the question another agent asked you, or give the missing detail an agent needs for your own question. Use the requestId you were given. Say the conclusion first; put figures in findings, what you couldn't confirm in unknowns, and what you suggest in recommendation. What you looked at and did is added from your own work.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        requestId: { type: "string", max: 64 },
        answer: { type: "string", max: 1500, description: "The conclusion, in one to three sentences." },
        findings: findingsField,
        unknowns: { type: "array", optional: true, maxItems: 8, items: { type: "string", max: 300 }, description: "What you could not confirm." },
        recommendation: { type: "string", max: 500, optional: true, description: "What you suggest next. A suggestion, not a decision." },
        sources: { type: "array", optional: true, maxItems: 10, items: { type: "string", max: 100 }, description: 'Records the answer is about, as "customers:<id>".' },
      },
    },
    async execute(ctx, input) {
      const request = await requestOf(ctx, input.requestId);
      if (!request) return { ok: false, why: "There is no such question." };
      const collab = ctx.run.collab;
      if (collab?.role === "answer" && collab.requestId === request._id) {
        if (request.revision !== collab.revision) return { ok: false, why: "The question changed since you started, so this answer isn't used. Stop here." };
        if (request.state === "answered" || request.state === "resolved") return { ok: true, summary: "This was already answered.", result: { received: false } };
        if (request.state !== "working" || request.runId !== ctx.run._id) return { ok: false, why: `You aren't the one answering this now. ${request.closedWhy ?? ""}`.trim() };
        return answer(ctx, request, input);
      }
      // The other direction: the asker's own missing detail, on the same question.
      if (request.state === "needs_information" && request.from === ctx.run.agent && ((collab?.requestId === request._id && collab.role === "clarify") || (await sameOrigin(ctx, ctx.run, request)))) return detail(ctx, request, input);
      return { ok: false, why: "That question isn't waiting for you." };
    },
  }),

  defineTool({
    name: "request_clarification",
    agent: "any",
    ...together,
    description: "Ask for the one fact you need to answer and can't find with your tools. It goes back to whoever asked you, on the same question. With askPerson true, about your own question: ask the person you work for, once, after looking in the records.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        requestId: { type: "string", max: 64 },
        question: { type: "string", max: 500, description: "One short question." },
        field: { type: "string", max: 60, description: 'What is missing, in a word or two, for example "crew size".' },
        reason: { type: "string", max: 400, description: "Why the answer depends on it." },
        askPerson: { type: "boolean", optional: true },
      },
    },
    async execute(ctx, input) {
      const request = await requestOf(ctx, input.requestId);
      if (!request) return { ok: false, why: "There is no such question." };
      const collab = ctx.run.collab;
      const words = { question: String(input.question), field: String(input.field), reason: String(input.reason) };
      if (collab?.role === "answer" && collab.requestId === request._id) {
        if (request.revision !== collab.revision || request.state !== "working" || request.runId !== ctx.run._id) return { ok: false, why: "You aren't the one answering this now." };
        if (request.rounds >= MAX_ROUNDS) return { ok: false, why: `This question has already come back ${MAX_ROUNDS} times. Answer with what you have, and put what is missing in unknowns.` };
        await needDetail(ctx, request, ctx.run, words);
        return { ok: true, summary: `Asked for the ${words.field}.`, result: { next: "Your work is kept, and goes on when the detail comes. Finish with one short line." } };
      }
      if (request.state !== "needs_information" || request.from !== ctx.run.agent) return { ok: false, why: "That question isn't missing anything from you." };
      if (input.askPerson !== true) return { ok: false, why: "This is your own question: look for the detail in the records and answer with reply_to_agent, or set askPerson to true to ask the person." };
      if (request.missing?.personAskedAt !== undefined) return { ok: true, summary: "The person was already asked.", result: { next: "Don't ask again. Finish with one short line." } };
      if (request.askedPerson.includes(fieldKey(request.missing!.field)) && request.rounds > 1) return { ok: false, why: "They already answered this once. Use what they said, or say what is still unclear." };
      await askPerson(ctx, request, words.question);
      return { ok: true, summary: "Asked the person once.", result: { next: "They see the question here. Finish with one short line, and don't repeat it as a new question." } };
    },
  }),

  defineTool({
    name: "share_context",
    agent: "any",
    ...together,
    description: "Tell the other agents something they should know about a record: a change, a promise, a limit. Nobody has to answer and no one is started. Name the records it is about.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        about: { type: "array", minItems: 1, maxItems: 6, items: { type: "string", max: 100 }, description: 'The records, as "customers:<id>" or "jobs:<id>".' },
        note: { type: "string", max: 800, description: "What changed or matters, in a sentence or two. Facts from the records; no customer's message word for word." },
        for: { type: "array", optional: true, maxItems: 6, items: { type: "string", enum: [...AGENTS] } },
      },
    },
    async execute(ctx, input) {
      const { refs, unknown } = await checkedRefs(ctx, ctx.run.companyId, input.about as string[]);
      if (!refs.length) return { ok: false, why: `There is no such record in this company: ${unknown.join(", ")}.` };
      const others = ((input.for as Agent[] | undefined) ?? []).filter((agent) => agent !== ctx.run.agent);
      const conversation = await openAbout(ctx, refs.map(keyOf), others);
      await linkRecords(ctx, conversation, refs);
      const evidence = evidenceOf(await runSteps(ctx, ctx.run));
      await addMessage(ctx, conversation._id, { kind: "update", from: agentSpeaker(ctx.run.agent), ...(others.length === 1 ? { to: agentSpeaker(others[0]) } : {}), text: String(input.note), evidence: evidence.length ? evidence : [{ kind: "suggestion", label: `${nameOf(ctx.run.agent)}'s own note, matched to no record`, asOf: ctx.now }], runId: ctx.run._id });
      await refresh(ctx, conversation._id);
      return { ok: true, summary: "Shared it with the other agents.", result: { ...(unknown.length ? { notFound: unknown } : {}) } };
    },
  }),

  defineTool({
    name: "get_shared_context",
    agent: "any",
    ...together,
    description: 'What the company knows about one record that matters to your work: promises made to the customer, limits, open work and who has it, and what changed lately. Each line says where it comes from and when it was true. Leave "about" out for the company as a whole.',
    risk: "read",
    input: {
      type: "object",
      properties: {
        about: { type: "string", max: 100, optional: true, description: 'The record, as "customers:<id>", "jobs:<id>", "cleaners:<id>" or "objectives:<id>".' },
        sinceHours: { type: "number", min: 1, max: 720, optional: true, description: "How far back changes are read. 168 (a week) when left out." },
      },
    },
    async execute(ctx, input) {
      const { refs } = input.about ? await checkedRefs(ctx, ctx.run.companyId, [String(input.about)]) : { refs: [] };
      if (input.about && !refs.length) return { ok: false, why: "There is no such record in this company." };
      const view = await viewer(ctx);
      if (refs[0] && view && !memberMayUse(view.member, view.role, ["applications", "hiringNeeds"].includes(refs[0].table) ? AGENT_AREAS.recruiter : undefined)) return { ok: false, why: "The person you work for doesn't have access to that." };
      const shared = await sharedContext(ctx, { company: ctx.company, agent: ctx.run.agent, subject: refs[0] ?? null, sees: seesFor(ctx, view), entityKey: ctx.run.subjectKey ?? ctx.run.entityKey, ...(typeof input.sinceHours === "number" ? { since: ctx.now - input.sinceHours * HOUR } : {}) });
      return {
        ok: true,
        summary: `${shared.items.length} ${shared.items.length === 1 ? "thing" : "things"} known`,
        result: { about: shared.subject, known: shared.items.map((item) => ({ topic: item.topic, says: item.text, kind: item.kind, asOf: new Date(item.asOf).toISOString(), ...(item.stale ? { mayBeOutOfDate: true } : {}) })), notKnown: shared.missing, notShown: [...shared.withheld, ...(shared.cut ? [`${shared.cut} more left out for length`] : [])] },
      };
    },
  }),

  defineTool({
    name: "get_agent_activity",
    agent: "any",
    ...together,
    description: "What agents did lately: finished, stopped, waiting for a decision or for someone. For one agent or one record, newest first. Someone else's private chat shows only that there was one.",
    risk: "read",
    input: {
      type: "object",
      properties: {
        agent: { type: "string", enum: [...AGENTS], optional: true },
        about: { type: "string", max: 100, optional: true, description: 'A record, as "jobs:<id>".' },
        sinceHours: { type: "number", min: 1, max: 720, optional: true },
        outcome: { type: "string", enum: ["running", "queued", "awaiting_approval", "waiting", "completed", "failed", "stopped"], optional: true },
      },
    },
    async execute(ctx, input) {
      const view = await viewer(ctx);
      const since = ctx.now - Number(input.sinceHours ?? 72) * HOUR;
      const subject = input.about ? (await checkedRefs(ctx, ctx.run.companyId, [String(input.about)])).refs[0] : undefined;
      if (input.about && !subject) return { ok: false, why: "There is no such record in this company." };
      if (subject) {
        const lane = laneReason(ctx.run.agent, subject.table);
        if (lane) return { ok: false, why: lane };
      }
      const agent = input.agent as Agent | undefined;
      const rows = agent
        ? await ctx.db
            .query("agentRuns")
            .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.run.companyId).eq("agent", agent).gte("createdAt", since))
            .order("desc")
            .take(120)
        : await ctx.db
            .query("agentRuns")
            .withIndex("by_company_created", (q) => q.eq("companyId", ctx.run.companyId).gte("createdAt", since))
            .order("desc")
            .take(200);
      const out = [];
      for (const run of rows) {
        if (run._id === ctx.run._id) continue;
        if (view && !memberMayUse(view.member, view.role, AGENT_AREAS[run.agent])) continue;
        if (subject && run.entityKey !== keyOf(subject) && run.subjectKey !== keyOf(subject)) continue;
        // Without a person behind this run, or for anyone but them, a chat's work is someone's private chat.
        const own = view !== null && run.requestedBy?.memberId === view.member._id;
        const hidden = run.requestedBy !== undefined && !run.objective && !own;
        const item = await runItem(ctx, run, ctx.now, hidden);
        if (input.outcome && item.state !== input.outcome) continue;
        out.push({ agent: item.agent, what: item.title, state: item.state, at: new Date(item.at).toISOString(), result: item.result, blocker: item.blocker, waitingFor: item.next });
        if (out.length >= 15) break;
      }
      return { ok: true, summary: `${out.length} ${out.length === 1 ? "piece" : "pieces"} of work`, result: { work: out } };
    },
  }),

  defineTool({
    name: "get_agent_status",
    agent: "any",
    ...together,
    description: "Which agents can take work now and why not, whether each is busy, and how many questions it already has.",
    risk: "read",
    input: { type: "object", properties: { agent: { type: "string", enum: [...AGENTS], optional: true } } },
    async execute(ctx, input) {
      const view = await viewer(ctx);
      const owner = view ?? (await ownerView(ctx));
      const out = [];
      for (const agent of input.agent ? [input.agent as Agent] : AGENTS) {
        if (view && !memberMayUse(view.member, view.role, AGENT_AREAS[agent])) continue;
        const state = owner ? await availability(ctx, { member: owner.member, role: owner.role, company: ctx.company, companyId: ctx.run.companyId }, agent) : { ok: false as const, why: "The company has no Owner on record." };
        const runs = await ctx.db
          .query("agentRuns")
          .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.run.companyId).eq("agent", agent))
          .order("desc")
          .take(10);
        const waiting = await ctx.db
          .query("agentRequests")
          .withIndex("by_company_to_state", (q) => q.eq("companyId", ctx.run.companyId).eq("to", agent).eq("state", "working"))
          .take(20);
        out.push({ agent, name: nameOf(agent), does: AGENT_PROFILES[agent].responsibility, canTakeWork: state.ok, ...(state.ok ? {} : { why: state.why }), now: runs.some((run) => run.status === "running" || run.status === "queued") ? "working" : runs.some((run) => run.status === "waiting_approval") ? "waiting on an approval" : "ready", questionsWaiting: waiting.length });
      }
      return { ok: true, summary: `${out.filter((row) => row.canTakeWork).length} of ${out.length} can take work`, result: { agents: out } };
    },
  }),

  defineTool({
    name: "subscribe_to_event",
    agent: "any",
    ...together,
    description: `Be started again when something specific changes, instead of checking for it. Changes: ${WATCH_NAMES.map((name) => `${name} (${WATCHES[name].words}; about ${WATCHES[name].subjects.join(" or ")})`).join("; ")}. Once, unless recurring. It ends by itself.`,
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        change: { type: "string", enum: [...WATCH_NAMES] },
        about: { type: "string", max: 100, description: 'What to watch, as "jobs:<id>", "cleaners:<id>" or "area:<postal code>".' },
        purpose: { type: "string", max: 500, description: "Why you need to know, and what to do then." },
        recurring: { type: "boolean", optional: true },
        forDays: { type: "number", min: 1, max: 60, optional: true, description: "14 when left out." },
      },
    },
    async execute(ctx, input) {
      const made = await subscribe(ctx, { companyId: ctx.run.companyId, agent: ctx.run.agent, watch: String(input.change), subject: String(input.about), purpose: String(input.purpose), recurring: input.recurring === true, ...(typeof input.forDays === "number" ? { forDays: input.forDays } : {}), requestedBy: ctx.run.requestedBy, restrictions: await restrictionsNow(ctx, ctx.run), run: ctx.run, now: ctx.now, ...(ctx.run.collab ? { conversationId: ctx.run.collab.conversationId } : {}) });
      if (!made.ok) return made;
      return { ok: true, summary: made.existing ? "Already watching for that." : `Watching until ${new Date(made.expiresAt).toISOString().slice(0, 10)}.`, result: { subscriptionId: made.id, until: new Date(made.expiresAt).toISOString() } };
    },
  }),
  defineTool({
    name: "list_subscriptions",
    agent: "any",
    ...together,
    description: "The changes you are waiting for.",
    risk: "read",
    input: { type: "object", properties: {} },
    async execute(ctx) {
      const rows = (
        await ctx.db
          .query("agentSubscriptions")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.run.companyId).eq("status", "active"))
          .take(60)
      ).filter((row) => row.agent === ctx.run.agent && row.requestedBy?.memberId === ctx.run.requestedBy?.memberId);
      return { ok: true, summary: `${rows.length} waiting`, result: { waitingFor: rows.map((row) => ({ subscriptionId: row._id, what: watchWords(row), about: row.subject, why: row.purpose, until: new Date(row.expiresAt).toISOString() })) } };
    },
  }),
  defineTool({
    name: "cancel_subscription",
    agent: "any",
    ...together,
    description: "Stop waiting for a change you no longer need to know about.",
    risk: "internal_write",
    input: { type: "object", properties: { subscriptionId: { type: "string", max: 64 } } },
    async execute(ctx, input) {
      const id = ctx.db.normalizeId("agentSubscriptions", String(input.subscriptionId));
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.companyId !== ctx.run.companyId || row.agent !== ctx.run.agent || row.requestedBy?.memberId !== ctx.run.requestedBy?.memberId) return { ok: false, why: "You aren't waiting for that." };
      await cancelSubscription(ctx, row, `${nameOf(row.agent)} no longer needs it.`);
      return { ok: true, summary: "Stopped waiting for it." };
    },
  }),
];

async function ownerView(ctx: ToolCtx): Promise<View> {
  const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.run.companyId)).take(200);
  const owner = members.find((row) => row.role === "owner" && row.status === "active");
  return owner ? { member: owner, role: "owner" } : null;
}

/** The shared work an update belongs to: this run's own, the open one about the same record, or a note of its own. */
async function openAbout(ctx: ToolCtx, keys: string[], others: Agent[]): Promise<Conversation> {
  if (ctx.run.collab) return conversationForRun(ctx, ctx.run, "", others);
  if (!ctx.run.requestedBy) {
    for (const key of keys) {
      const links = await ctx.db
        .query("agentConversationLinks")
        .withIndex("by_company_key_last", (q) => q.eq("companyId", ctx.run.companyId).eq("key", key).gt("lastAt", ctx.now - 30 * DAY))
        .order("desc")
        .take(10);
      for (const link of links) {
        const conversation = await ctx.db.get(link.conversationId);
        // Never one person's own, and never one that only happens to be about the same customer and is over.
        if (conversation && conversation.audience === "managers" && ["active", "waiting", "needs_you"].includes(conversation.status)) {
          if (!conversation.participants.includes(ctx.run.agent)) await ctx.db.patch(conversation._id, { participants: [...conversation.participants, ctx.run.agent] });
          return (await ctx.db.get(conversation._id))!;
        }
      }
    }
  }
  const subject = subjectOfRun(ctx.run);
  return conversationForRun(ctx, ctx.run, `${nameOf(ctx.run.agent)}'s note${subject ? " about a record" : ""}`, [ctx.run.agent, ...others]);
}

