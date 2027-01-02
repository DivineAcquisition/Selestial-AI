/**
 * Tools that free an agent from its fixed workflow (the Owner's direction, December 10, 2026), and let it do in the
 * app whatever a person asks of it (December 11, 2026, with use_app_action in tools/appActions.ts):
 *
 *  - look_up: any of Company Chat's read tools (lib/chat/tools.ts), the same functions a person's chat uses.
 *  - prepare_draft: any of Company Chat's drafting tools. A draft sends nothing.
 *  - view_visit_photos, search_saved_drafts: a visit's photos for the agent to look at, and the person's saved drafts.
 *  - ask_agent: starts a run of another agent with a task, up to three hand-offs deep.
 *  - follow_up_later: starts a run of this agent later with a note of what to do, for work that takes days.
 *
 * Who acts. A run a person asked for (agentRuns.requestedBy, carried into the asks and follow-ups that come from it)
 * acts as that person, read again with their current role and areas at every call: an agent's chat never does or reads
 * what Company Chat would refuse them. A run nobody asked for (an event, a schedule) reads and drafts at the Owner's
 * level. Pausing, the kill switches and the daily limit apply as to every runtime tool.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { ALL_TOOLS, areaBlock, checkInput, roleAllows, specialistBlock, type ChatTool, type Outcome, type ToolCtx as ChatToolCtx } from "../../lib/chat/tools";
import type { Field } from "../../lib/chat/fields";
import { featureOn } from "../../lib/ai/media";
import { jobChecklist, jobEvidence } from "../../lib/dispatch/live";
import { AGENT_PROFILES } from "../../lib/departments";
import { roleOf, type Role } from "../../lib/roles";
import { AGENTS, type Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";
import { askForAnswer } from "../collab/ask";
import { restrictionsNow } from "../collab/guard";
import { joinRestrictions } from "../collab/restrictions";
import { RESTRICTIONS, type Restriction, type RunCollab } from "../collab/schema";
import { collaborationOn } from "../collab/settings";
import { budgetReason, keyOf, nameOf as agentNamed, spend, subjectOfRun } from "../collab/store";
import { startRoutine } from "../runtime/routines";
import { defineTool, MAX_TOOL_IMAGES, type AgentTool, type Executed, type ToolCtx } from "../runtime/tool";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/**
 * Company Chat tools an agent is not given, each for a reason:
 *  - read_agent_chat: reads another person's agent chat, from Company Chat;
 *  - the applicant brief tools: they belong to one Company Chat conversation's applicant files;
 *  - review_visit_photos, review_video, search_company_documents: Company Chat's engine does their model work. An agent
 *    looks at a visit's photos itself (view_visit_photos) and searches saved drafts (search_saved_drafts);
 *  - prepare_configuration_plan: an agent prepares its own plan of its own setup (agents/tools/configuration.ts);
 *  - hand_to_agent: Company Chat's way to reach an agent. Agents use ask_agent;
 *  - read_team_answer, read_shared_context: Selestial AI's side of agents' shared work. Agents have their own (agents/collab).
 */
export const NOT_FOR_AGENTS: ReadonlySet<string> = new Set(["read_agent_chat", "read_applicant_brief", "prepare_applicant_brief", "correct_applicant_brief", "review_visit_photos", "review_video", "search_company_documents", "prepare_configuration_plan", "hand_to_agent", "read_team_answer", "read_shared_context"]);

const offered = (tool: ChatTool) => !NOT_FOR_AGENTS.has(tool.name);
export const LOOKUPS: readonly ChatTool[] = ALL_TOOLS.filter((tool) => offered(tool) && tool.kind === "read" && !tool.confirm);
export const DRAFTERS: readonly ChatTool[] = ALL_TOOLS.filter((tool) => offered(tool) && tool.kind === "draft" && !tool.confirm);
/** "find_records(kind, query)" with optional arguments marked "?". */
function signature(tool: ChatTool): string {
  const args = Object.entries(tool.input.properties).map(([key, field]: [string, Field]) => `${key}${field.optional ? "?" : ""}`);
  return `${tool.name}(${args.join(", ")})`;
}

function catalog(tools: readonly ChatTool[]): string {
  return tools.map((tool) => `- ${signature(tool)}: ${tool.description.split(/(?<=\.)\s/)[0].slice(0, 160)}`).join("\n");
}

/** The company's Owner, as whom a chat tool runs when nobody asked for the work. */
export async function ownerOf(ctx: ToolCtx): Promise<Doc<"members"> | null> {
  const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.run.companyId)).take(200);
  return members.find((member) => member.role === "owner" && member.status === "active") ?? members.find((member) => member.role === "owner") ?? null;
}

/** How far back through asked and scheduled runs the person or the hand-offs behind a run are looked for. */
const MAX_CHAIN = 8;
/** How many times one piece of work may be passed from agent to agent. */
export const MAX_ASK_DEPTH = 3;

async function activeMember(ctx: ToolCtx, memberId: Id<"members">): Promise<Doc<"members"> | "gone"> {
  const member = await ctx.db.get(memberId);
  return member && member.companyId === ctx.run.companyId && member.status === "active" ? member : "gone";
}

async function parentOf(ctx: ToolCtx, run: Doc<"agentRuns">): Promise<Doc<"agentRuns"> | null> {
  const ref = run.trigger.ref;
  if (ref?.table !== "agentRuns") return null;
  const parentId: Id<"agentRuns"> | null = ctx.db.normalizeId("agentRuns", ref.id);
  const parent: Doc<"agentRuns"> | null = parentId ? await ctx.db.get(parentId) : null;
  return parent && parent.companyId === ctx.run.companyId ? parent : null;
}

/**
 * The person this run works for: the one whose request started it (agentRuns.requestedBy), directly or through the runs
 * it was asked or scheduled from. Null when no person is behind it (an event or a schedule); "gone" when that person is
 * no longer an active member of the company.
 */
export async function actingMember(ctx: ToolCtx): Promise<Doc<"members"> | null | "gone"> {
  let run: Doc<"agentRuns"> | null = ctx.run;
  for (let depth = 0; run && depth < MAX_CHAIN; depth++) {
    if (run.requestedBy) return activeMember(ctx, run.requestedBy.memberId);
    const ref: { table: string; id: string } | undefined = run.trigger.ref;
    if (!ref) return null;
    // Runs from before requestedBy was recorded: the chat thread names its person.
    if (ref.table === "agentThreads") {
      const threadId = ctx.db.normalizeId("agentThreads", ref.id);
      const thread = threadId ? await ctx.db.get(threadId) : null;
      if (!thread || thread.companyId !== ctx.run.companyId || thread.kind !== "chat" || !thread.memberId) return null;
      return activeMember(ctx, thread.memberId);
    }
    run = await parentOf(ctx, run);
  }
  // A chain longer than any the tools make: treated as nobody's, so it is never done above a person's level by accident.
  return run ? "gone" : null;
}

/** How many hand-offs (ask_agent) led to this run. */
async function askDepth(ctx: ToolCtx): Promise<number> {
  let depth = 0;
  let run: Doc<"agentRuns"> | null = ctx.run;
  for (let hops = 0; run && hops < MAX_CHAIN; hops++) {
    if (run.trigger.name === "agent.ask") depth++;
    run = await parentOf(ctx, run);
  }
  // Work that went on after a wait, or through a handoff, keeps how deep it already was (agents/collab).
  return Math.max(depth, ctx.run.collab?.depth ?? 0);
}

export type Acting = { ok: true; member: Doc<"members">; role: Role; person: boolean } | { ok: false; why: string };

/** Who a chat tool runs as now: the person who approved this step, the person the work is for, or the Owner. */
export async function actingNow(ctx: ToolCtx): Promise<Acting> {
  if (ctx.approvedBy) {
    const approver = await activeMember(ctx, ctx.approvedBy);
    if (approver === "gone") return { ok: false, why: "The person who approved this no longer has access to the company." };
    return { ok: true, member: approver, role: roleOf(approver.role), person: true };
  }
  const person = await actingMember(ctx);
  if (person === "gone") return { ok: false, why: "The person this work is for no longer has access to the company, so nothing is done for them." };
  if (person) return { ok: true, member: person, role: roleOf(person.role), person: true };
  const owner = await ownerOf(ctx);
  if (!owner) return { ok: false, why: "The company has no Owner on record." };
  return { ok: true, member: owner, role: "owner", person: false };
}

/**
 * Company Chat's tool context for an agent's run. There is no chat conversation or chat run: the tools record the
 * agent's run as the origin (lib/chat/origin.ts), and a look-up of the conversation finds none.
 */
export function chatCtxFor(ctx: ToolCtx, member: Doc<"members">, role: Role): ChatToolCtx {
  const db = new Proxy(ctx.db, {
    get(target, prop) {
      if (prop === "get") return (...args: unknown[]) => (args.some((arg) => arg === undefined || arg === null || arg === "") ? Promise.resolve(null) : (target.get as (...a: unknown[]) => unknown)(...args));
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return Object.assign(Object.create(null), ctx, {
    db,
    scheduler: ctx.scheduler,
    storage: ctx.storage,
    auth: ctx.auth,
    company: ctx.company,
    member,
    role,
    conversationId: undefined as unknown as Id<"conversations">,
    runId: undefined as unknown as Id<"chatRuns">,
    idempotencyKey: ctx.idempotencyKey,
    agentRun: { id: ctx.run._id, agent: ctx.run.agent },
  }) as ChatToolCtx;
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

type Prepared = { ok: true; tool: ChatTool; args: Record<string, unknown>; chatCtx: ChatToolCtx; acting: Extract<Acting, { ok: true }> } | { ok: false; why: string };

/** The chat tool asked for, its checked arguments, and the context it runs in, after every check Company Chat makes. */
async function prepare(ctx: ToolCtx, tools: readonly ChatTool[], input: Record<string, unknown>): Promise<Prepared> {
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
  const acting = await actingNow(ctx);
  if (!acting.ok) return acting;
  if (!roleAllows(acting.role, tool.minimumRole)) return { ok: false, why: `${signature(tool)} isn't open to the person you're working for (their role is ${acting.role}). Tell them to ask the Owner.` };
  const area = areaBlock(acting.member, acting.role, tool);
  if (area) return { ok: false, why: area };
  return { ok: true, tool, args: checked, chatCtx: chatCtxFor(ctx, acting.member, acting.role), acting };
}

/** A chat tool's step, as Company Chat runs it: a refusal it throws is an answer, not a failure of the run. */
async function attempt(step: (ctx: ChatToolCtx, args: Record<string, unknown>) => Promise<Outcome>, chatCtx: ChatToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  try {
    return await step(chatCtx, args);
  } catch (error) {
    const message = (error as { data?: { message?: unknown } }).data?.message;
    if (typeof message === "string") return { status: "refused", why: message };
    if (error instanceof Error && error.message) return { status: "refused", why: error.message.slice(0, 300) };
    return { status: "refused", why: "This step failed inside Selestial; nothing more was done for it." };
  }
}

function executed(outcome: Outcome): Executed {
  switch (outcome.status) {
    case "done":
    case "proposed":
      return { ok: true, summary: outcome.summary.slice(0, 300), result: { ...outcome.data, ...(outcome.link ? { link: outcome.link.href } : {}), ...(outcome.record ? { record: outcome.record } : {}) } };
    case "refused":
    case "unavailable":
      return { ok: false, why: outcome.why };
    case "needs_approval":
      return { ok: false, why: "That needs a person to approve its exact preview first. Use use_app_action for it." };
    case "deferred":
      return { ok: false, why: "That one only runs in Company Chat." };
  }
}

async function runChatTool(ctx: ToolCtx, tools: readonly ChatTool[], input: Record<string, unknown>): Promise<Executed> {
  const prepared = await prepare(ctx, tools, input);
  if (!prepared.ok) return prepared;
  const outcome = await attempt(prepared.tool.run, prepared.chatCtx, prepared.args);
  const result = executed(outcome);
  if (ctx.run.agent === "dispatch" && prepared.tool.name === "list_jobs" && result.ok && outcome.status === "done") {
    const visits = outcome.data?.visits;
    if (Array.isArray(visits) && visits.length) {
      const rows = visits.filter(row=>row.uncovered);
      result.display = [{kind:"records",title:rows.length ? "Visits needing coverage" : "Scheduled visits", items:(rows.length ? rows : visits).slice(0,20).map(row=>({
        title:row.customer+" · "+row.service, subtitle:row.when+" · "+row.accepted+" of "+row.required+" accepted · "+row.offersOut+" offers out",
        href:"/app/agents/dispatch/dispatch-board?open="+row.jobId,
      }))}];
    }
  }
  return result;
}

/** Room for a whole document (a training guide, a proposal) in one call. Four thousand characters was about 600 words. */
export const DRAFT_ROOM = 60_000;

const toolInput = (tools: readonly ChatTool[], example: string, room = 4000) => ({
  type: "object" as const,
  properties: {
    tool: { type: "string" as const, enum: tools.map((tool) => tool.name) },
    arguments: { type: "string" as const, max: room, optional: true, description: `The arguments as a JSON object, for example ${example}.` },
  },
});

/** The parts of ask_agent for an answer that comes back. Left out while agents working together is off (ONE_WAY_ASK). */
const ANSWER_FIELDS: Record<string, Field> = {
  needAnswer: { type: "boolean", optional: true, description: "True when you can't finish without their answer. Your work waits, and goes on here when it comes." },
  mode: { type: "string", enum: ["consult", "delegate"], optional: true, description: "consult: they look things up and answer (the default). delegate: they carry out work, with actions and doneWhen." },
  expected: { type: "string", max: 500, optional: true, description: "What the answer must contain." },
  constraints: { type: "array", optional: true, maxItems: 6, items: { type: "string", max: 300 }, description: "Anything the answer must respect, in words." },
  restrictions: { type: "array", optional: true, maxItems: 2, items: { type: "string", enum: [...RESTRICTIONS] }, description: "What the person said not to do yet. It is enforced for everyone who works on this." },
  about: { type: "array", optional: true, maxItems: 8, items: { type: "string", max: 100 }, description: 'The records it is about, as "customers:<id>".' },
  dueInHours: { type: "number", min: 0.1, max: 336, optional: true, description: "When you need it by, in hours. 4 when left out." },
  required: { type: "boolean", optional: true, description: "False when you can go on without it if the others have answered." },
  actions: { type: "array", optional: true, maxItems: 8, items: { type: "string", max: 80 }, description: "delegate only: the permission-list actions the work may use." },
  doneWhen: { type: "string", max: 500, optional: true, description: "delegate only: what counts as done." },
  changes: { type: "string", max: 64, optional: true, description: "The requestId of a question of yours to change, when the person changed what they want. It replaces the question; don't ask a second one." },
};

/** ask_agent as it was before answers came back: what a company without agents working together is offered. */
export function ONE_WAY_ASK(tool: AgentTool): AgentTool {
  return { ...tool, input: { ...tool.input, properties: Object.fromEntries(Object.entries(tool.input.properties).filter(([key]) => !(key in ANSWER_FIELDS))) } };
}

const VIEW_TOOLS = new Set(ALL_TOOLS.filter((tool) => tool.views).map((tool) => tool.name));
/**
 * A tool whose catalog lists Company Chat's tools, without the ones only Prospector's five views offer: what a company is shown
 * while those are off for it, word for word what it was before they existed (docs/prospector/08-five-views.md).
 */
export function WITHOUT_VIEWS(tool: AgentTool): AgentTool {
  const names = tool.input.properties.tool;
  if (names?.type !== "string" || !names.enum?.some((name) => VIEW_TOOLS.has(name))) return tool;
  const kept = tool.description.split("\n").filter((line) => !VIEW_TOOLS.has(line.match(/^- (\w+)\(/)?.[1] ?? ""));
  return { ...tool, description: kept.join("\n"), input: { ...tool.input, properties: { ...tool.input.properties, tool: { ...names, enum: names.enum.filter((name) => !VIEW_TOOLS.has(name)) } } } };
}

/** What follows the work into a run started from this one: the person's limits and the record it is about. */
async function carried(ctx: ToolCtx, deeper = 0): Promise<{ restrictions?: Restriction[]; subjectKey?: string; collab?: RunCollab }> {
  const limits = joinRestrictions(await restrictionsNow(ctx, ctx.run));
  const subject = (await collaborationOn(ctx, ctx.run.companyId)) ? subjectOfRun(ctx.run) : null;
  const { collab } = ctx.run;
  return {
    ...(limits.length ? { restrictions: limits } : {}),
    ...(subject ? { subjectKey: keyOf(subject) } : {}),
    // Work started from shared work draws on the same budget and counts as the same depth, whichever tool started it.
    ...(collab ? { collab: { conversationId: collab.conversationId, role: "ask" as const, depth: collab.depth + deeper } } : {}),
  };
}

/** Why the shared work this run belongs to may not start another run, or null. */
async function overBudget(ctx: ToolCtx): Promise<string | null> {
  const conversation = ctx.run.collab ? await ctx.db.get(ctx.run.collab.conversationId) : null;
  return conversation ? budgetReason(conversation, "run") : null;
}

async function askAndWait(ctx: ToolCtx, to: Agent, input: Record<string, unknown>): Promise<Executed> {
  const asked = await askForAnswer(ctx, {
    run: ctx.run,
    company: ctx.company,
    to,
    mode: input.mode === "delegate" ? "delegate" : "consult",
    question: String(input.task),
    expected: input.expected as string | undefined,
    constraints: input.constraints as string[] | undefined,
    restrictions: input.restrictions as Restriction[] | undefined,
    about: input.about as string[] | undefined,
    dueInHours: input.dueInHours as number | undefined,
    required: input.required as boolean | undefined,
    actions: input.actions as string[] | undefined,
    doneWhen: input.doneWhen as string | undefined,
    replaces: input.changes as string | undefined,
    key: `ask:${ctx.idempotencyKey}`,
    now: ctx.now,
  });
  if (!asked.ok) return { ok: false, why: asked.requestId ? `${asked.why} Answer what you can from the records yourself, and say what isn't known.` : asked.why };
  const { request } = asked;
  const name = agentNamed(to);
  return {
    ok: true,
    summary: asked.outcome === "already_asked" ? `${name} already has this question.` : asked.outcome === "changed" ? `Changed the question for ${name}.` : `Asked ${name}: ${String(input.task).slice(0, 160)}`,
    result: { requestId: request._id, revision: request.revision, status: request.state, conversationId: request.conversationId, by: new Date(request.dueAt).toISOString(), next: "Your work is kept and goes on here when the answer comes. Ask anyone else you need now, then finish with one short line saying who you're checking with. Don't guess the answer." },
    display: [{ kind: "collab", conversationId: request.conversationId }],
  };
}

const SHARED_WORKSPACE_TOOLS: AgentTool[] = [
  defineTool({
    name: "look_up",
    agent: "any",
    description: `Look anything up in the company's records, beyond your own tools: pick one of these and pass its arguments as a JSON object (names with "?" are optional).\n${catalog(LOOKUPS)}`,
    risk: "read",
    input: toolInput(LOOKUPS, '{"kind":"customers","query":"smith"}'),
    execute: (ctx, input) => runChatTool(ctx, LOOKUPS, input),
  }),
  defineTool({
    name: "prepare_draft",
    agent: "any",
    description: `Prepare a draft a person or your own send tools can use. A draft sends nothing. Pick one and pass its arguments as a JSON object.\n${catalog(DRAFTERS)}`,
    risk: "internal_write",
    input: toolInput(DRAFTERS, '{"title":"Welcome letter","kind":"letter","content":"..."}', DRAFT_ROOM),
    execute: (ctx, input) => runChatTool(ctx, DRAFTERS, input),
  }),
  defineTool({
    name: "view_visit_photos",
    agent: "any",
    description: `Look at the photos a cleaner uploaded for one visit, with its checklist: you are shown up to ${MAX_TOOL_IMAGES} at a time, after-photos first; pass "from" to see the next ones. Describe what is visible; never judge a worker from photos.`,
    risk: "read",
    input: { type: "object", properties: { jobId: { type: "string", max: 64, description: "The visit's id (jobs)." }, from: { type: "number", integer: true, min: 0, optional: true, description: "Start at this photo (0 is the first), to see the next ones." } } },
    async execute(ctx, input) {
      const jobId = ctx.db.normalizeId("jobs", String(input.jobId));
      const job = jobId ? await ctx.db.get(jobId) : null;
      if (!job || job.companyId !== ctx.run.companyId) return { ok: false, why: "There is no such visit." };
      if (!featureOn(ctx.company, "photoReview")) return { ok: false, why: "The Owner has switched photo review off for this company." };
      const order = { after: 0, issue: 1, item: 2, before: 3 } as const;
      const photos = (await jobEvidence(ctx, job)).sort((a, b) => order[a.kind] - order[b.kind] || a.uploadedAt - b.uploadedAt);
      if (!photos.length) return { ok: false, why: "No photos were uploaded for this visit." };
      const items = await jobChecklist(ctx, job);
      const from = Math.min(Math.max(0, Number(input.from ?? 0) || 0), photos.length);
      const shown = photos.slice(from, from + MAX_TOOL_IMAGES);
      if (!shown.length) return { ok: false, why: `This visit has ${photos.length} photo${photos.length === 1 ? "" : "s"}; there are none from number ${from + 1}.` };
      const more = from + shown.length < photos.length;
      return {
        ok: true,
        summary: `Looked at photos ${from + 1} to ${from + shown.length} of the visit's ${photos.length}.`,
        images: shown.map((photo) => photo.storageId),
        display: [{ kind: "images", title: `Visit photos (${photos.length})`, storageIds: shown.map((photo) => photo.storageId) }],
        result: { scope: job.scope ?? null, photos: shown.map((photo, i) => ({ number: from + i + 1, kind: photo.kind, uploadedAt: photo.uploadedAt })), checklist: items.map((item) => item.label), ...(more ? { next: { from: from + shown.length } } : {}) },
      };
    },
  }),
  defineTool({
    name: "search_saved_drafts",
    agent: "any",
    description: "Search the saved drafts (documents made in Company Chat or by an agent) of the person you're working for, by words in the title or text. Returns matching drafts with a passage from each.",
    risk: "read",
    input: { type: "object", properties: { query: { type: "string", max: 200 } } },
    async execute(ctx, input) {
      if (!featureOn(ctx.company, "documentSearch")) return { ok: false, why: "The Owner has switched document search off for this company." };
      const acting = await actingNow(ctx);
      if (!acting.ok) return acting;
      const words = String(input.query).toLowerCase().split(/\s+/).filter((word) => word.length > 1).slice(0, 8);
      if (!words.length) return { ok: false, why: "Say what to look for." };
      const drafts = await ctx.db
        .query("chatArtifacts")
        .withIndex("by_company_creator_updated", (q) => q.eq("companyId", ctx.run.companyId).eq("createdBy", acting.member._id))
        .order("desc")
        .take(60);
      const found: { artifactId: Id<"chatArtifacts">; title: string; version: number; passage: string }[] = [];
      for (const draft of drafts) {
        const version = await ctx.db
          .query("chatArtifactVersions")
          .withIndex("by_company_artifact_version", (q) => q.eq("companyId", ctx.run.companyId).eq("artifactId", draft._id).eq("version", draft.currentVersion))
          .first();
        const text = `${draft.title}\n${version?.content ?? ""}`;
        const lower = text.toLowerCase();
        if (!words.every((word) => lower.includes(word))) continue;
        const at = Math.max(0, lower.indexOf(words[0]) - 120);
        found.push({ artifactId: draft._id, title: draft.title, version: draft.currentVersion, passage: text.slice(at, at + 400) });
        if (found.length >= 8) break;
      }
      return { ok: true, summary: found.length ? `Found ${found.length} saved draft${found.length === 1 ? "" : "s"}` : "No saved draft matches", result: { drafts: found } };
    },
  }),
  defineTool({
    name: "ask_agent",
    agent: "any",
    description: `Ask another agent to do a piece of work that is theirs (Sales books and quotes, Dispatch staffs visits, Customer Care answers clients, Retention keeps customers, Quality reviews visits, Marketing drafts content, Recruiter hires, Prospector finds new business accounts). Say exactly what to do and give the facts and record ids they need. They work under their own permissions, for the same person. Work can be passed on at most ${MAX_ASK_DEPTH} times.`,
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        agent: { type: "string", enum: [...AGENTS] },
        task: { type: "string", max: 1500, description: "What to do, with the facts and record ids." },
        ...ANSWER_FIELDS,
      },
    },
    async execute(ctx, input) {
      const to = input.agent as Agent;
      if (to === ctx.run.agent) return { ok: false, why: "That is you. Do the work, or use follow_up_later." };
      const together = await collaborationOn(ctx, ctx.run.companyId);
      // An answer is needed, or the work goes under a contract: it comes back here (agents/collab/ask.ts).
      if (together && (input.needAnswer === true || input.mode === "delegate" || input.changes !== undefined || ctx.run.collab?.readOnly)) return askAndWait(ctx, to, input);
      if ((await askDepth(ctx)) >= MAX_ASK_DEPTH) return { ok: false, why: `This work has already been passed on ${MAX_ASK_DEPTH} times, so it can't be passed on again. Do what you can, or notify_owner.` };
      const over = await overBudget(ctx);
      if (over) return { ok: false, why: `${over} Do what you can, or notify_owner.` };
      const from = AGENT_PROFILES[ctx.run.agent].name;
      const started = await enqueueAgentRun(ctx, {
        companyId: ctx.run.companyId,
        agent: to,
        trigger: { kind: "manual", name: "agent.ask", ref: { table: "agentRuns", id: ctx.run._id } },
        entityKey: `ask:${ctx.idempotencyKey}`.slice(0, 200),
        dedupKey: `ask:${ctx.idempotencyKey}`,
        goal: `${from} asked you: ${String(input.task)}`,
        // What the person said not to do goes with the work, and memory stays with the record it is about.
        ...(await carried(ctx, 1)),
        // Still the person's request: the asked agent works for them, as far as their role allows.
        ...(ctx.run.requestedBy ? { requestedBy: ctx.run.requestedBy } : {}),
      });
      if (!started) return { ok: false, why: `${AGENT_PROFILES[to].name} can't take work as an agent right now. Use notify_owner instead.` };
      if (ctx.run.collab && started.outcome === "started") await spend(ctx, ctx.run.collab.conversationId, { runs: 1 });
      return { ok: true, summary: `Asked ${AGENT_PROFILES[to].name}: ${String(input.task).slice(0, 160)}`, result: { runId: started.runId, outcome: started.outcome } };
    },
  }),
  defineTool({
    name: "repeat_work",
    agent: "any",
    description:
      "Do something again and again on a schedule the person asked for (every day, every Monday, every month): each time, you start with this note and do it then. It keeps going until its end date or until someone stops it in Settings › Agent permissions. Use follow_up_later for a single check.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        everyHours: { type: "number", min: 24, max: 744, description: "How often, in hours: 24 daily, 168 weekly, 720 monthly." },
        firstInHours: { type: "number", min: 1, max: 744, description: "When the first time is, in hours from now." },
        forDays: { type: "number", min: 1, max: 366, description: "How long it keeps going, in days." },
        note: { type: "string", max: 1500, description: "What to do each time, with the record ids." },
      },
    },
    async execute(ctx, input) {
      const started = await startRoutine(ctx, { run: ctx.run, agent: ctx.run.agent, note: String(input.note), everyHours: Number(input.everyHours), firstInHours: Number(input.firstInHours), forDays: Number(input.forDays) });
      if (!started.ok) return started;
      return { ok: true, summary: `Will repeat every ${Number(input.everyHours) % 24 === 0 ? `${Number(input.everyHours) / 24} day${Number(input.everyHours) === 24 ? "" : "s"}` : `${Number(input.everyHours)} hours`}`, result: { routineId: started.routineId, firstAt: new Date(started.nextAt).toISOString(), until: new Date(started.until).toISOString() } };
    },
  }),
  defineTool({
    name: "stop_repeating",
    agent: "any",
    description: "Stop a repeating task of yours (from repeat_work) when the person asks, or when it is no longer needed.",
    risk: "internal_write",
    input: { type: "object", properties: { routineId: { type: "string", max: 64 } } },
    async execute(ctx, input) {
      const id = ctx.db.normalizeId("agentRoutines", String(input.routineId));
      const routine = id ? await ctx.db.get(id) : null;
      if (!routine || routine.companyId !== ctx.run.companyId || routine.agent !== ctx.run.agent) return { ok: false, why: "There is no such repeating task of yours." };
      if (!routine.active) return { ok: true, summary: "It had already stopped" };
      await ctx.db.patch(routine._id, { active: false, stoppedAt: ctx.now });
      return { ok: true, summary: "Stopped the repeating task" };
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
      const over = await overBudget(ctx);
      if (over) return { ok: false, why: over };
      const started = await enqueueAgentRun(ctx, {
        companyId: ctx.run.companyId,
        agent: ctx.run.agent,
        trigger: { kind: "schedule", name: "agent.follow_up", ref: { table: "agentRuns", id: ctx.run._id } },
        // Its own entity, so it starts fresh then instead of joining this run while it is still going.
        entityKey: `later:${ctx.idempotencyKey}`.slice(0, 200),
        dedupKey: `later:${ctx.idempotencyKey}`,
        goal: `Your follow-up from earlier (${ctx.run.entityKey}): ${String(input.note)}`,
        ...(await carried(ctx)),
        delayMs: Math.round(Math.min(hours * HOUR, 30 * DAY)),
        ...(ctx.run.requestedBy ? { requestedBy: ctx.run.requestedBy } : {}),
      });
      if (!started) return { ok: false, why: "The agent runtime is off for you, so nothing was scheduled." };
      if (ctx.run.collab && started.outcome === "started") await spend(ctx, ctx.run.collab.conversationId, { runs: 1 });
      const at = new Date(ctx.now + hours * HOUR).toISOString();
      return { ok: true, summary: `Will follow up in ${hours} hour${hours === 1 ? "" : "s"}`, result: { runId: started.runId, at } };
    },
  }),
];

/** The workspace tools every agent has. Actions in the app are use_app_action (tools/appActions.ts). */
export const WORKSPACE_TOOLS: AgentTool[] = SHARED_WORKSPACE_TOOLS;
