/**
 * Objectives: tell the team what to accomplish, see how close it is, what happens next and whether you're needed
 * (docs/objectives/ledger.md). Owners and Managers draft, start, change, pause and stop them (owner decision D8);
 * the Owner switches objectives on for the company. Starting one never changes a permission or a business setting:
 * agent work still goes through each agent's gate, levels and approvals.
 */
import { composeValidator, reportWords } from "./lib/objectives/compose";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import type { Access } from "./agents/chat/start";
import { managerMutation, managerQuery, ownerMutation, staffMutation, staffQuery, type MemberAccess } from "./lib/builders";
import { entitlementsOf } from "./lib/billing/entitlements";
import { AGENT_PROFILES } from "./lib/departments";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { cancelObjective, objectiveHref, pauseObjective, resumeObjective, resumeWhenDue, reviseObjective, saveDraftObjective, startObjective } from "./lib/objectives/actions";
import { deadlineWords } from "./lib/objectives/dates";
import { amountOf, dailyRunCap, evaluate, readRecruiter, runsToday } from "./lib/objectives/engine";
import { objectiveSettings, objectivesOff, objectivesPaused } from "./lib/objectives/guard";
import { HEALTH_WORDS, RESULT_WORDS, STATE_WORDS } from "./lib/objectives/lifecycle";
import { planFor, requestFromRevision, type ObjectiveRequest, composedPlanFor } from "./lib/objectives/plan";
import { RECRUITER_KIND } from "./lib/objectives/recruiter";
import { leadAgent } from "./lib/objectives/schema";
import { explainWhy } from "./lib/objectives/reassess";
import { SALES_KIND } from "./lib/objectives/sales";
import { campaignBookings, MARKETING_KIND } from "./lib/objectives/marketing";
import { PROSPECTOR_KIND, walkthroughsSince } from "./lib/objectives/prospector";
import { HIDDEN_WORDS, maskMoney, seesAmounts, shareOf, SHARE_UNIT } from "./lib/objectives/visibility";
import type { Role } from "./lib/roles";
import { changeValidator, requestValidator } from "./lib/objectives/validators";
import { optionalText } from "./lib/text";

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
    const enabled = settings?.enabled ?? true;
    return { enabled, stopped: settings?.stopped ?? false, off, canStop: ctx.role === "owner" && enabled };
  },
});

/**
 * Up to four starters for Today and agent pages, from what the company has now: only kinds its plan can run, and only
 * when the records give them something real to aim at (an open hiring role). Selecting one fills an editable
 * request; nothing is sent. `via` says where the request goes: Company Chat, or Recruiter's own chat on the Recruiter
 * plan, where Company Chat isn't included (owner decision D9).
 */
export const starters = managerQuery({
  args: {},
  handler: async (ctx) => {
    const off = await objectivesOff(ctx, ctx.companyId);
    const via = entitlementsOf(ctx.company).recruiterOnly ? ("recruiter" as const) : ("chat" as const);
    if (off) return { available: false, via, starters: [] as { label: string; text: string }[], firstRequest: null };
    const open = await ctx.db
      .query("hiringNeeds")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
      .take(4);
    const list = open.slice(0, 3).map((need) => {
      const n = Math.max(1, Math.min(need.openings, 10));
      return { label: `Get ${n} ${need.title.toLowerCase()}${n === 1 ? "" : "s"} ready`, text: `Get ${n} new ${need.title.toLowerCase()}${n === 1 ? "" : "s"} ready for work in ${need.location} within 21 days.` };
    });
    if (!list.length) list.push({ label: "Hire cleaners", text: "I need new cleaners ready for work within 30 days." });
    // What the owner said in setup they want accomplished first: offered back, editable, until the company has any
    // objective. Once one exists it is no longer a first request, so it can never lead to a second draft.
    const setup = await ctx.db
      .query("companySetups")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .first();
    const any = setup?.firstRequest
      ? await ctx.db
          .query("objectives")
          .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
          .first()
      : null;
    return { available: true, via, starters: list.slice(0, 4), firstRequest: setup?.firstRequest && !any ? setup.firstRequest : null };
  },
});

/** The plan card for a request, from the records now. Writes nothing and sends nothing. */
export const preview = managerQuery({
  args: { request: requestValidator, compose: v.optional(composeValidator) },
  handler: async (ctx, args) => composedPlanFor(ctx, access(ctx), args.request as ObjectiveRequest, args.compose, Date.now()),
});

/** One objective as a list row, for this person: amounts only for those who may see them (lib/objectives/visibility). */
function rowOf(objective: Doc<"objectives">, role: Role) {
  const lead = leadAgent(objective.kind);
  const agents = lead && lead in AGENT_PROFILES ? [lead] : [];
  const sees = seesAmounts(objective, role);
  const words = (text: string) => (sees ? text : maskMoney(text));
  return {
    id: objective._id,
    href: href(objective._id),
    title: words(objective.title),
    kind: objective.kind,
    state: objective.state,
    stateWords: STATE_WORDS[objective.state],
    health: objective.health,
    healthWords: objective.state === "closed" && objective.result ? RESULT_WORDS[objective.result] : HEALTH_WORDS[objective.health],
    result: objective.result ?? null,
    actual: sees ? objective.actual : shareOf(objective.actual, objective.target),
    target: sees ? objective.target : 100,
    unit: sees ? objective.metric.unit : SHARE_UNIT,
    amountsHidden: !sees,
    deadlineAt: objective.deadlineAt ?? null,
    deadlineWords: objective.deadlineAt ? deadlineWords(objective.deadlineAt, objective.timezone) : null,
    measuredAt: objective.measuredAt ?? null,
    standing: objective.standing ?? null,
    agents,
    blocker: objective.blocker ? { ...objective.blocker, words: words(objective.blocker.words) } : null,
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
    const out = rows.map((row) => rowOf(row, ctx.role));
    if (!args.state) out.sort((a, b) => (a.blocker ? -1 : 0) - (b.blocker ? -1 : 0) || (ORDER[a.health] ?? 9) - (ORDER[b.health] ?? 9) || b.updatedAt - a.updatedAt);
    return out.slice(0, take);
  },
});

/**
 * The plan card for an objective's current revision, re-read from the records now: what a person reviews before
 * starting it, and what chat's card shows. Writes nothing.
 */
export const plan = managerQuery({
  args: { objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    const objective = await owned(ctx, args.objectiveId);
    const revision = await ctx.db
      .query("objectiveRevisions")
      .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objective._id).eq("revision", objective.revision))
      .unique();
    if (!revision) notFound();
    const result = await planFor(ctx, access(ctx), requestFromRevision(revision), Date.now(), objective._id);
    // A money objective's plan card is the Owner's: it is built from the amounts.
    if (!seesAmounts(objective, ctx.role)) return { objective: rowOf(objective, ctx.role), revision: objective.revision, result: { ok: false as const, why: HIDDEN_WORDS } };
    return { objective: rowOf(objective, ctx.role), revision: objective.revision, result };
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
      const said = recent[0]?.result?.slice(0, 400) ?? null;
      // Where this step stands in the plan's order (lib/objectives/order.ts), as the engine last decided it.
      const order = current
        ? await ctx.db
            .query("objectiveStepStates")
            .withIndex("by_objective_revision_key", (q) => q.eq("objectiveId", objective._id).eq("revision", current.revision).eq("key", step.key))
            .unique()
        : null;
      const why = order ? (seesAmounts(objective, ctx.role) ? order.why : maskMoney(order.why)) : null;
      runs.push({
        step: step.key,
        agent: step.agent,
        words: step.words,
        dependsOn: step.dependsOn,
        conditional: (step.startWhen?.length ?? 0) > 0,
        order: order ? { state: order.state, why, since: order.since, completedAt: order.completedAt ?? null } : null,
        last: recent[0] ? { id: recent[0]._id, status: recent[0].status, at: recent[0].finishedAt ?? recent[0].createdAt, result: said && !seesAmounts(objective, ctx.role) ? maskMoney(said) : said } : null,
      });
    }
    const pipeline = current && objective.kind === RECRUITER_KIND && objective.state !== "closed" ? await pipelineOf(ctx, current) : null;
    const stages = objective.state === "closed" ? null : await stagesOf(ctx, objective, evidence, seesAmounts(objective, ctx.role));
    const usage = [];
    for (const step of current?.steps ?? []) {
      const used = await ctx.db
        .query("objectiveEvents")
        .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).gte("dedupKey", `dispatch:${current!.revision}:${step.key}:`).lt("dedupKey", `dispatch:${current!.revision}:${step.key};`))
        .take(step.maxRuns + 1);
      usage.push({ step: step.key, agent: step.agent, runs: used.length, maxRuns: step.maxRuns });
    }
    const sees = seesAmounts(objective, ctx.role);
    const words = (text: string) => (sees ? text : maskMoney(text));
    return {
      ...rowOf(objective, ctx.role),
      request: words(objective.request),
      type: objective.type,
      timezone: objective.timezone,
      createdAt: objective.createdAt,
      closedAt: objective.closedAt ?? null,
      nextCheckAt: objective.nextCheckAt ?? null,
      // The update the person asked for, and when the next one comes (lib/objectives/compose.ts).
      report: objective.report && objective.state === "active" ? { words: reportWords(objective.report), nextAt: objective.report.nextAt } : null,
      resumeAt: objective.state === "paused" ? (objective.resumeAt ?? null) : null,
      baseline: objective.baseline && sees ? { value: objective.baseline.value, at: objective.baseline.at } : null,
      activated: objective.activated ? { revision: objective.activated.revision, at: objective.activated.at } : null,
      revision: objective.revision,
      plan: current ? { scope: current.scope, steps: current.steps, withYou: current.withYou, target: sees ? current.target : 100, deadlineAt: current.deadlineAt ?? null } : null,
      revisions: revisions.map((row) => ({ revision: row.revision, target: sees ? row.target : null, deadlineAt: row.deadlineAt ?? null, reason: words(row.reason), createdAt: row.createdAt })),
      steps: runs,
      pipeline,
      stages,
      // "Why is it here?": plain lines from the record (lib/objectives/reassess.ts). Reading it changes nothing.
      why: explainWhy({
        type: objective.type,
        state: objective.state,
        health: objective.health,
        actual: objective.actual,
        target: objective.target,
        startedAt: objective.activated?.at,
        deadlineAt: objective.deadlineAt,
        now: Date.now(),
        amount: (value) => amountOf(objective, value),
        standing: objective.standing,
        blocker: objective.blocker?.words,
        recent: activity.slice(0, 20).map((row) => ({ type: row.type, words: row.words })),
        recommendation: objective.recommendation?.revision === objective.revision ? objective.recommendation.words : undefined,
      }).map(words),
      recommendation:
        objective.recommendation && objective.recommendation.revision === objective.revision && objective.state === "active"
          ? { words: words(objective.recommendation.words), change: sees ? (objective.recommendation.change ?? null) : null }
          : null,
      usage,
      evidence: evidence.map((row) => ({ id: row._id, role: row.role, words: words(row.words), active: row.active, met: objective.metric.unit === "%" ? row.value === 1 : null, source: row.source, via: row.via ?? null, eventAt: row.eventAt, correction: row.correction ? { at: row.correction.at, words: words(row.correction.words) } : null })),
      activity: activity.slice(0, 30).map((row) => ({ id: row._id, at: row.at, type: row.type, words: words(row.words), actor: row.actor.kind === "agent" ? row.actor.agent : row.actor.kind, ref: row.ref ?? null })),
      activityCursor: activity.length > 30 ? activity[29].at : null,
    };
  },
});

/** Acquisition's stages, kept apart: Marketing's ready, live and booked; Prospector's handed off and booked. Counts only. */
async function stagesOf(ctx: QueryCtx & MemberAccess, objective: Doc<"objectives">, evidence: Doc<"objectiveEvidence">[], sees: boolean): Promise<{ label: string; value: number; unit?: string }[] | null> {
  const since = objective.activated?.at ?? Date.now();
  // Sales: what came in and what went out, measured once from the plans; the net is the progress above. Owner only.
  if (objective.kind === SALES_KIND && objective.activated && sees) {
    const live = evidence.filter((row) => row.active && row.role === "counted");
    return [
      { label: "Gained a month", value: live.filter((row) => row.value > 0).reduce((sum, row) => sum + row.value, 0), unit: "cents" },
      { label: "Lost a month", value: Math.abs(live.filter((row) => row.value < 0).reduce((sum, row) => sum + row.value, 0)), unit: "cents" },
    ];
  }
  if (objective.kind === MARKETING_KIND) {
    const { stages } = await campaignBookings(ctx, ctx.companyId, since);
    return [
      { label: "Ready for you to launch", value: stages.ready },
      { label: "Live", value: stages.live },
      { label: "Booked", value: objective.actual },
    ];
  }
  if (objective.kind === PROSPECTOR_KIND) {
    const { handedOff } = await walkthroughsSince(ctx, ctx.companyId, since);
    return [
      { label: "Handed to Sales", value: handedOff },
      { label: "Walkthroughs booked", value: objective.actual },
    ];
  }
  return null;
}

/** The hiring funnel for the detail page: ready in scope, onboarding in scope, starting point. Counts only. */
async function pipelineOf(ctx: QueryCtx & MemberAccess, revision: Doc<"objectiveRevisions">) {
  if (revision.scope.kind !== RECRUITER_KIND) return null;
  // Read through the same measure as the engine; a query can't write, so it reads without reconciling.
  const m = await readRecruiter(ctx, ctx.company, revision.scope, Date.now());
  return { readyInScope: m.readyInScope.length, onboardingInScope: m.pipeline.length, readyOutOfScope: m.outOfScope.length };
}

// ── Writes ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Rollout (owner decision D11, revised 13 December 2026): objectives are on for every company, and nothing starts
 * without a person's press. This is Selestial staff's off switch for one company: it halts objective-owned work and
 * new starts, and nothing else. Switching it back on resumes nothing by itself beyond what was active.
 */
export const setAvailability = staffMutation({
  args: { companyId: v.id("companies"), enabled: v.boolean(), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = optionalText(args.note, "The note", 300);
    const now = Date.now();
    const changed = { enabled: args.enabled, updatedAt: now, changedAt: now, changedBy: ctx.staff._id, note };
    const row = await objectiveSettings(ctx, args.companyId);
    if (row) await ctx.db.patch(row._id, changed);
    else await ctx.db.insert("objectiveSettings", { companyId: args.companyId, stopped: false, ...changed });
    await recordEvent(ctx, { companyId: company._id, type: args.enabled ? "objectives.enabled" : "objectives.disabled", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id, ...(note ? { note } : {}) } });
    return { enabled: args.enabled };
  },
});

/** Objectives for one company, for the staff console: on or off, who switched it and why, the Owner's stop, and what is under way. */
export const staffStatus = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const row = await objectiveSettings(ctx, args.companyId);
    const by = row?.changedBy ? await ctx.db.get(row.changedBy) : null;
    const active = await ctx.db
      .query("objectives")
      .withIndex("by_company_state_updated", (q) => q.eq("companyId", args.companyId).eq("state", "active"))
      .take(51);
    // Health for staff (phase 7): what's running by kind, runs against the daily cap, and checks running late
    // (an active objective whose check is more than 30 minutes overdue means the sweep isn't keeping up).
    const now = Date.now();
    const paused = await ctx.db
      .query("objectives")
      .withIndex("by_company_state_updated", (q) => q.eq("companyId", args.companyId).eq("state", "paused"))
      .take(51);
    const byKind: Record<string, number> = {};
    for (const row of active) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
    const cap = dailyRunCap();
    return {
      enabled: row?.enabled ?? true,
      stopped: row?.stopped ?? false,
      paused: objectivesPaused(),
      changedAt: row?.changedAt ?? null,
      by: by?.name ?? null,
      note: row?.note ?? null,
      active: active.length,
      health: {
        byKind: Object.entries(byKind).map(([kind, count]) => ({ kind, count })),
        pausedCount: paused.length,
        runsToday: await runsToday(ctx, args.companyId, now, cap),
        dailyCap: cap,
        lateChecks: active.filter((row) => row.nextCheckAt !== undefined && row.nextCheckAt < now - 30 * 60 * 1000).length,
        blocked: active.filter((row) => row.health === "blocked").length,
      },
    };
  },
});

/** The Owner's stop: halts objective-owned agent work and new starts, without touching any other agent work. */
export const setStopped = ownerMutation({
  args: { stopped: v.boolean() },
  handler: async (ctx, args) => {
    const row = await objectiveSettings(ctx, ctx.companyId);
    if (row && !row.enabled) throw userError("Selestial has turned objectives off for this company.");
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { stopped: args.stopped, updatedAt: now, updatedBy: ctx.member._id });
    else await ctx.db.insert("objectiveSettings", { companyId: ctx.companyId, enabled: true, stopped: args.stopped, updatedAt: now, updatedBy: ctx.member._id });
    return { stopped: args.stopped };
  },
});

/** Saves the plan as a draft. Nothing runs. The same request key returns the same draft. */
export const saveDraft = managerMutation({
  args: { request: requestValidator, requestKey: v.optional(v.string()), compose: v.optional(composeValidator) },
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
  args: { objectiveId: v.id("objectives"), note: v.optional(v.string()), until: v.optional(v.string()) },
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
  args: { objectiveId: v.id("objectives"), reason: v.string(), expectedAt: v.optional(v.number()) },
  handler: async (ctx, args) => evaluate(ctx, args.objectiveId, args.reason, args.expectedAt),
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
    // Paused until a date: resumed when the date comes (lib/objectives/actions.ts resumeWhenDue).
    const resuming = await ctx.db
      .query("objectives")
      .withIndex("by_state_next", (q) => q.eq("state", "paused").gte("nextCheckAt", 0).lte("nextCheckAt", now))
      .take(100);
    for (const objective of resuming) await resumeWhenDue(ctx, objective, now);
    return { scheduled: due.length };
  },
});
