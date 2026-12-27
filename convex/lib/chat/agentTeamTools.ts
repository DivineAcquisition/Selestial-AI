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
import type { ChatTool, Outcome, ToolCtx } from "./tools";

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
        const started = await startAgentChat(ctx, access(ctx), { agent, text: task, threadId, via: "selestial", ...(from ? { fromConversationId: from } : {}) });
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
      const words = run.status === "done" ? `${name} finished.` : run.status === "waiting_approval" ? `${name} is waiting on an approval.` : run.status === "queued" || run.status === "running" ? `${name} is still working.` : `${name} stopped.`;
      return {
        status: "done",
        summary: words,
        data: { agent: thread.agent, status: run.status, answer: run.result ?? null, stoppedBecause: run.error ?? null, actions, waitingForApproval: waitingFor },
        link: { href: chatHref(thread._id), label: `Open chat with ${name}` },
      };
    },
  },
];

/** For tests and the prompt: the tool names that direct the team. */
export const TEAM_TOOL_NAMES = AGENT_TEAM_TOOLS.map((tool) => tool.name);
