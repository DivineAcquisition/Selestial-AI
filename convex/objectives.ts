/**
 * Objectives: tell the team what to accomplish, see how close it is, what happens next and whether you're needed
 * (docs/objectives/ledger.md). Owners and Managers draft, start, change, pause and stop them (owner decision D8);
 * the Owner switches objectives on for the company. Starting one never changes a permission or a business setting:
 * agent work still goes through each agent's gate, levels and approvals.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import type { Access } from "./agents/chat/start";
import { managerMutation, managerQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { deadlineWords } from "./lib/objectives/dates";
import { close, currentRevision, evaluate, logEvent, readRecruiter } from "./lib/objectives/engine";
import { objectiveSettings, objectivesOff } from "./lib/objectives/guard";
import { HEALTH_WORDS, mayMove, RESULT_WORDS, STATE_WORDS } from "./lib/objectives/lifecycle";
import { planFor, type ObjectiveRequest, type PlanCard } from "./lib/objectives/plan";
import { RECRUITER_KIND } from "./lib/objectives/recruiter";
import { AGENT_PROFILES } from "./lib/departments";

const requestValidator = v.object({
  kind: v.literal(RECRUITER_KIND),
  target: v.number(),
  deadline: v.union(v.object({ kind: v.literal("days"), days: v.number() }), v.object({ kind: v.literal("date"), date: v.string() })),
  needId: v.optional(v.id("hiringNeeds")),
  zips: v.optional(v.array(v.string())),
  minWeekdays: v.optional(v.number()),
  request: v.optional(v.string()),
});

const access = (ctx: MemberAccess): Access => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.companyId });
const href = (id: Id<"objectives">) => `/app/objectives/${id}`;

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

async function insertRevision(ctx: MutationCtx, objective: Pick<Doc<"objectives">, "_id" | "companyId">, revision: number, card: PlanCard, reason: string, by: Id<"members">) {
  await ctx.db.insert("objectiveRevisions", {
    companyId: objective.companyId,
    objectiveId: objective._id,
    revision,
    scope: card.scope,
    target: card.target,
    ...(card.deadline ? { deadlineAt: card.deadline.at } : {}),
    steps: card.steps,
    withYou: card.withYou,
    reason,
    createdBy: by,
    createdAt: Date.now(),
  });
}

/** Saves the plan as a draft. Nothing runs. The same request key returns the same draft. */
export const saveDraft = managerMutation({
  args: { request: requestValidator, requestKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const key = args.requestKey?.slice(0, 80);
    if (key) {
      const seen = await ctx.db
        .query("objectives")
        .withIndex("by_company_request", (q) => q.eq("companyId", ctx.companyId).eq("requestKey", key))
        .first();
      if (seen) return { objectiveId: seen._id, href: href(seen._id), revision: seen.revision, duplicate: true };
    }
    const plan = await planFor(ctx, access(ctx), args.request as ObjectiveRequest, Date.now());
    if (!plan.ok) throw userError(plan.why);
    const card = plan.card;
    const now = Date.now();
    const objectiveId = await ctx.db.insert("objectives", {
      companyId: ctx.companyId,
      kind: card.kind,
      type: card.type,
      title: card.title.slice(0, 160),
      request: (args.request.request ?? card.title).slice(0, 1000),
      createdBy: ctx.member._id,
      ownerId: ctx.member._id,
      timezone: ctx.company.timezone,
      state: "draft",
      health: "insufficient_data",
      metric: card.metric,
      revision: 1,
      target: card.target,
      actual: 0,
      ...(card.deadline ? { deadlineAt: card.deadline.at } : {}),
      ...(key ? { requestKey: key } : {}),
      createdAt: now,
      updatedAt: now,
    });
    const objective = (await ctx.db.get(objectiveId))!;
    await insertRevision(ctx, objective, 1, card, "First plan.", ctx.member._id);
    await logEvent(ctx, objective, { type: "drafted", words: "Plan saved as a draft. Nothing runs until it's started.", actor: { kind: "member", memberId: ctx.member._id }, dedupKey: "drafted" });
    return { objectiveId, href: href(objectiveId), revision: 1, duplicate: false };
  },
});

/**
 * Starts the exact revision the person reviewed. A stale revision is refused, the plan is re-checked against the
 * records now, the starting point is read, and the first check runs at once. Starting twice is harmless.
 */
export const start = managerMutation({
  args: { objectiveId: v.id("objectives"), revision: v.number() },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    if (objective.state === "active" && objective.activated?.revision === args.revision) return { ok: true as const, already: true };
    if (objective.revision !== args.revision) throw userError("The plan changed since you reviewed it. Review the new version before starting.");
    if (!mayMove(objective.state, "active") || objective.state === "paused") throw userError(objective.state === "paused" ? "Resume it instead." : "This objective can't be started again.");
    const revision = await currentRevision(ctx, objective);
    if (!revision) notFound();
    // Re-check everything the card said, against the records now.
    const plan = await planFor(ctx, access(ctx), { kind: RECRUITER_KIND, target: revision.target, deadline: { kind: "at", at: revision.deadlineAt ?? 0 }, needId: revision.scope.needId, zips: revision.scope.zips, minWeekdays: revision.scope.minWeekdays }, Date.now());
    if (!plan.ok) throw userError(plan.why);
    const blocking = plan.card.needs.filter((need) => need.kind !== "question");
    if (blocking.length) throw userError(blocking[0].words);
    const now = Date.now();
    if (revision.deadlineAt !== undefined && revision.deadlineAt <= now) throw userError("The deadline has passed. Change the date before starting.");
    const m = await readRecruiter(ctx, ctx.company, revision.scope, now);
    const baselineIds = m.readyInScope.map((fact) => fact.id);
    await ctx.db.patch(objective._id, {
      state: "active",
      activated: { revision: revision.revision, by: ctx.member._id, at: now },
      baseline: { value: baselineIds.length, at: now, ids: baselineIds },
      actual: 0,
      health: "insufficient_data",
      nextCheckAt: now,
      updatedAt: now,
    });
    await logEvent(ctx, objective, {
      type: "started",
      words: `Started by ${ctx.member.name || "a manager"}. Starting point: ${baselineIds.length} ready ${baselineIds.length === 1 ? "cleaner" : "cleaners"} in scope.`,
      actor: { kind: "member", memberId: ctx.member._id },
      dedupKey: `started:${revision.revision}`,
    });
    await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "started" });
    return { ok: true as const, already: false };
  },
});

export const pause = managerMutation({
  args: { objectiveId: v.id("objectives"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    if (objective.state === "paused") return { ok: true };
    if (!mayMove(objective.state, "paused")) throw userError("Only an active objective can be paused.");
    await ctx.db.patch(objective._id, { state: "paused", nextCheckAt: undefined, updatedAt: Date.now() });
    await logEvent(ctx, objective, { type: "paused", words: `Paused${args.note ? `: ${args.note.slice(0, 200)}` : ""}. Agent work for it stops at its next step; anything already sent stays sent.`, actor: { kind: "member", memberId: ctx.member._id } });
    return { ok: true };
  },
});

export const resume = managerMutation({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    if (objective.state === "active") return { ok: true };
    if (objective.state !== "paused") throw userError("Only a paused objective can be resumed.");
    const off = await objectivesOff(ctx, ctx.companyId);
    if (off) throw userError(off);
    const now = Date.now();
    await ctx.db.patch(objective._id, { state: "active", nextCheckAt: now, updatedAt: now });
    await logEvent(ctx, objective, { type: "resumed", words: "Resumed.", actor: { kind: "member", memberId: ctx.member._id } });
    await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "resumed" });
    return { ok: true };
  },
});

/** Stops the objective. It cancels no booking, subscription, hiring process or employment. */
export const cancel = managerMutation({
  args: { objectiveId: v.id("objectives"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    if (objective.state === "closed") return { ok: true };
    await close(ctx, objective, "cancelled", `Stopped by ${ctx.member.name || "a manager"}${args.note ? `: ${args.note.slice(0, 200)}` : ""}. Applicants, cleaners and anything already sent are unchanged.`, { kind: "member", memberId: ctx.member._id });
    return { ok: true };
  },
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
    change: v.object({
      target: v.optional(v.number()),
      deadline: v.optional(v.union(v.object({ kind: v.literal("days"), days: v.number() }), v.object({ kind: v.literal("date"), date: v.string() }))),
      zips: v.optional(v.array(v.string())),
      minWeekdays: v.optional(v.number()),
    }),
    reason: v.string(),
    confirm: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    if (objective.state === "closed") throw userError("This objective has ended. Start a new one instead.");
    if (objective.revision !== args.revision) throw userError("The plan changed since you looked. Review the latest version.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why it's changing.");
    const current = (await currentRevision(ctx, objective))!;
    const plan = await planFor(
      ctx,
      access(ctx),
      {
        kind: RECRUITER_KIND,
        target: args.change.target ?? current.target,
        deadline: args.change.deadline ?? { kind: "at", at: current.deadlineAt ?? 0 },
        needId: current.scope.needId,
        zips: args.change.zips ?? current.scope.zips,
        minWeekdays: args.change.minWeekdays ?? current.scope.minWeekdays,
      },
      Date.now(),
    );
    if (!plan.ok) throw userError(plan.why);
    const card = plan.card;
    const changes: string[] = [];
    if (card.target !== current.target) changes.push(`Target ${current.target} → ${card.target}${card.target < current.target ? " (lower)" : ""}`);
    if ((card.deadline?.at ?? null) !== (current.deadlineAt ?? null)) changes.push(`Deadline → ${card.deadline?.words ?? "none"}`);
    if (card.scope.zips.join(",") !== current.scope.zips.join(",")) changes.push(`Area → ${card.scope.zips.length} ZIP codes`);
    if (card.scope.minWeekdays !== current.scope.minWeekdays) changes.push(`Availability → at least ${card.scope.minWeekdays} weekdays`);
    if (!changes.length) return { confirmed: false, changes, effects: ["Nothing would change."] };
    const effects =
      objective.state === "active"
        ? ["Work under way for the old plan stops at its next step.", "The next round follows the new plan.", "Your starting point and history are kept."]
        : ["The draft is updated. Nothing runs until it's started."];
    if (!args.confirm) return { confirmed: false, changes, effects };
    const next = objective.revision + 1;
    await insertRevision(ctx, objective, next, card, reason.slice(0, 300), ctx.member._id);
    const now = Date.now();
    await ctx.db.patch(objective._id, {
      revision: next,
      target: card.target,
      deadlineAt: card.deadline?.at,
      title: card.title.slice(0, 160),
      ...(objective.state !== "draft" ? { activated: { revision: next, by: ctx.member._id, at: objective.activated?.at ?? now } } : {}),
      updatedAt: now,
      nextCheckAt: objective.state === "active" ? now : objective.nextCheckAt,
    });
    await logEvent(ctx, { ...objective, revision: next }, { type: "revised", words: `${changes.join("; ")}. Why: ${reason.slice(0, 200)}`, actor: { kind: "member", memberId: ctx.member._id } });
    if (objective.state === "active") await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "revised" });
    return { confirmed: true, changes, effects, revision: next };
  },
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
