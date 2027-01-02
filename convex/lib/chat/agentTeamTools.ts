/**
 * Selestial AI directing the team (docs/agents/chat.md, "Selestial AI"). It can see what each agent is doing
 * and hand one a task: that opens a chat between the person and the agent (or continues one), and the agent
 * works it on the runtime under its own permissions, exactly as if the person had written to it. Selestial AI
 * never acts for an agent and never widens what one may do: the agent's gate, levels and approvals decide.
 */
import type { Id } from "../../_generated/dataModel";
import { availability, mayUse, readableThread, startAgentChat } from "../../agents/chat/start";
import { AGENT_PROFILES } from "../departments";
import { AGENTS, type Agent } from "../statuses";
import { chatLink } from "./links";
import { sharedContext } from "../../agents/collab/context";
import { restrictionsIn } from "../../agents/collab/restrictions";
import type { Restriction } from "../../agents/collab/schema";
import { collaborationOff, collaborationOn } from "../../agents/collab/settings";
import { checkedRefs } from "../../agents/collab/store";
import { askTeam, teamState } from "../../agents/collab/team";
import { maySee } from "../../agents/collab/who";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

/** What the person's own last message forbids. Selestial AI writes the task in its own words, so theirs are read again here. */
async function personsLimits(ctx: ToolCtx): Promise<Restriction[]> {
  if (ctx.agentRun || !(await collaborationOn(ctx, ctx.company._id))) return [];
  const rows = await ctx.db
    .query("chatMessages")
    .withIndex("by_company_conversation_seq", (q) => q.eq("companyId", ctx.company._id).eq("conversationId", ctx.conversationId))
    .order("desc")
    .take(6);
  const last = rows.find((row) => row.role === "user");
  return last ? restrictionsIn(last.text ?? "") : [];
}

const chatHref = (threadId: string) => chatLink({ kind: "agent", id: threadId });
const access = (ctx: ToolCtx) => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.company._id });

async function teamStatus(ctx: ToolCtx) {
  const rows = [];
  for (const agent of AGENTS) {
    if (!mayUse(access(ctx), agent)) continue;
    const state = await availability(ctx, access(ctx), agent);
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.company._id).eq("agent", agent))
      .order("desc")
      .take(10);
    const pending = runs.filter((run) => run.status === "waiting_approval").length;
    const working = runs.some((run) => run.status === "running" || run.status === "queued");
    const last = runs.find((run) => run.status === "done" && run.result);
    rows.push({
      agent,
      name: AGENT_PROFILES[agent].name,
      does: AGENT_PROFILES[agent].responsibility,
      canTakeWork: state.ok,
      ...(state.ok ? {} : { why: state.why }),
      now: working ? "working" : pending ? "waiting on an approval" : "ready",
      runsWaitingOnApproval: pending,
      lastAnswer: last?.result ? last.result.slice(0, 300) : null,
    });
  }
  return rows;
}

export const AGENT_TEAM_TOOLS: ChatTool[] = [
  {
    name: "team_status",
    label: "Checking on the team",
    description:
      "Every agent this person may use: what it is responsible for, whether it can take work now (and why not), whether it is working or waiting on an approval, and its last answer. Read this before handing work to an agent when you are not sure which one fits or whether it is on.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: {} },
    run: async (ctx): Promise<Outcome> => {
      const agents = await teamStatus(ctx);
      const ready = agents.filter((a) => a.canTakeWork).length;
      return { status: "done", summary: `${ready} of ${agents.length} agents can take work now.`, data: { agents } };
    },
  },
  {
    name: "hand_to_agent",
    label: "Handing this to an agent",
    description:
      "Give one agent a task in its own lane. This opens a chat between the person and that agent (or continues the chat named by threadId) and the agent starts working at once, under its own permissions: anything that needs approval waits for the person in that chat. Write the task as a clear instruction with every detail the agent needs (names, dates, amounts, what a good result is); it cannot see this conversation. Hand several agents work by calling this once per agent. The result links to the chat; the agent's answer arrives there, so say the agent is on it rather than guessing what it will find. Use read_agent_chat later to report back.",
    kind: "write",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        agent: { type: "string", enum: [...AGENTS], description: "Which agent: sales, recruiter, dispatch, retention, quality, customer-care, marketing or prospector." },
        task: { type: "string", max: 4000, description: "The instruction for the agent, complete on its own." },
        threadId: { type: "string", max: 64, optional: true, description: "Continue this earlier chat with the same agent instead of opening a new one." },
      },
    },
    run: async (ctx, args): Promise<Outcome> => {
      const agent = args.agent as Agent;
      const task = String(args.task ?? "").trim();
      if (!task) return { status: "refused", why: "Write the task for the agent." };
      const state = await availability(ctx, access(ctx), agent);
      if (!state.ok) return { status: "unavailable", why: state.why };
      let threadId: Id<"agentThreads"> | undefined;
      if (typeof args.threadId === "string" && args.threadId) {
        const id = ctx.db.normalizeId("agentThreads", args.threadId);
        const thread = id ? await readableThread(ctx, access(ctx), id) : null;
        if (!thread || thread.kind !== "chat" || thread.agent !== agent) return { status: "refused", why: "That chat isn't one of this person's chats with this agent." };
        threadId = thread._id;
      }
      // The way back from the agent's chat to this one. Work an agent hands over itself has no conversation to go back to.
      const from = ctx.agentRun ? null : ctx.db.normalizeId("conversations", ctx.conversationId);
      try {
        const started = await startAgentChat(ctx, access(ctx), { agent, text: task, threadId, via: "selestial", restrictions: await personsLimits(ctx), ...(from ? { fromConversationId: from } : {}) });
        const name = AGENT_PROFILES[agent].name;
        return {
          status: "done",
          summary: started.joined ? `Added to what ${name} is already working on.` : `${name} is on it.`,
          data: { agent, name, threadId: started.threadId, runId: started.runId, joinedRunningWork: started.joined },
          link: { href: chatHref(started.threadId), label: `Open chat with ${name}` },
        };
      } catch (error) {
        return { status: "refused", why: error instanceof Error ? error.message : "The agent couldn't take this." };
      }
    },
  },
  {
    name: "read_agent_chat",
    label: "Reading the agent's answer",
    description:
      "Read where a task you handed to an agent stands: whether it is still working, waiting on the person's approval (and what for), or done, with its answer and the actions it took. Pass the threadId from hand_to_agent.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: { threadId: { type: "string", max: 64 } } },
    run: async (ctx, args): Promise<Outcome> => {
      const id = ctx.db.normalizeId("agentThreads", String(args.threadId ?? ""));
      const thread = id ? await readableThread(ctx, access(ctx), id) : null;
      if (!thread) return { status: "refused", why: "There is no such agent chat for this person." };
      const last = await ctx.db
        .query("agentThreadMessages")
        .withIndex("by_thread_created", (q) => q.eq("threadId", thread._id))
        .order("desc")
        .first();
      const run = last?.runId ? await ctx.db.get(last.runId) : null;
      if (!run) return { status: "done", summary: "Nothing has run in that chat yet.", data: { agent: thread.agent, status: "none" } };
      const steps = await ctx.db
        .query("agentRunSteps")
        .withIndex("by_run_index", (q) => q.eq("runId", run._id))
        .take(120);
      const actions = steps.filter((s) => s.kind === "tool" && s.decision && s.decision !== "read").map((s) => ({ tool: s.tool, decision: s.decision, why: s.why ?? null }));
      const waitingFor = [];
      for (const s of steps) {
        if (!s.approvalId) continue;
        const approval = await ctx.db.get(s.approvalId);
        if (approval?.status === "pending") waitingFor.push(approval.summary);
      }
      const name = AGENT_PROFILES[thread.agent].name;
      const words = run.status === "done" ? `${name} finished.` : run.status === "waiting_approval" ? `${name} is waiting on an approval.` : run.status === "waiting_reply" ? `${name} is waiting for another agent's answer and goes on by itself.` : run.status === "queued" || run.status === "running" ? `${name} is still working.` : `${name} stopped.`;
      return {
        status: "done",
        summary: words,
        data: { agent: thread.agent, status: run.status, answer: run.result?.slice(0, 8000) ?? null, stoppedBecause: run.error ?? null, actions, waitingForApproval: waitingFor },
        link: { href: chatHref(thread._id), label: `Open chat with ${name}` },
      };
    },
  },
  {
    name: "ask_team",
    label: "Asking several agents",
    together: true,
    description:
      "Ask two or more agents one question that needs each of their records, for example whether the company can grow without falling short of cleaners. Give each agent its own part. They only look things up and answer: nothing is started, sent, published, spent or changed. The answers are put together in a card under your reply, with what is missing and where they disagree, so say who you asked and don't guess what they will find. For work one agent should do, use hand_to_agent. Read it later with read_team_answer.",
    kind: "write",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        question: { type: "string", max: 600, description: "The whole question, in the person's terms." },
        parts: { type: "array", minItems: 2, maxItems: 6, description: "One for each agent.", items: { type: "object", properties: { agent: { type: "string", enum: [...AGENTS] }, question: { type: "string", max: 800, description: "What this agent should find out, complete on its own." }, required: { type: "boolean", optional: true, description: "False when the answer is still useful without it." } } } },
        objectiveId: { type: "string", max: 64, optional: true, description: "The objective it is about, from list_objectives. Its steps are not started or repeated." },
        about: { type: "array", optional: true, maxItems: 6, items: { type: "string", max: 100 }, description: 'Records it is about, as "customers:<id>".' },
        dueInHours: { type: "number", min: 0.1, max: 168, optional: true, description: "When the answers are put together, whoever has answered. 4 when left out." },
      },
    },
    run: async (ctx, args): Promise<Outcome> => {
      const asked = await askTeam(ctx, {
        company: ctx.company,
        member: ctx.member,
        role: ctx.role,
        ...(ctx.agentRun ? {} : { chatId: ctx.db.normalizeId("conversations", ctx.conversationId) ?? undefined }),
        question: String(args.question),
        parts: (args.parts as { agent: Agent; question: string; required?: boolean }[]).map((part) => ({ agent: part.agent, question: part.question, required: part.required !== false })),
        objectiveId: args.objectiveId as string | undefined,
        about: args.about as string[] | undefined,
        dueInHours: args.dueInHours as number | undefined,
        restrictions: await personsLimits(ctx),
        key: `team:${ctx.idempotencyKey}`,
      });
      if (!asked.ok) return { status: "unavailable", why: asked.why };
      const on = asked.asked.filter((row) => row.ok).map((row) => AGENT_PROFILES[row.agent].name);
      const not = asked.asked.filter((row) => !row.ok).map((row) => ({ agent: AGENT_PROFILES[row.agent].name, why: row.why }));
      return { status: "done", summary: `Asked ${on.join(", ")}.${not.length ? ` ${not.map((row) => row.agent).join(", ")} couldn't be asked.` : ""}`, data: { conversationId: asked.conversation._id, asked: on, notAsked: not } };
    },
  },
  {
    name: "read_team_answer",
    label: "Reading what the agents answered",
    together: true,
    description: "Read where a question you asked several agents stands: each one's answer and whether it was checked against records, what is still missing, and the answer put together. Pass the conversationId from ask_team.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: { conversationId: { type: "string", max: 64 } } },
    run: async (ctx, args): Promise<Outcome> => {
      const id = ctx.db.normalizeId("agentConversations", String(args.conversationId ?? ""));
      const conversation = id ? await ctx.db.get(id) : null;
      if (!conversation || !maySee({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.company._id }, conversation)) return { status: "refused", why: "There is no such question for this person." };
      const state = await teamState(ctx, conversation);
      return { status: "done", summary: state.finished ? "The answers are in." : "Still waiting for answers.", data: state };
    },
  },
  {
    name: "read_shared_context",
    label: "Reading what the agents know",
    together: true,
    description: 'What the agents know and did about one record: promises made to a customer, limits, open work and who has it, and what changed since a time ("What changed since yesterday?"). Each line says what it rests on and when it was true.',
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: { about: { type: "string", max: 100, description: 'The record, as "customers:<id>", "jobs:<id>", "cleaners:<id>" or "objectives:<id>".' }, sinceHours: { type: "number", min: 1, max: 720, optional: true, description: "168 (a week) when left out." } } },
    run: async (ctx, args): Promise<Outcome> => {
      const off = await collaborationOff(ctx, ctx.company._id);
      if (off) return { status: "unavailable", why: off };
      const { refs } = await checkedRefs(ctx, ctx.company._id, [String(args.about)]);
      if (!refs[0]) return { status: "refused", why: "There is no such record in this company." };
      if (["applications", "hiringNeeds"].includes(refs[0].table) && !mayUse(access(ctx), "recruiter")) return { status: "refused", why: "This person's access doesn't include hiring." };
      const reader = { member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.company._id };
      const shared = await sharedContext(ctx, { company: ctx.company, agent: null, subject: refs[0], sees: (conversation) => maySee(reader, conversation), ...(typeof args.sinceHours === "number" ? { since: Date.now() - args.sinceHours * 3_600_000 } : {}) });
      return { status: "done", summary: `${shared.items.length} ${shared.items.length === 1 ? "thing" : "things"} known.`, data: { about: shared.subject, known: shared.items.map((item) => ({ topic: item.topic, says: item.text, kind: item.kind, asOf: new Date(item.asOf).toISOString(), mayBeOutOfDate: item.stale })), notKnown: shared.missing, notShown: shared.cut ? [`${shared.cut} more left out for length`] : [] } };
    },
  },
];

/** For tests and the prompt: the tool names that direct the team. */
export const TEAM_TOOL_NAMES = AGENT_TEAM_TOOLS.map((tool) => tool.name);
