/**
 * The agent runtime, as the company sees it (convex/agents). Managers read what each agent did and why, step by
 * step; the Owner turns the runtime on per agent, sets its daily budget, send cap and tone, edits its memory,
 * edits a proposal before approving it, and holds the company's kill switch.
 *
 * Levels per action stay on the Permissions page (convex/permissions.ts); nothing here changes one.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { isLive, MEMORY_CHARS, MEMORY_KINDS, remember, verificationOf } from "./agents/memory/store";
import { toolFor, AGENT_TOOLS } from "./agents/runtime/registry";
import { redact } from "./agents/runtime/redact";
import { companyKilled, dayOf, eventsOnByDefault, globallyPaused, runtimeOffered, settingsOf } from "./agents/runtime/settings";
import { privateTo } from "./agents/chat/feed";
import { toolCtx } from "./agents/runtime/gate";
import { areaBuilders } from "./lib/builders";
import { check, InputError } from "./lib/chat/fields";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { AGENTS, agentValidator, literals, type Agent } from "./lib/statuses";
import { isOwner } from "./lib/roles";
import { mayUse } from "./agents/chat/start";
import { stepFacts, stepWords } from "./agents/runtime/stepWords";
import { authorizesFor } from "./agents/runtime/tool";
import { askedOf } from "./agents/chat/asked";

/** Admin area, as Agent Controls: every company function here is refused to a member whose areas leave it out. */
const { managerQuery, managerMutation, ownerQuery, ownerMutation } = areaBuilders("admin");

const DAY = 24 * 60 * 60 * 1000;
const dollars = (micros: number) => Math.round(micros / 10_000) / 100;

/** A step in the activity log: its words, and the few readable facts that back them up. */
const logWords = (step: Parameters<typeof stepWords>[0]) => ({ ...stepWords(step), ...stepFacts(step) });

// ── Settings and the kill switch ─────────────────────────────────────────────────────────────────

export const overview = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const agents = [];
    for (const agent of AGENTS) {
      if (!runtimeOffered(agent)) continue;
      const settings = await settingsOf(ctx, ctx.companyId, agent);
      const today = await ctx.db
        .query("agentDailyUsage")
        .withIndex("by_company_agent_day", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).eq("day", dayOf(now)))
        .unique();
      agents.push({
        agent,
        /** Works on its own (events and schedules): on by default, unless switched off (settings.ts runtimeEnabled). */
        enabled: settings?.switchedOff !== true && (settings?.enabled === true || eventsOnByDefault()),
        /** Answers and acts when someone asks in its chat: on unless the Owner switched it off. */
        chatOn: settings?.switchedOff !== true,
        dailyBudgetDollars: settings?.dailyBudgetMicros !== undefined ? dollars(settings.dailyBudgetMicros) : null,
        dailySendCap: settings?.dailySendCap ?? null,
        toneNotes: settings?.toneNotes ?? "",
        tools: AGENT_TOOLS[agent].map((tool) => ({ name: tool.name, risk: tool.risk, action: tool.action ?? null })),
        today: { runs: today?.runs ?? 0, sends: today?.sends ?? 0, proposed: today?.proposed ?? 0, executed: today?.executed ?? 0, costDollars: dollars(today?.costMicros ?? 0) },
      });
    }
    const kill = await ctx.db
      .query("agentRuntimeCompany")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .unique();
    return { agents, killed: kill?.killed ?? false, killReason: kill?.reason ?? null, globallyPaused: globallyPaused() };
  },
});

export const setAgent = ownerMutation({
  args: {
    agent: agentValidator,
    enabled: v.optional(v.boolean()),
    dailyBudgetDollars: v.optional(v.union(v.number(), v.null())),
    dailySendCap: v.optional(v.union(v.number(), v.null())),
    toneNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!runtimeOffered(args.agent)) throw userError("This agent isn't available yet.");
    if (args.dailyBudgetDollars != null && !(args.dailyBudgetDollars >= 0 && args.dailyBudgetDollars <= 1000)) throw userError("Set a daily budget between $0 and $1,000.");
    if (args.dailySendCap != null && !(Number.isInteger(args.dailySendCap) && args.dailySendCap >= 0 && args.dailySendCap <= 10_000)) throw userError("Set a daily send cap as a whole number up to 10,000.");
    if (args.toneNotes !== undefined && args.toneNotes.length > 1000) throw userError("Keep tone notes under 1,000 characters.");
    const now = Date.now();
    const existing = await settingsOf(ctx, ctx.companyId, args.agent);
    const fields = {
      ...(args.enabled !== undefined ? { enabled: args.enabled, switchedOff: args.enabled ? undefined : true } : {}),
      ...(args.dailyBudgetDollars !== undefined ? { dailyBudgetMicros: args.dailyBudgetDollars === null ? undefined : Math.round(args.dailyBudgetDollars * 1_000_000) } : {}),
      ...(args.dailySendCap !== undefined ? { dailySendCap: args.dailySendCap ?? undefined } : {}),
      ...(args.toneNotes !== undefined ? { toneNotes: args.toneNotes.trim() || undefined } : {}),
      updatedAt: now,
      updatedBy: ctx.member._id,
    };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("agentRuntimeSettings", { companyId: ctx.companyId, agent: args.agent, enabled: false, ...fields });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "agent_runtime.settings_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { agent: args.agent, ...(args.enabled !== undefined ? { enabled: args.enabled } : {}) } });
    return null;
  },
});

// ── Repeating work (agents/runtime/routines.ts) ───────────────────────────────────────────────────

/** Every repeating task an agent keeps, active first: what it does, how often, who asked and when it runs next. */
export const routines = managerQuery({
  args: {},
  handler: async (ctx) => {
    const active = await ctx.db
      .query("agentRoutines")
      .withIndex("by_company_active", (q) => q.eq("companyId", ctx.companyId).eq("active", true))
      .take(50);
    const out = [];
    for (const row of active) {
      if (!mayUse(ctx, row.agent)) continue;
      const asker = row.requestedBy ? await ctx.db.get(row.requestedBy.memberId) : null;
      out.push({ id: row._id, agent: row.agent, note: row.note, everyHours: row.everyHours, nextAt: row.nextAt, until: row.until, timesRun: row.timesRun, askedBy: asker?.name ?? null });
    }
    return out;
  },
});

/** Stops a repeating task. Runs already started finish; nothing else is started for it. */
export const stopRoutine = managerMutation({
  args: { routineId: v.id("agentRoutines") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.routineId);
    if (!row || row.companyId !== ctx.companyId || !mayUse(ctx, row.agent)) notFound();
    if (!row.active) return null;
    await ctx.db.patch(row._id, { active: false, stoppedAt: Date.now(), stoppedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "agent_runtime.routine_stopped", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { agent: row.agent, routineId: row._id } });
    return null;
  },
});

export const setKillSwitch = ownerMutation({
  args: { killed: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("agentRuntimeCompany")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .unique();
    const fields = { killed: args.killed, reason: args.reason?.trim().slice(0, 300) || undefined, updatedAt: Date.now(), updatedBy: ctx.member._id };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("agentRuntimeCompany", { companyId: ctx.companyId, ...fields });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.killed ? "agent_runtime.stopped" : "agent_runtime.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────────

const runSummary = (run: Doc<"agentRuns">) => ({
  runId: run._id,
  agent: run.agent,
  trigger: run.trigger,
  goal: askedOf(run.goal),
  status: run.status,
  turns: run.turns,
  steps: run.steps,
  costDollars: dollars(run.costMicros),
  result: run.result ?? null,
  error: run.error ?? null,
  waitingOn: run.waitingOn ?? [],
  createdAt: run.createdAt,
  finishedAt: run.finishedAt ?? null,
});

/**
 * A run started from someone's own chat with an agent, and what came of it, carries that conversation (docs/agents/chat.md:
 * chats are private to the person). Only that person and the Owner see its words; everyone else sees that it happened and
 * what it did.
 */
async function privateChat(ctx: QueryCtx & { member: Doc<"members">; role: Parameters<typeof isOwner>[0] }, run: Doc<"agentRuns">): Promise<boolean> {
  return !isOwner(ctx.role) && (await privateTo(ctx, run));
}
const PRIVATE_GOAL = "A private chat with this agent. Only the person who chatted and the Owner see its words.";

export const runs = managerQuery({
  args: { agent: v.optional(agentValidator), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 50), 1), 200);
    const rows = args.agent
      ? await ctx.db
          .query("agentRuns")
          .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent!))
          .order("desc")
          .take(limit)
      : await ctx.db
          .query("agentRuns")
          .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(limit);
    // A manager sees the runs of the agents their areas include (as in agent chat), and not other people's chats.
    const out = [];
    for (const row of rows) {
      if (!mayUse(ctx, row.agent)) continue;
      const summary = runSummary(row);
      out.push((await privateChat(ctx, row)) ? { ...summary, goal: PRIVATE_GOAL, result: null } : summary);
    }
    return out;
  },
});

export const run = managerQuery({
  args: { runId: v.id("agentRuns") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runId);
    if (!row || row.companyId !== ctx.companyId || !mayUse(ctx, row.agent)) throw notFound();
    const hidden = await privateChat(ctx, row);
    const steps = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_run_index", (q) => q.eq("runId", row._id))
      .take(400);
    return {
      ...runSummary(row),
      ...(hidden ? { goal: PRIVATE_GOAL, result: null } : {}),
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      model: row.model ?? null,
      steps: steps.map((step) => ({
        index: step.index,
        kind: step.kind,
        text: hidden ? null : (step.text ?? null),
        tool: step.tool ?? null,
        action: step.action ?? null,
        risk: step.risk ?? null,
        decision: step.decision ?? null,
        level: step.level ?? null,
        why: step.why ?? null,
        input: hidden ? null : (step.input ?? null),
        output: hidden ? null : (step.output ?? null),
        approvalId: step.approvalId ?? null,
        costDollars: step.costMicros !== undefined ? dollars(step.costMicros) : null,
        at: step.at,
        // The step in plain words; without its input when the run is hidden from this person.
        words: step.kind === "tool" ? logWords({ tool: step.tool ?? null, decision: step.decision ?? null, why: step.why ?? null, input: hidden ? null : (step.input ?? null), output: hidden ? null : (step.output ?? null) }) : null,
      })),
    };
  },
});

// ── Edit and approve ─────────────────────────────────────────────────────────────────────────────

/** The words a person may change before approving: free-text fields (a message's body or subject), never a recipient, an id or an amount. */
function editableFields(tool: ReturnType<typeof toolFor>): string[] {
  if (!tool || tool.input.type !== "object") return [];
  return Object.entries(tool.input.properties)
    .filter(([key, field]) => field.type === "string" && !field.enum && (field.max ?? 0) >= 100 && !/id$/i.test(key))
    .map(([key]) => key);
}

/** What a pending runtime proposal will do, with the fields the Owner may change before approving. */
export const proposal = ownerQuery({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval || approval.companyId !== ctx.companyId || approval.proposal?.kind !== "agent_runtime") throw notFound();
    const step = await ctx.db.get(approval.proposal.stepId);
    const run = await ctx.db.get(approval.proposal.runId);
    if (!step || !run) throw notFound();
    const tool = toolFor(run.agent, approval.proposal.tool);
    const input = step.frozenInput ? (JSON.parse(step.frozenInput) as Record<string, unknown>) : null;
    const editable = editableFields(tool);
    return { status: approval.status, summary: approval.summary, agent: run.agent, tool: approval.proposal.tool, input, editable, runId: run._id };
  },
});

/**
 * The Owner changes the words of a pending proposal (a message's body or subject) before approving it. The change
 * is checked as the agent's own was: the tool's input rules, and the tool's review (consent, STOP, the hard rules
 * on wording). Approving afterwards carries out exactly the edited version, once.
 */
export const editProposal = ownerMutation({
  args: { approvalId: v.id("approvals"), changes: v.record(v.string(), v.string()) },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval || approval.companyId !== ctx.companyId || approval.proposal?.kind !== "agent_runtime") throw notFound();
    if (approval.status !== "pending") throw userError("This was already decided.");
    const step = await ctx.db.get(approval.proposal.stepId);
    const run = await ctx.db.get(approval.proposal.runId);
    if (!step || !run || step.frozenInput === undefined) throw userError("This was already handled.");
    const tool = toolFor(run.agent, approval.proposal.tool);
    if (!tool || tool.input.type !== "object") throw userError("This proposal can't be edited.");
    const before = JSON.parse(step.frozenInput) as Record<string, unknown>;
    const editable = editableFields(tool);
    for (const key of Object.keys(args.changes)) if (!editable.includes(key)) throw userError(`"${key}" can't be edited here. Decline it and say what should change instead.`);
    let input: Record<string, unknown>;
    try {
      input = check(tool.input, { ...before, ...args.changes }) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof InputError) throw userError(error.message);
      throw error;
    }
    const company = (await ctx.db.get(ctx.companyId))!;
    let summary = approval.summary;
    let whole: string | undefined;
    let seen: Partial<Doc<"agentRunSteps">> = {};
    if (tool.review) {
      const review = await tool.review(toolCtx(ctx, company, run, `edit:${approval._id}`), input);
      if (review.refuse) throw userError(review.refuse);
      summary = review.summary;
      whole = review.whole;
      // The Owner has just read it as it is now, so the approval is bound to that and not to how it stood when it was asked.
      seen = { bindsTo: review.bindsTo?.slice(0, 200), amountCents: review.amountCents };
      if (review.frozen) input = review.frozen;
    }
    await ctx.db.patch(step._id, { frozenInput: JSON.stringify(input), input: redact(input), ...seen });
    await ctx.db.patch(approval._id, { summary: summary.slice(0, 1000), authorizes: authorizesFor({ summary, whole }, "Exactly this, once, as edited by the Owner: ") });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "agent_runtime.proposal_edited", actor: byMember(ctx), subject: { table: "agentRuns", id: run._id }, data: { fields: Object.keys(args.changes).join(",") } });
    return { summary };
  },
});

// ── Memory ───────────────────────────────────────────────────────────────────────────────────────

const memoryView = (row: Doc<"agentMemories">) => ({ memoryId: row._id, scope: row.scope, entityKey: row.entityKey ?? null, agent: row.agent ?? null, kind: row.kind, text: row.text, source: row.source, verification: verificationOf(row), expiresAt: row.expiresAt ?? null, expired: !isLive(row, Date.now()), updatedAt: row.updatedAt });

export const memories = ownerQuery({
  args: { entityKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const rows = args.entityKey
      ? await ctx.db
          .query("agentMemories")
          .withIndex("by_company_entity", (q) => q.eq("companyId", ctx.companyId).eq("entityKey", args.entityKey))
          .order("desc")
          .take(200)
      : await ctx.db
          .query("agentMemories")
          .withIndex("by_company_scope", (q) => q.eq("companyId", ctx.companyId).eq("scope", "company"))
          .order("desc")
          .take(200);
    // A replaced memory is history: the Owner sees the newest only.
    return rows.filter((row) => !row.supersededBy).map(memoryView);
  },
});

const kindValidator = literals(MEMORY_KINDS);

export const addMemory = ownerMutation({
  args: { text: v.string(), kind: kindValidator, entityKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) throw userError("Write what the agents should remember.");
    if (text.length > MEMORY_CHARS) throw userError(`Keep a memory under ${MEMORY_CHARS} characters.`);
    return remember(ctx, { companyId: ctx.companyId, scope: args.entityKey ? "entity" : "company", entityKey: args.entityKey, kind: args.kind, text, source: "owner" });
  },
});

async function ownMemory(ctx: { db: { get: (id: Id<"agentMemories">) => Promise<Doc<"agentMemories"> | null> }; companyId: Id<"companies"> }, memoryId: Id<"agentMemories">) {
  const row = await ctx.db.get(memoryId);
  if (!row || row.companyId !== ctx.companyId) throw notFound();
  return row;
}

export const editMemory = ownerMutation({
  args: { memoryId: v.id("agentMemories"), text: v.string(), kind: v.optional(kindValidator) },
  handler: async (ctx, args) => {
    const row = await ownMemory(ctx, args.memoryId);
    const text = args.text.trim();
    if (!text) throw userError("A memory can't be empty. Delete it instead.");
    if (text.length > MEMORY_CHARS) throw userError(`Keep a memory under ${MEMORY_CHARS} characters.`);
    // The Owner's words replace the old memory: a new confirmed row, the old one kept as replaced so agents read only this.
    const next = await remember(ctx, { companyId: row.companyId, scope: row.scope, entityKey: row.entityKey, ...(row.agent ? { agent: row.agent } : {}), kind: args.kind ?? row.kind, text, source: "owner", verification: "confirmed", ...(row.sensitivity ? { sensitivity: row.sensitivity } : {}) });
    await ctx.db.patch(row._id, { supersededBy: next, updatedAt: Date.now() });
    return null;
  },
});

export const deleteMemory = ownerMutation({
  args: { memoryId: v.id("agentMemories") },
  handler: async (ctx, args) => {
    const row = await ownMemory(ctx, args.memoryId);
    // The versions an edit replaced go too: deleting a memory deletes its older words.
    const siblings = row.entityKey
      ? await ctx.db.query("agentMemories").withIndex("by_company_entity", (q) => q.eq("companyId", ctx.companyId).eq("entityKey", row.entityKey)).take(500)
      : await ctx.db.query("agentMemories").withIndex("by_company_scope", (q) => q.eq("companyId", ctx.companyId).eq("scope", row.scope)).take(500);
    const gone = new Set<string>([row._id]);
    for (let added = true; added; ) {
      added = false;
      for (const other of siblings) {
        if (other.supersededBy && gone.has(other.supersededBy) && !gone.has(other._id)) {
          gone.add(other._id);
          added = true;
        }
      }
    }
    for (const id of gone) await ctx.db.delete(id as Id<"agentMemories">);
    return null;
  },
});

// ── Metrics ──────────────────────────────────────────────────────────────────────────────────────

/** The last 30 days per agent: runs, what it did on its own, what it proposed and how those were decided, and cost. */
export const metrics = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const since = now - 30 * DAY;
    const firstDay = dayOf(since);
    const out = [];
    for (const agent of AGENTS as readonly Agent[]) {
      if (!runtimeOffered(agent)) continue;
      const days = await ctx.db
        .query("agentDailyUsage")
        .withIndex("by_company_agent_day", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).gte("day", firstDay))
        .take(40);
      const steps = await ctx.db
        .query("agentRunSteps")
        .withIndex("by_company_agent_at", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent).gte("at", since))
        .take(3000);
      const decided = { approved: 0, declined: 0 };
      for (const step of steps) {
        if (step.kind !== "tool" || !step.approvalId) continue;
        if (step.decision === "executed" || step.decision === "executed_reported") decided.approved += 1;
        else if (step.decision === "refused") decided.declined += 1;
      }
      const sum = (key: "runs" | "sends" | "proposed" | "executed" | "costMicros") => days.reduce((total, day) => total + day[key], 0);
      const proposed = sum("proposed");
      const executed = sum("executed");
      out.push({
        agent,
        runs: sum("runs"),
        executedOnOwn: executed,
        proposed,
        approvalRate: decided.approved + decided.declined ? Math.round((100 * decided.approved) / (decided.approved + decided.declined)) : null,
        autonomyRate: executed + proposed ? Math.round((100 * executed) / (executed + proposed)) : null,
        sends: sum("sends"),
        costDollars: dollars(sum("costMicros")),
        refused: steps.filter((s) => s.decision === "refused" || s.decision === "blocked").length,
      });
    }
    const killed = await companyKilled(ctx, ctx.companyId);
    return { since, agents: out, killed };
  },
});
