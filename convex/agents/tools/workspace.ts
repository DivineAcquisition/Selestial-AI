/**
 * Tools that free an agent from its fixed workflow (the Owner's direction, December 10, 2026): any agent can look
 * anything up, prepare drafts, ask another agent for work, and come back to a task later. Its own lane's tools
 * still do the work that reaches people or moves money, through the gate at the Owner's level.
 *
 *  - look_up: any of Company Chat's read tools (lib/chat/tools.ts), the same functions a person's chat uses: the
 *    schedule, customers, cleaners, jobs, invoices, quality cases, sales pipeline, services and prices, documents.
 *  - prepare_draft: Company Chat's drafting tools. A draft sends nothing.
 *  - ask_agent: starts a run of another agent with a task. A run that was itself asked can't ask again, so a chain
 *    of requests never fans out.
 *  - follow_up_later: starts a run of this agent later with a note of what to do, for work that takes days.
 *
 * A chat tool runs here as the person the work is for would run it in chat: whoever wrote in the agent chat this run
 * answers, or a run it was asked or scheduled from. A manager reads and drafts only what their own role and areas allow,
 * so an agent's chat never opens a record to someone Company Chat would refuse. A run nobody asked for in a chat (an
 * event, a schedule) works at the Owner's level, as agents do; the gate decides every action that changes anything
 * outside drafts. Chat tools that belong to one chat conversation, and those that need the chat engine's model work,
 * are not offered.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { ALL_TOOLS, areaBlock, checkInput, roleAllows, specialistBlock, type ChatTool, type ToolCtx as ChatToolCtx } from "../../lib/chat/tools";
import type { Field } from "../../lib/chat/fields";
import { AGENT_PROFILES } from "../../lib/departments";
import { roleOf, type Role } from "../../lib/roles";
import { AGENTS, type Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";
import { defineTool, type AgentTool, type Executed, type ToolCtx } from "../runtime/tool";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Chat tools tied to one chat conversation, or that hand work to the chat engine: not offered to agents. */
const CHAT_ONLY = new Set(["read_applicant_brief", "read_agent_chat", "review_visit_photos", "review_video", "search_company_documents"]);
/** Drafting tools that create nothing outside a draft and need no conversation. */
const DRAFTS = new Set(["save_role_draft", "edit_application", "save_message_wording", "set_reminder_timing", "draft_client_message", "draft_customer_message", "draft_coaching_follow_up", "draft_google_review_reply", "prepare_payment_reminders"]);

export const LOOKUPS: readonly ChatTool[] = ALL_TOOLS.filter((tool) => tool.kind === "read" && !tool.confirm && !CHAT_ONLY.has(tool.name));
export const DRAFTERS: readonly ChatTool[] = ALL_TOOLS.filter((tool) => tool.kind === "draft" && DRAFTS.has(tool.name));

/** "find_records(kind, query)" with optional arguments marked "?". */
function signature(tool: ChatTool): string {
  const args = Object.entries(tool.input.properties).map(([key, field]: [string, Field]) => `${key}${field.optional ? "?" : ""}`);
  return `${tool.name}(${args.join(", ")})`;
}

function catalog(tools: readonly ChatTool[]): string {
  return tools.map((tool) => `- ${signature(tool)}: ${tool.description.split(/(?<=\.)\s/)[0].slice(0, 160)}`).join("\n");
}

/** The company's Owner, as whom a chat tool runs here. */
export async function ownerOf(ctx: ToolCtx): Promise<Doc<"members"> | null> {
  const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.run.companyId)).take(200);
  return members.find((member) => member.role === "owner" && member.status === "active") ?? members.find((member) => member.role === "owner") ?? null;
}

/** How far back through asked and scheduled runs the person behind a run is looked for. */
const MAX_CHAIN = 8;

/**
 * The person this run works for: the one who wrote in the agent chat that started it, directly or through runs it
 * asked or scheduled (ask_agent, follow_up_later). Null when no person's chat is behind it (an event or a schedule);
 * "gone" when that person is no longer an active member of the company.
 */
export async function actingMember(ctx: ToolCtx): Promise<Doc<"members"> | null | "gone"> {
  let run: Doc<"agentRuns"> | null = ctx.run;
  for (let depth = 0; run && depth < MAX_CHAIN; depth++) {
    const ref: { table: string; id: string } | undefined = run.trigger.ref;
    if (!ref) return null;
    if (ref.table === "agentThreads") {
      const threadId = ctx.db.normalizeId("agentThreads", ref.id);
      const thread = threadId ? await ctx.db.get(threadId) : null;
      if (!thread || thread.companyId !== ctx.run.companyId || thread.kind !== "chat" || !thread.memberId) return null;
      const member = await ctx.db.get(thread.memberId);
      return member && member.companyId === ctx.run.companyId && member.status === "active" ? member : "gone";
    }
    if (ref.table !== "agentRuns") return null;
    const parentId: Id<"agentRuns"> | null = ctx.db.normalizeId("agentRuns", ref.id);
    const parent: Doc<"agentRuns"> | null = parentId ? await ctx.db.get(parentId) : null;
    run = parent && parent.companyId === ctx.run.companyId ? parent : null;
  }
  // A chain longer than any the tools make: treated as nobody's, so it is never read above a person's level by accident.
  return run ? "gone" : null;
}

function parseArgs(text: unknown): Record<string, unknown> | string {
  if (text === undefined || text === null || (typeof text === "string" && !text.trim())) return {};
  if (typeof text !== "string") return "arguments must be JSON text.";
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : "arguments must be a JSON object.";
  } catch {
    return "arguments is not valid JSON.";
  }
}

async function runChatTool(ctx: ToolCtx, tools: readonly ChatTool[], input: Record<string, unknown>): Promise<Executed> {
  const tool = tools.find((candidate) => candidate.name === input.tool);
  if (!tool) return { ok: false, why: `There is no tool "${String(input.tool)}" here.` };
  const args = parseArgs(input.arguments);
  if (typeof args === "string") return { ok: false, why: args };
  let checked: Record<string, unknown>;
  try {
    checked = checkInput(tool, args);
  } catch (error) {
    return { ok: false, why: `${signature(tool)}: ${error instanceof Error ? error.message : "the arguments don't fit."}` };
  }
  const blocked = specialistBlock(ctx.company, tool);
  if (blocked) return { ok: false, why: blocked };
  // As the person the work is for, when a person's chat is behind it; otherwise at the Owner's level.
  const person = await actingMember(ctx);
  if (person === "gone") return { ok: false, why: "The person this work is for no longer has access to the company, so nothing is looked up for them." };
  const member = person ?? (await ownerOf(ctx));
  if (!member) return { ok: false, why: "The company has no Owner on record, so this can't be looked up." };
  const role: Role = person ? roleOf(person.role) : "owner";
  if (!roleAllows(role, tool.minimumRole)) return { ok: false, why: `${signature(tool)} isn't open to the person you're working for (their role is ${role}). Tell them to ask the Owner.` };
  const area = areaBlock(member, role, tool);
  if (area) return { ok: false, why: area };
  const chatCtx: ChatToolCtx = {
    ...ctx,
    company: ctx.company,
    member,
    role,
    // Never read by the tools offered here (CHAT_ONLY keeps out the ones that do).
    conversationId: "" as unknown as Id<"conversations">,
    runId: ctx.run._id as unknown as Id<"chatRuns">,
    idempotencyKey: ctx.idempotencyKey,
  };
  const outcome = await tool.run(chatCtx, checked);
  switch (outcome.status) {
    case "done":
    case "proposed":
      return { ok: true, summary: outcome.summary.slice(0, 300), result: { ...outcome.data, ...(outcome.link ? { link: outcome.link.href } : {}), ...(outcome.record ? { record: outcome.record } : {}) } };
    case "refused":
    case "unavailable":
      return { ok: false, why: outcome.why };
    case "needs_approval":
      return { ok: false, why: "That needs a person's approval in Company Chat. Use your own tool for it, or notify_owner." };
    case "deferred":
      return { ok: false, why: "That one only runs in Company Chat." };
  }
}

const OTHER_AGENTS = AGENTS.filter((agent) => agent !== "prospector");

export const WORKSPACE_TOOLS: AgentTool[] = [
  defineTool({
    name: "look_up",
    agent: "any",
    description: `Look anything up in the company's records, beyond your own tools: pick one of these and pass its arguments as a JSON object (names with "?" are optional).\n${catalog(LOOKUPS)}`,
    risk: "read",
    input: {
      type: "object",
      properties: {
        tool: { type: "string", enum: LOOKUPS.map((tool) => tool.name) },
        arguments: { type: "string", max: 4000, optional: true, description: 'The arguments as a JSON object, for example {"kind":"customers","query":"smith"}.' },
      },
    },
    execute: (ctx, input) => runChatTool(ctx, LOOKUPS, input),
  }),
  defineTool({
    name: "prepare_draft",
    agent: "any",
    description: `Prepare a draft a person or your own send tools can use. A draft sends nothing. Pick one and pass its arguments as a JSON object.\n${catalog(DRAFTERS)}`,
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        tool: { type: "string", enum: DRAFTERS.map((tool) => tool.name) },
        arguments: { type: "string", max: 4000, optional: true, description: "The arguments as a JSON object." },
      },
    },
    execute: (ctx, input) => runChatTool(ctx, DRAFTERS, input),
  }),
  defineTool({
    name: "ask_agent",
    agent: "any",
    description:
      "Ask another agent to do a piece of work that is theirs (Sales books and quotes, Dispatch staffs visits, Customer Care answers clients, Retention keeps customers, Quality reviews visits, Marketing drafts content, Recruiter hires). Say exactly what to do and give the facts and record ids they need. They work under their own permissions.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        agent: { type: "string", enum: OTHER_AGENTS },
        task: { type: "string", max: 1500, description: "What to do, with the facts and record ids." },
      },
    },
    async execute(ctx, input) {
      const to = input.agent as Agent;
      if (to === ctx.run.agent) return { ok: false, why: "That is you. Do the work, or use follow_up_later." };
      if (ctx.run.trigger.name === "agent.ask") return { ok: false, why: "This work was asked of you by another agent, so you can't pass it on. Do what you can, or notify_owner." };
      const from = AGENT_PROFILES[ctx.run.agent].name;
      const started = await enqueueAgentRun(ctx, {
        companyId: ctx.run.companyId,
        agent: to,
        trigger: { kind: "manual", name: "agent.ask", ref: { table: "agentRuns", id: ctx.run._id } },
        entityKey: `ask:${ctx.idempotencyKey}`.slice(0, 200),
        dedupKey: `ask:${ctx.idempotencyKey}`,
        goal: `${from} asked you: ${String(input.task)}`,
      });
      if (!started) return { ok: false, why: `${AGENT_PROFILES[to].name} isn't switched on to work as an agent. Use notify_owner instead.` };
      return { ok: true, summary: `Asked ${AGENT_PROFILES[to].name}: ${String(input.task).slice(0, 160)}`, result: { runId: started.runId, outcome: started.outcome } };
    },
  }),
  defineTool({
    name: "follow_up_later",
    agent: "any",
    description: "Come back to this work later (from 1 hour to 30 days): you start again then with this note. Use it for anything that waits on time or on someone's answer instead of stopping for good.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        hours: { type: "number", min: 1, max: 720, description: "How many hours from now." },
        note: { type: "string", max: 1500, description: "What to check and do then, with the record ids." },
      },
    },
    async execute(ctx, input) {
      const hours = Number(input.hours);
      const started = await enqueueAgentRun(ctx, {
        companyId: ctx.run.companyId,
        agent: ctx.run.agent,
        trigger: { kind: "schedule", name: "agent.follow_up", ref: { table: "agentRuns", id: ctx.run._id } },
        // Its own entity, so it starts fresh then instead of joining this run while it is still going.
        entityKey: `later:${ctx.idempotencyKey}`.slice(0, 200),
        dedupKey: `later:${ctx.idempotencyKey}`,
        goal: `Your follow-up from earlier (${ctx.run.entityKey}): ${String(input.note)}`,
        delayMs: Math.round(Math.min(hours * HOUR, 30 * DAY)),
      });
      if (!started) return { ok: false, why: "The agent runtime is off for you, so nothing was scheduled." };
      const at = new Date(ctx.now + hours * HOUR).toISOString();
      return { ok: true, summary: `Will follow up in ${hours} hour${hours === 1 ? "" : "s"}`, result: { runId: started.runId, at } };
    },
  }),
];
