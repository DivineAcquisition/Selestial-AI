/**
 * Objectives: tell the team what to accomplish, see how close it is, what happens next and whether you're needed
 * (docs/objectives/ledger.md). Owners and Managers draft, start, change, pause and stop them (owner decision D8);
 * the Owner switches objectives on for the company. Starting one never changes a permission or a business setting:
 * agent work still goes through each agent's gate, levels and approvals.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import type { Access } from "./agents/chat/start";
import { managerMutation, managerQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { AGENT_PROFILES } from "./lib/departments";
import { notFound } from "./lib/errors";
import { cancelObjective, objectiveHref, pauseObjective, resumeObjective, reviseObjective, saveDraftObjective, startObjective } from "./lib/objectives/actions";
import { deadlineWords } from "./lib/objectives/dates";
import { evaluate, readRecruiter } from "./lib/objectives/engine";
import { objectiveSettings, objectivesOff } from "./lib/objectives/guard";
import { HEALTH_WORDS, RESULT_WORDS, STATE_WORDS } from "./lib/objectives/lifecycle";
import { planFor, type ObjectiveRequest } from "./lib/objectives/plan";
import { RECRUITER_KIND } from "./lib/objectives/recruiter";
import { changeValidator, requestValidator } from "./lib/objectives/validators";

const access = (ctx: MemberAccess): Access => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.companyId });
const href = objectiveHref;

async function owned(ctx: QueryCtx & MemberAccess, id: Id<"objectives">): Promise<Doc<"objectives">> {
  const objective = await ctx.db.get(id);
  if (!objective || objective.companyId !== ctx.companyId) notFound();
  return objective;
}

// ── Reads ─────────────────────────────────────────────────────────────────────────────────────────

/** Whether objectives are on, and why not. Every Owner and Manager can read it; only the Owner changes it. */
export const status = managerQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await objectiveSettings(ctx, ctx.companyId);
    const off = await objectivesOff(ctx, ctx.companyId);
    return { enabled: settings?.enabled ?? false, stopped: settings?.stopped ?? false, off, canSwitch: ctx.role === "owner" };
  },
});

/** The plan card for a request, from the records now. Writes nothing and sends nothing. */
export const preview = managerQuery({
  args: { request: requestValidator },
  handler: async (ctx, args) => planFor(ctx, access(ctx), args.request as ObjectiveRequest, Date.now()),
});

function rowOf(objective: Doc<"objectives">) {
  const agents = [...new Set([objective.kind.split(".")[0]])].filter((agent) => agent in AGENT_PROFILES);
  return {
    id: objective._id,
    href: href(objective._id),
    title: objective.title,
    kind: objective.kind,
    state: objective.state,
    stateWords: STATE_WORDS[objective.state],
    health: objective.health,
    healthWords: objective.state === "closed" && objective.result ? RESULT_WORDS[objective.result] : HEALTH_WORDS[objective.health],
    result: objective.result ?? null,
    actual: objective.actual,
    target: objective.target,
    unit: objective.metric.unit,
    deadlineAt: objective.deadlineAt ?? null,
    deadlineWords: objective.deadlineAt ? deadlineWords(objective.deadlineAt, objective.timezone) : null,
    measuredAt: objective.measuredAt ?? null,
    agents,
    blocker: objective.blocker ?? null,
    updatedAt: objective.updatedAt,
  };
}

const ORDER: Record<string, number> = { blocked: 0, behind: 1, at_risk: 2, insufficient_data: 3, on_track: 4, achieved: 5 };

/** Active and paused objectives, exceptions first; or every objective in one state. Bounded. */
export const list = managerQuery({
  args: { state: v.optional(v.union(v.literal("draft"), v.literal("active"), v.literal("paused"), v.literal("closed"))), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const take = Math.min(Math.max(1, Math.floor(args.limit ?? 50)), 100);
    const states = args.state ? [args.state] : (["active", "paused"] as const);
    const rows: Doc<"objectives">[] = [];
    for (const state of states) {
      rows.push(
        ...(await ctx.db
          .query("objectives")
          .withIndex("by_company_state_updated", (q) => q.eq("companyId", ctx.companyId).eq("state", state))
          .order("desc")
          .take(take)),
      );
    }
    const out = rows.map(rowOf);
    if (!args.state) out.sort((a, b) => (a.blocker ? -1 : 0) - (b.blocker ? -1 : 0) || (ORDER[a.health] ?? 9) - (ORDER[b.health] ?? 9) || b.updatedAt - a.updatedAt);
    return out.slice(0, take);
  },
});

/** Everything the detail page needs: what was asked, how close, what's next, whether a person is needed. */
export const detail = managerQuery({
  args: { objectiveId: v.id("objectives"), activityCursor: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    const revisions = await ctx.db
      .query("objectiveRevisions")
      .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objective._id))
      .take(50);
    const current = revisions.find((row) => row.revision === objective.revision) ?? null;
    const before = args.activityCursor ?? Number.MAX_SAFE_INTEGER;
    const activity = await ctx.db
      .query("objectiveEvents")
      .withIndex("by_objective_at", (q) => q.eq("objectiveId", objective._id).lt("at", before))
      .order("desc")
      .take(31);
    const evidence = await ctx.db
      .query("objectiveEvidence")
      .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
      .order("desc")
      .take(200);
    const runs = [];
    for (const step of current?.steps ?? []) {
      const recent = await ctx.db
        .query("agentRuns")
        .withIndex("by_company_agent_entity", (q) => q.eq("companyId", ctx.companyId).eq("agent", step.agent).eq("entityKey", `objective:${objective._id}:${step.key}`))
        .order("desc")
        .take(5);
      runs.push({ step: step.key, agent: step.agent, words: step.words, last: recent[0] ? { id: recent[0]._id, status: recent[0].status, at: recent[0].finishedAt ?? recent[0].createdAt, result: recent[0].result?.slice(0, 400) ?? null } : null });
    }
    const pipeline = current && objective.kind === RECRUITER_KIND && objective.state !== "closed" ? await pipelineOf(ctx, current) : null;
    return {
      ...rowOf(objective),
      request: objective.request,
      type: objective.type,
      timezone: objective.timezone,
      createdAt: objective.createdAt,
      closedAt: objective.closedAt ?? null,
      nextCheckAt: objective.nextCheckAt ?? null,
      baseline: objective.baseline ? { value: objective.baseline.value, at: objective.baseline.at } : null,
      activated: objective.activated ? { revision: objective.activated.revision, at: objective.activated.at } : null,
      revision: objective.revision,
      plan: current ? { scope: current.scope, steps: current.steps, withYou: current.withYou, target: current.target, deadlineAt: current.deadlineAt ?? null } : null,
      revisions: revisions.map((row) => ({ revision: row.revision, target: row.target, deadlineAt: row.deadlineAt ?? null, reason: row.reason, createdAt: row.createdAt })),
      steps: runs,
      pipeline,
      evidence: evidence.map((row) => ({ id: row._id, role: row.role, words: row.words, active: row.active, source: row.source, via: row.via ?? null, eventAt: row.eventAt, correction: row.correction ?? null })),
      activity: activity.slice(0, 30).map((row) => ({ id: row._id, at: row.at, type: row.type, words: row.words, actor: row.actor.kind === "agent" ? row.actor.agent : row.actor.kind, ref: row.ref ?? null })),
      activityCursor: activity.length > 30 ? activity[29].at : null,
    };
  },
});

/** The hiring funnel for the detail page: ready in scope, onboarding in scope, starting point. Counts only. */
async function pipelineOf(ctx: QueryCtx & MemberAccess, revision: Doc<"objectiveRevisions">) {
  // Read through the same measure as the engine; a query can't write, so it reads without reconciling.
  const m = await readRecruiter(ctx, ctx.company, revision.scope, Date.now());
  return { readyInScope: m.readyInScope.length, onboardingInScope: m.pipeline.length, readyOutOfScope: m.outOfScope.length };
}

// ── Writes ────────────────────────────────────────────────────────────────────────────────────────

/** The Owner switches objectives on or off, and can stop objective-owned work without touching anything else. */
export const configure = ownerMutation({
  args: { enabled: v.optional(v.boolean()), stopped: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await objectiveSettings(ctx, ctx.companyId);
    const next = { enabled: args.enabled ?? row?.enabled ?? false, stopped: args.stopped ?? row?.stopped ?? false };
    if (row) await ctx.db.patch(row._id, { ...next, updatedAt: now, updatedBy: ctx.member._id });
    else await ctx.db.insert("objectiveSettings", { companyId: ctx.companyId, ...next, updatedAt: now, updatedBy: ctx.member._id });
    return next;
  },
});

/** Saves the plan as a draft. Nothing runs. The same request key returns the same draft. */
export const saveDraft = managerMutation({
  args: { request: requestValidator, requestKey: v.optional(v.string()) },
  handler: async (ctx, args) => saveDraftObjective(ctx, access(ctx), args),
});

/**
 * Starts the exact revision the person reviewed. A stale revision is refused, the plan is re-checked against the
 * records now, the starting point is read, and the first check runs at once. Starting twice is harmless.
 */
export const start = managerMutation({
  args: { objectiveId: v.id("objectives"), revision: v.number() },
  handler: async (ctx, args) => startObjective(ctx, access(ctx), args),
});

export const pause = managerMutation({
  args: { objectiveId: v.id("objectives"), note: v.optional(v.string()) },
  handler: async (ctx, args) => pauseObjective(ctx, access(ctx), args),
});

export const resume = managerMutation({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => resumeObjective(ctx, access(ctx), args),
});

/** Stops the objective. It cancels no booking, subscription, hiring process or employment. */
export const cancel = managerMutation({
  args: { objectiveId: v.id("objectives"), note: v.optional(v.string()) },
  handler: async (ctx, args) => cancelObjective(ctx, access(ctx), args),
});

/**
 * Changes the target, date or scope. Without `confirm` it only returns what would change. Confirmed, it saves a new
 * revision; work started for the old one is refused at its next step. A lower target is allowed only as an explicit
 * change by a person, logged with the reason; it is never made by Selestial.
 */
export const revise = managerMutation({
  args: {
    objectiveId: v.id("objectives"),
    revision: v.number(),
    change: changeValidator,
    reason: v.string(),
    confirm: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => reviseObjective(ctx, access(ctx), args),
});

// ── Workers ───────────────────────────────────────────────────────────────────────────────────────

export const evaluateNow = internalMutation({
  args: { objectiveId: v.id("objectives"), reason: v.string() },
  handler: async (ctx, args) => evaluate(ctx, args.objectiveId, args.reason),
});

/** The reconciliation sweep: active objectives whose check is due, in a bounded batch. Missed events are caught here. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("objectives")
      .withIndex("by_state_next", (q) => q.eq("state", "active").gte("nextCheckAt", 0).lte("nextCheckAt", now))
      .take(100);
    for (const objective of due) await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "sweep" });
    return { scheduled: due.length };
  },
});
