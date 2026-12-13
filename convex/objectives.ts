/**
 * Objectives, for the app's screens (docs/objectives/00-architecture.md). Every function derives the company and the
 * person from the session and checks, per objective, that the person may see its lead agent's work. Chat tools
 * (lib/chat/objectiveTools.ts, agents/tools/objectives.ts) reach the same engine; nothing here trusts the screen.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { mayUse } from "./agents/chat/start";
import { agentVerdict } from "./lib/billing/access";
import { companyMutation, companyQuery, managerMutation, staffMutation, staffQuery, type MemberAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { optionalText } from "./lib/text";
import { recordEvent } from "./lib/events";
import { activateObjective, answerQuestion, prepareObjective, byImportance, controlObjective, controlPreview, evaluateObjective, FEED_LIMIT, healthWords, lifecycleWords, mayRead, objectivesStopped, readable, revisionOf, rowOf, type Control } from "./lib/objectives/engine";
import { dayWords, neededGain } from "./lib/objectives/metrics";
import { KINDS, kindOf } from "./lib/objectives/registry";
import { requestFrom } from "./lib/objectives/toolInput";
import { isManager } from "./lib/roles";
import { agentValidator } from "./lib/statuses";

const SWEEP_BATCH = 50;

const access = (ctx: MemberAccess) => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.companyId });

/** Requests offered on Today and agent homes: only for agents the plan includes and the person may use. */
export function startersFor(ctx: Pick<MemberAccess, "member" | "role" | "company">, agent?: Doc<"objectives">["lead"]) {
  if (!isManager(ctx.role)) return [];
  const out: { text: string; agent: Doc<"objectives">["lead"] }[] = [];
  for (const kind of Object.values(KINDS)) {
    if (agent && kind.agent !== agent) continue;
    if (!mayUse(ctx, kind.agent) || !agentVerdict(ctx.company, kind.agent).ok) continue;
    for (const text of kind.starters) out.push({ text, agent: kind.agent });
  }
  return out.slice(0, 4);
}

/** Today: the entry point's starters and the most important open objectives, exceptions first. */
export const today = companyQuery({
  args: { agent: v.optional(agentValidator) },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) return { rows: [], more: 0, starters: [], stopped: null };
    const rows = [];
    for (const lifecycle of ["active", "paused", "draft"] as const) {
      const page = await ctx.db
        .query("objectives")
        .withIndex("by_company_lifecycle_updated", (q) => q.eq("companyId", ctx.companyId).eq("lifecycle", lifecycle))
        .order("desc")
        .take(lifecycle === "draft" ? 3 : 20);
      rows.push(...page.filter((row) => mayRead(ctx, row) && (!args.agent || row.agents.includes(args.agent))).map(rowOf));
    }
    rows.sort(byImportance);
    return { rows: rows.slice(0, 4), more: Math.max(0, rows.length - 4), starters: startersFor(ctx, args.agent), stopped: objectivesStopped(ctx.company) };
  },
});

/** Every objective the person may see, newest change first, by shelf. */
export const list = companyQuery({
  args: { shelf: v.union(v.literal("open"), v.literal("completed"), v.literal("archived"), v.literal("drafts")) },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) return [];
    const lifecycles = args.shelf === "open" ? (["active", "paused"] as const) : args.shelf === "completed" ? (["completed", "cancelled"] as const) : args.shelf === "drafts" ? (["draft"] as const) : (["archived"] as const);
    const rows = [];
    for (const lifecycle of lifecycles) {
      const page = await ctx.db
        .query("objectives")
        .withIndex("by_company_lifecycle_updated", (q) => q.eq("companyId", ctx.companyId).eq("lifecycle", lifecycle))
        .order("desc")
        .take(100);
      rows.push(...page.filter((row) => mayRead(ctx, row)).map(rowOf));
    }
    return args.shelf === "open" ? rows.sort(byImportance) : rows.sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

function revisionView(row: Doc<"objectiveRevisions">) {
  return {
    revision: row.revision,
    state: row.state,
    title: row.title,
    target: row.target,
    deadline: row.deadline ?? null,
    deadlineDay: row.deadlineDay ?? null,
    deadlineWords: row.deadlineDay ? dayWords(row.deadlineDay) : null,
    steps: row.steps.map((s) => ({ key: s.key, agent: s.agent, title: s.title, detail: s.detail, state: s.state, dependsOn: s.dependsOn, completion: s.completion, runId: s.runId ?? null, actions: s.actions.length })),
    ownerKeeps: row.ownerKeeps,
    firstActions: row.firstActions,
    facts: row.facts,
    gaps: row.gaps,
    approvals: row.approvals,
    usage: row.usage,
    question: row.question ?? null,
    bindsTo: row.bindsTo,
    reason: row.reason,
    createdAt: row.createdAt,
    activatedAt: row.activatedAt ?? null,
  };
}
export type RevisionView = ReturnType<typeof revisionView>;

/** The plan card in chat and the detail view's plan: the objective, the revision shown, and what may be done. */
export const plan = companyQuery({
  args: { objectiveId: v.id("objectives"), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective) return null;
    const shown = await revisionOf(ctx, objective._id, args.revision ?? objective.revision);
    const latest = await revisionOf(ctx, objective._id, objective.revision);
    if (!shown || !latest) return null;
    const kind = kindOf(objective.kind);
    return {
      row: rowOf(objective),
      request: objective.request,
      shown: revisionView(shown),
      latestRevision: objective.revision,
      /** This card is out of date: a newer version exists. It can't be started. */
      superseded: shown.revision !== objective.revision,
      canStart: !objectivesStopped(ctx.company) && latest.state === "draft" && shown.revision === objective.revision && !shown.question,
      stopped: objectivesStopped(ctx.company),
      unitPlural: kind?.metric.unitPlural ?? "results",
      baseline: objective.baseline ?? null,
    };
  },
});

/** The detail page: what was asked, how close, what's next, whether the owner is needed. */
export const detail = companyQuery({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective) return null;
    const kind = kindOf(objective.kind);
    const active = objective.activeRevision !== undefined ? await revisionOf(ctx, objective._id, objective.activeRevision) : null;
    const latest = await revisionOf(ctx, objective._id, objective.revision);
    const pending = latest && latest.state === "draft" ? latest : null;
    const revisions = await ctx.db
      .query("objectiveRevisions")
      .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objective._id))
      .order("desc")
      .take(20);
    // Usage: the runs this objective started, and their state. Model cost stays with those allowed to see money.
    const runIds = [...new Set(revisions.flatMap((r) => r.steps.map((s) => s.runId)).filter((id): id is Id<"agentRuns"> => !!id))];
    const runs = (await Promise.all(runIds.map((id) => ctx.db.get(id)))).filter((run): run is Doc<"agentRuns"> => !!run && run.companyId === ctx.companyId);
    const baseline = objective.baseline?.value ?? null;
    return {
      row: rowOf(objective),
      request: objective.request,
      type: objective.type,
      metric: objective.metric,
      unitPlural: kind?.metric.unitPlural ?? "results",
      baseline: objective.baseline ?? null,
      current: objective.current ?? null,
      targetTotal: baseline === null ? null : baseline + neededGain(objective.target, baseline),
      progress: objective.progress ?? null,
      healthWords: healthWords(objective.health),
      lifecycleWords: lifecycleWords(objective.lifecycle),
      summary: objective.summary ?? null,
      pausedUntil: objective.pausedUntil ?? null,
      activatedAt: objective.activatedAt ?? null,
      closedAt: objective.closedAt ?? null,
      nextEvaluationAt: objective.nextEvaluationAt ?? null,
      plan: active ? revisionView(active) : latest ? revisionView(latest) : null,
      pendingChange: pending && objective.lifecycle !== "draft" ? revisionView(pending) : null,
      history: revisions.map((r) => ({ revision: r.revision, state: r.state, reason: r.reason, createdAt: r.createdAt, activatedAt: r.activatedAt ?? null, title: r.title })),
      usage: {
        runs: runs.length,
        done: runs.filter((run) => run.status === "done").length,
        working: runs.filter((run) => run.status === "running" || run.status === "queued" || run.status === "waiting_approval").length,
        /** Agent credits are charged only for a finished run (1 each on the current rate card); checks are free. */
        creditsUsed: runs.filter((run) => run.status === "done" && run.executionId).length,
        cap: active?.usage.credits ?? null,
        words: active?.usage.words ?? latest?.usage.words ?? null,
      },
      stopped: objectivesStopped(ctx.company),
      controls: controlsFor(objective),
    };
  },
});

function controlsFor(objective: Doc<"objectives">): Control[] {
  switch (objective.lifecycle) {
    case "draft":
      return ["cancel"];
    case "active":
      return ["pause", "cancel"];
    case "paused":
      return ["resume", "cancel"];
    case "completed":
    case "cancelled":
      return ["archive"];
    case "archived":
      return [];
  }
}

/** The activity feed, newest first, a page at a time. */
export const activity = companyQuery({
  args: { objectiveId: v.id("objectives"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective) return { page: [], isDone: true, continueCursor: "" };
    const opts = { ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, FEED_LIMIT) };
    const result = await ctx.db
      .query("objectiveEvents")
      .withIndex("by_objective_at", (q) => q.eq("objectiveId", objective._id))
      .order("desc")
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({ id: row._id, type: row.type, words: row.words, at: row.at, actor: row.actor, href: row.ref?.href ?? null, milestone: row.milestone ?? false, revision: row.revision })),
    };
  },
});

/** The evidence behind the count: each record, whether it counted and why. Links open the authorized record. */
export const evidence = companyQuery({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective) return [];
    const rows = await ctx.db
      .query("objectiveEvidence")
      .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
      .order("desc")
      .take(200);
    return rows.map((row) => ({ id: row._id, label: row.label, milestone: row.milestone, counted: row.counted, reason: row.reason, eventAt: row.eventAt, observedAt: row.observedAt, reversedAt: row.reversedAt ?? null, reversedReason: row.reversedReason ?? null, table: row.table, recordId: row.recordId }));
  },
});

/** What a control will do, before the person confirms. Changes nothing. */
export const controlEffects = companyQuery({
  args: { objectiveId: v.id("objectives"), action: v.union(v.literal("pause"), v.literal("resume"), v.literal("cancel"), v.literal("archive"), v.literal("discard_change")) },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    return objective ? controlPreview(objective, args.action) : [];
  },
});

// ── Changes ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Proposes an objective, or prepares a change to one, from a form (the plan card's Adjust, the detail page's Change).
 * The same engine as the chat tools: a draft revision with its plan, and nothing starts.
 */
export const prepare = companyMutation({
  args: {
    kind: v.string(),
    request: v.string(),
    mode: v.union(v.literal("add"), v.literal("reach")),
    amount: v.number(),
    days: v.optional(v.number()),
    date: v.optional(v.string()),
    place: v.optional(v.string()),
    areas: v.optional(v.array(v.string())),
    weekdays: v.optional(v.array(v.number())),
    objectiveId: v.optional(v.id("objectives")),
    reason: v.optional(v.string()),
    /** Names this submission, so a double press makes one draft. */
    submission: v.string(),
  },
  handler: async (ctx, args) => {
    const { submission, ...fields } = args;
    if ((fields.weekdays ?? []).some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw userError("Days are 0 (Sunday) to 6 (Saturday).");
    const result = await prepareObjective(ctx, access(ctx), requestFrom(fields, `form:${ctx.member._id}:${submission.slice(0, 80)}`));
    if (!result.ok) throw userError(result.alternative ? `${result.why} ${result.alternative}` : result.why);
    return { objectiveId: result.objectiveId, revision: result.revision };
  },
});


export const activate = companyMutation({
  args: { objectiveId: v.id("objectives"), revision: v.number(), bindsTo: v.string() },
  handler: async (ctx, args) => {
    const result = await activateObjective(ctx, access(ctx), args);
    if (!result.already) await recordEvent(ctx, { companyId: ctx.companyId, type: "objective.activated", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "objectives", id: args.objectiveId }, data: { revision: args.revision } });
    return result;
  },
});

export const control = companyMutation({
  args: { objectiveId: v.id("objectives"), action: v.union(v.literal("pause"), v.literal("resume"), v.literal("cancel"), v.literal("archive"), v.literal("discard_change")), until: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const result = await controlObjective(ctx, access(ctx), args);
    await recordEvent(ctx, { companyId: ctx.companyId, type: `objective.${args.action}`, actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "objectives", id: args.objectiveId } });
    return result;
  },
});

export const answer = companyMutation({
  args: { objectiveId: v.id("objectives"), revision: v.number(), choice: v.string() },
  handler: async (ctx, args) => {
    const result = await answerQuestion(ctx, access(ctx), args.objectiveId, args.revision, args.choice.slice(0, 200));
    if (!result.ok) throw userError(result.why);
    return { revision: result.revision };
  },
});

/** Look again now: measures from records (free, no model) and, if work is due, starts it. */
export const refresh = companyMutation({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective) notFound();
    if (objective.lifecycle !== "active" && objective.lifecycle !== "paused") throw userError("Only an active or paused objective is checked.");
    await ctx.scheduler.runAfter(0, internal.objectives.evaluate, { objectiveId: objective._id, reason: "refresh" });
    return null;
  },
});

/** Clears a stopped retry count after the person fixed the cause (switched the agent on). Bounded by the engine. */
export const retry = managerMutation({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await readable(ctx, access(ctx), args.objectiveId);
    if (!objective || objective.lifecycle !== "active" || objective.activeRevision === undefined) throw userError("Only an active objective can be retried.");
    const row = await revisionOf(ctx, objective._id, objective.activeRevision);
    if (!row) notFound();
    await ctx.db.patch(row._id, { steps: row.steps.map((s, i) => (i === 0 ? { ...s, attempts: 0 } : s)) });
    await ctx.scheduler.runAfter(0, internal.objectives.evaluate, { objectiveId: objective._id, reason: "retry" });
    return null;
  },
});

// ── Workers ─────────────────────────────────────────────────────────────────────────────────────

export const evaluate = internalMutation({
  args: { objectiveId: v.id("objectives"), reason: v.string() },
  handler: async (ctx, args) => {
    await evaluateObjective(ctx, args.objectiveId, args.reason);
    return null;
  },
});

/** Every 15 minutes: active objectives whose next check is due, and pauses that have ended. Bounded per pass. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let scheduled = 0;
    for (const lifecycle of ["active", "paused"] as const) {
      const due = await ctx.db
        .query("objectives")
        .withIndex("by_lifecycle_next", (q) => q.eq("lifecycle", lifecycle).lte("nextEvaluationAt", now))
        .take(SWEEP_BATCH);
      for (const row of due) {
        if (row.nextEvaluationAt === undefined) continue;
        // Moved forward now, so a slow evaluation isn't picked up again by the next pass.
        await ctx.db.patch(row._id, { nextEvaluationAt: now + 30 * 60 * 1000 });
        await ctx.scheduler.runAfter(scheduled * 200, internal.objectives.evaluate, { objectiveId: row._id, reason: "due" });
        scheduled += 1;
      }
    }
    return scheduled;
  },
});

// ── Selestial staff ─────────────────────────────────────────────────────────────────────────────

/**
 * Stops (or restarts) objectives for one company: no new starts and no objective-owned work, while progress is still
 * measured and every other agent's work carries on. Objectives are on by default; this is the emergency stop.
 */
export const setStopped = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), stopped: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = optionalText(args.note, "The note", 300);
    await ctx.db.patch(company._id, { objectives: { stopped: args.stopped, changedAt: Date.now(), changedBy: ctx.staff._id, ...(note ? { note } : {}) } });
    await recordEvent(ctx, { companyId: company._id, type: args.stopped ? "objectives.stopped" : "objectives.restarted", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id, ...(note ? { note } : {}) } });
    return null;
  },
});

export const staffState = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const open = await ctx.db
      .query("objectives")
      .withIndex("by_company_lifecycle_updated", (q) => q.eq("companyId", company._id).eq("lifecycle", "active"))
      .take(100);
    return { stopped: company.objectives?.stopped ?? false, global: process.env.OBJECTIVES_PAUSED === "on", active: open.length };
  },
});
