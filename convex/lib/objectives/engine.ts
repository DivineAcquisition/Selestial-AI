/**
 * The objective engine's mutations-side helpers: the activity log, reconciling evidence from the records, judging
 * health, waking the agent step that is due, and closing at the target or the deadline. Called from
 * convex/objectives.ts (people) and its internal workers (scheduled checks and events). Every write here is
 * idempotent: logged facts carry a dedup key, evidence is one row per business fact, and runs are started through
 * the runtime's own dedup key, so a retried or doubled worker changes nothing twice.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { enqueueAgentRun } from "../../agents/runtime/runs";
import { noticeInApp, type NoticeKind } from "../activation/notices";
import { notifyMembers } from "../notify/route";
import { isManager } from "../roles";
import { deadlineWords, DAY_MS } from "./dates";
import { objectivesOff } from "./guard";
import { healthOf, resultAtDeadline } from "./lifecycle";
import { checksBetween, DISPATCH_KIND, levelOf, MIN_CHECKS, nextCheckpoint, openShortage, standardHealth, uncoveredSoon } from "./dispatch";
import { cleanerFacts, measure, newlyReady, RECRUITER_KIND } from "./recruiter";
import { AGENT_PROFILES } from "../departments";
import { candidates, inactiveCohort, judge, RETENTION_KIND } from "./retention";
import { decodeBaseline, dollars, encodeBaseline, movements, recurringValues, SALES_KIND } from "./sales";
import type { Result } from "./schema";

const HOUR = 60 * 60 * 1000;
export const LEASE_MS = 2 * 60 * 1000;
/** The longest an active objective goes without being re-read from the records. */
export const CHECK_EVERY_MS = 6 * HOUR;

type Actor = Doc<"objectiveEvents">["actor"];
const SYSTEM: Actor = { kind: "system" };

export async function logEvent(
  ctx: MutationCtx,
  objective: Pick<Doc<"objectives">, "_id" | "companyId" | "revision">,
  input: { type: string; words: string; actor?: Actor; ref?: { table: string; id: string }; dedupKey?: string; at?: number },
): Promise<boolean> {
  if (input.dedupKey) {
    const seen = await ctx.db
      .query("objectiveEvents")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).eq("dedupKey", input.dedupKey))
      .first();
    if (seen) return false;
  }
  await ctx.db.insert("objectiveEvents", {
    companyId: objective.companyId,
    objectiveId: objective._id,
    at: input.at ?? Date.now(),
    actor: input.actor ?? SYSTEM,
    type: input.type,
    words: input.words.slice(0, 500),
    revision: objective.revision,
    ...(input.ref ? { ref: input.ref } : {}),
    ...(input.dedupKey ? { dedupKey: input.dedupKey } : {}),
  });
  return true;
}

/**
 * Tells Owners and Managers what matters, in the existing notification center: a first verified result, a decision
 * that is theirs, a blocker, and how it ended. Never an internal step. One notice per fact and person.
 */
export async function notify(ctx: MutationCtx, objective: Pick<Doc<"objectives">, "_id" | "companyId" | "title" | "kind">, input: { kind: NoticeKind; headline: string; summary: string; key: string }): Promise<void> {
  const agent = objective.kind.split(".")[0] as Doc<"agentRuns">["agent"];
  await noticeInApp(ctx, {
    companyId: objective.companyId,
    kind: input.kind,
    agent,
    headline: input.headline,
    summary: input.summary,
    target: { table: "objectives", id: objective._id, label: objective.title, href: `/app/objectives/${objective._id}` },
    key: `objective:${objective._id}:${input.key}`,
  });
  // Material facts also go out under each person's own email and text preferences (convex/lib/notify): a decision or
  // blocker that is theirs, the first verified result, and the end. The in-app notice above is always kept.
  const event = input.kind === "needs_information" ? ("objective_attention" as const) : input.kind === "first_result" || input.kind === "task_completed" ? ("objective_result" as const) : null;
  if (event) await notifyMembers(ctx, { companyId: objective.companyId, event, ref: objective._id, key: `objective:${objective._id}:${input.key}` });
}

export async function currentRevision(ctx: MutationCtx, objective: Pick<Doc<"objectives">, "_id" | "revision">): Promise<Doc<"objectiveRevisions"> | null> {
  return ctx.db
    .query("objectiveRevisions")
    .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objective._id).eq("revision", objective.revision))
    .unique();
}

/** Ready cleaners in scope, read from the records now. Used for the baseline and every check. */
export async function readRecruiter(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, scope: { zips: string[]; minWeekdays: number }, now: number) {
  const facts = await cleanerFacts(ctx, company, now);
  return measure(facts, { zips: scope.zips, minWeekdays: scope.minWeekdays });
}

/**
 * Brings the evidence in line with the records: every newly ready cleaner in scope has one active counted row; a
 * counted cleaner no longer ready (or no longer in scope) is reconciled out with the reason. Returns the count.
 */
export async function reconcileRecruiter(ctx: MutationCtx, objective: Doc<"objectives">, company: Doc<"companies">, revision: Doc<"objectiveRevisions">, now: number): Promise<number> {
  if (revision.scope.kind !== RECRUITER_KIND) return 0;
  const m = await readRecruiter(ctx, company, revision.scope, now);
  const fresh = newlyReady(m, objective.baseline?.ids ?? []);
  const freshIds = new Set(fresh.map((fact) => fact.id));
  const rows = await ctx.db
    .query("objectiveEvidence")
    .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
    .take(1000);
  const byKey = new Map(rows.map((row) => [row.dedupKey, row]));
  for (const fact of fresh) {
    const key = `cleaner:${fact.id}`;
    const row = byKey.get(key);
    const via = fact.viaRecruiter ? "Recruiter hiring" : "Added by a person";
    if (!row) {
      await ctx.db.insert("objectiveEvidence", {
        companyId: objective.companyId,
        objectiveId: objective._id,
        dedupKey: key,
        source: { table: "cleaners", id: fact.id },
        role: "counted",
        words: `${fact.name} is ready for assignments.`,
        value: 1,
        eventAt: fact.changedAt && fact.changedAt >= (objective.activated?.at ?? 0) ? fact.changedAt : now,
        observedAt: now,
        active: true,
        via,
      });
      await logEvent(ctx, objective, { type: "milestone", words: `${fact.name} is ready for assignments (${via.toLowerCase()}).`, ref: { table: "cleaners", id: fact.id }, dedupKey: `ready:${fact.id}` });
    } else if (!row.active) {
      await ctx.db.patch(row._id, { active: true, observedAt: now, correction: { at: now, words: "Ready again." } });
      await logEvent(ctx, objective, { type: "correction", words: `${fact.name} is ready again and counts again.`, ref: { table: "cleaners", id: fact.id }, dedupKey: `ready-again:${fact.id}:${now}` });
    }
  }
  for (const row of rows) {
    if (row.role !== "counted" || !row.active || freshIds.has(row.source.id)) continue;
    const stillReady = m.readyInScope.some((fact) => fact.id === row.source.id);
    const words = stillReady ? "Counted at the start instead." : "No longer ready for assignments, so it no longer counts.";
    await ctx.db.patch(row._id, { active: false, correction: { at: now, words } });
    await logEvent(ctx, objective, { type: "correction", words: `${row.words.replace(/ is ready for assignments\.$/, "")}: ${words}`, ref: row.source, dedupKey: `unready:${row.source.id}:${now}` });
  }
  return fresh.length;
}

/** The first approval waiting on a person for this objective's runs, if any. */
async function waitingApproval(ctx: MutationCtx, objective: Doc<"objectives">, agents: Doc<"agentRuns">["agent"][]): Promise<Doc<"approvals"> | null> {
  for (const agent of agents) {
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_created", (q) => q.eq("companyId", objective.companyId).eq("agent", agent))
      .order("desc")
      .take(50);
    for (const run of runs) {
      if (run.objective?.objectiveId !== objective._id || run.status !== "waiting_approval") continue;
      for (const id of run.waitingOn ?? []) {
        const approval = await ctx.db.get(id);
        if (approval?.status === "pending") return approval;
      }
    }
  }
  return null;
}

function goalFor(objective: Doc<"objectives">, revision: Doc<"objectiveRevisions">, step: Doc<"objectiveRevisions">["steps"][number], need: Doc<"hiringNeeds"> | null): string {
  const lines = [
    `You are working on an objective the company started: "${objective.title}", by ${objective.deadlineAt ? deadlineWords(objective.deadlineAt, objective.timezone) : "no set date"}.`,
    objective.metric.unit === "%" ? `The level is ${objective.actual}% against a ${objective.target}% standard.` : objective.metric.unit === "cents" ? `So far ${dollars(objective.actual)} of ${dollars(objective.target)} counted.` : `So far ${objective.actual} of ${objective.target} counted.`,
    `Your part: ${step.words}`,
  ];
  if (need) lines.push(`Work only on applicants for the role "${need.title}" (hiring need ${need._id}).`);
  if (revision.scope.kind === RECRUITER_KIND) {
    if (revision.scope.zips.length) lines.push(`Only cleaners who work in these ZIP codes count: ${revision.scope.zips.slice(0, 30).join(", ")}.`);
    lines.push(`These stay with people: ${revision.withYou.join(" ")} Never decline an applicant or send an offer. Propose anything that needs a person.`);
  } else if (revision.scope.kind === SALES_KIND) {
    lines.push("Work on open quotes, inquiries and one-time customers who might want recurring service. Use only the company's approved prices and the times customers choose; never promise a price your rules don't produce.");
    lines.push(revision.scope.allowDiscounts ? "Discounts are allowed only inside the company's own rules." : "Offer no discounts on this objective.");
    lines.push(`These stay with people: ${revision.withYou.join(" ")} Propose anything that needs a person.`);
  } else if (revision.scope.kind === RETENTION_KIND) {
    lines.push(`Reach out only to customers with no completed visit in ${revision.scope.inactiveDays} days and nothing scheduled. Leave out anyone with an open complaint or a serious concern, and follow every contact rule (consent, opt-outs, quiet hours).`);
    lines.push(revision.scope.discountCeiling > 0 ? `Any return offer stays at or below a ${revision.scope.discountCeiling}% discount.` : "Make return offers without a discount.");
    lines.push("Hand interested replies to Sales to book. Never claim a booking came from your message.");
    lines.push(`These stay with people: ${revision.withYou.join(" ")} Propose anything that needs a person.`);
  } else {
    lines.push(`Work only on scheduled visits starting within the next ${revision.scope.leadHours} hours that have no accepted cleaner. Follow Dispatch's usual eligibility, conflict and pay rules.`);
    lines.push(`These stay with people: ${revision.withYou.join(" ")} Propose anything that needs a person.`);
  }
  lines.push("Do what is useful now, then answer in two or three sentences with what you did and what is waiting on whom.");
  return lines.join("\n");
}

/** Starts the step's run for this cycle, at most once per cycle and never past its run budget. */
async function dispatchDue(ctx: MutationCtx, objective: Doc<"objectives">, revision: Doc<"objectiveRevisions">, now: number): Promise<void> {
  if (!objective.activated) return;
  const by = await ctx.db.get(objective.activated.by);
  // The person who started it must still be an active Owner or Manager of this company.
  const member = by && by.companyId === objective.companyId && by.status === "active" ? by : null;
  if (!member || !isManager(member.role)) {
    await ctx.db.patch(objective._id, { blocker: { words: "The person who started this objective no longer has access. An Owner or Manager can restart it." }, health: "blocked" });
    return;
  }
  const need = revision.scope.kind === RECRUITER_KIND && revision.scope.needId ? await ctx.db.get(revision.scope.needId) : null;
  for (const step of revision.steps) {
    const cadence = Math.max(1, step.cadenceHours) * HOUR;
    const cycle = Math.floor((now - objective.activated.at) / cadence);
    const dispatched = await ctx.db
      .query("objectiveEvents")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).gte("dedupKey", `dispatch:${revision.revision}:${step.key}:`).lt("dedupKey", `dispatch:${revision.revision}:${step.key};`))
      .take(step.maxRuns + 1);
    if (dispatched.length >= step.maxRuns) {
      // The run budget is used: say so, and let a person renew it with a revision.
      await logEvent(ctx, objective, { type: "budget", words: `${AGENT_PROFILES[step.agent].name} has used all ${step.maxRuns} runs this plan allows. Change the plan to renew it.`, dedupKey: `budget:${revision.revision}:${step.key}` });
      continue;
    }
    const key = `dispatch:${revision.revision}:${step.key}:${cycle}`;
    if (dispatched.some((row) => row.dedupKey === key)) continue;
    const started = await enqueueAgentRun(ctx, {
      companyId: objective.companyId,
      agent: step.agent,
      trigger: { kind: "schedule", name: "objective", ref: { table: "objectives", id: objective._id } },
      entityKey: `objective:${objective._id}:${step.key}`,
      dedupKey: `objective:${objective._id}:r${revision.revision}:${step.key}:c${cycle}`,
      goal: goalFor(objective, revision, step, need),
      allowedActions: step.allowedActions,
      requestedBy: { memberId: member._id, via: "selestial" },
      objective: { objectiveId: objective._id, revision: revision.revision, step: step.key },
    });
    if (started) {
      await logEvent(ctx, objective, { type: "dispatched", words: started.outcome === "merged" ? "Added the latest to work already under way." : `${AGENT_PROFILES[step.agent].name} picked up the next round of work.`, actor: { kind: "agent", agent: step.agent }, ref: { table: "agentRuns", id: started.runId }, dedupKey: key });
    } else {
      await ctx.db.patch(objective._id, { blocker: { words: `${AGENT_PROFILES[step.agent].name} can't take work right now. Check Settings → Agents.`, href: "/app/settings/agents" } });
    }
  }
}

export async function close(ctx: MutationCtx, objective: Doc<"objectives">, result: Result, words: string, actor: Actor = SYSTEM): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(objective._id, { state: "closed", result, health: result === "achieved" ? "achieved" : objective.health, closedAt: now, updatedAt: now, nextCheckAt: undefined, leaseUntil: undefined, blocker: undefined });
  await logEvent(ctx, objective, { type: "closed", words, actor, dedupKey: "closed" });
  if (actor.kind !== "member") await notify(ctx, objective, { kind: "task_completed", headline: result === "achieved" ? `Achieved: ${objective.title}` : `Ended: ${objective.title}`, summary: words, key: "closed" });
}

/**
 * What the objective started from, read from the records at the start. Recruiter: the cleaners already ready in
 * scope. Dispatch: the coverage level over the last window, as those visits stand now.
 */
export async function baselineFor(ctx: MutationCtx, company: Doc<"companies">, scope: Doc<"objectiveRevisions">["scope"], now: number): Promise<{ baseline: NonNullable<Doc<"objectives">["baseline"]>; words: string }> {
  if (scope.kind === DISPATCH_KIND) {
    const { checks } = await checksBetween(ctx, company._id, scope.leadHours, now - scope.windowDays * DAY_MS, now);
    const level = levelOf(checks);
    return {
      baseline: { value: level.level ?? 0, at: now, ids: [] },
      words: level.eligible ? `Starting point: ${level.level}% of ${level.eligible} visits in the last ${scope.windowDays} days, as they stand now.` : "No visits in the last week to compare with.",
    };
  }
  if (scope.kind === SALES_KIND) {
    const read = await recurringValues(ctx, company, now);
    return { baseline: { value: read.total, at: now, ids: encodeBaseline(read.values) }, words: `Starting point: ${dollars(read.total)} a month in recurring service.` };
  }
  if (scope.kind === RETENTION_KIND) {
    const cohort = await inactiveCohort(ctx, company._id, scope.inactiveDays, now);
    return { baseline: { value: 0, at: now, ids: cohort.members.map((row) => row.customerId) }, words: `Starting point: ${cohort.members.length} past ${cohort.members.length === 1 ? "customer" : "customers"} to win back, fixed now.` };
  }
  const m = await readRecruiter(ctx, company, scope, now);
  const ids = m.readyInScope.map((fact) => fact.id);
  return { baseline: { value: ids.length, at: now, ids }, words: `Starting point: ${ids.length} ready ${ids.length === 1 ? "cleaner" : "cleaners"} in scope.` };
}

/**
 * Dispatch's checks: each visit whose checkpoint passed since the last check is recorded once, covered or not, and the
 * level over the window is computed from those records alone, so a later recovery never changes an earlier result.
 */
async function reconcileDispatch(ctx: MutationCtx, objective: Doc<"objectives">, scope: Extract<Doc<"objectiveRevisions">["scope"], { kind: "dispatch.coverage" }>, now: number) {
  const from = objective.cursorAt ?? objective.activated?.at ?? now;
  const { checks, truncated } = await checksBetween(ctx, objective.companyId, scope.leadHours, from, now);
  for (const check of checks) {
    const key = `visit:${check.jobId}:${check.startsAt}`;
    const seen = await ctx.db
      .query("objectiveEvidence")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).eq("dedupKey", key))
      .first();
    if (seen) continue;
    const when = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: objective.timezone }).format(new Date(check.startsAt));
    await ctx.db.insert("objectiveEvidence", {
      companyId: objective.companyId,
      objectiveId: objective._id,
      dedupKey: key,
      source: { table: "jobs", id: check.jobId },
      role: check.late ? "excluded" : "counted",
      words: check.late ? `Visit ${when}: booked less than ${scope.leadHours} hours ahead.` : check.covered ? `Visit ${when}: covered ${scope.leadHours} hours ahead.` : `Visit ${when}: not covered ${scope.leadHours} hours ahead.`,
      value: check.covered ? 1 : 0,
      eventAt: check.checkpoint,
      observedAt: now,
      active: true,
    });
    if (!check.late && !check.covered) {
      await logEvent(ctx, objective, { type: "missed", words: `Visit ${when} wasn't covered ${scope.leadHours} hours ahead.`, ref: { table: "jobs", id: check.jobId }, dedupKey: `missed:${key}` });
    }
  }
  // Visits booked inside the lead time since the last check: shown as booked late, never in the percentage.
  const ahead = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", objective.companyId).gt("startsAt", now).lte("startsAt", now + scope.leadHours * 60 * 60 * 1000))
    .take(300);
  for (const job of ahead) {
    if (job.status === "cancelled" || job._creationTime <= job.startsAt - scope.leadHours * 60 * 60 * 1000 || job._creationTime < from) continue;
    const key = `visit:${job._id}:${job.startsAt}`;
    const seen = await ctx.db
      .query("objectiveEvidence")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).eq("dedupKey", key))
      .first();
    if (seen) continue;
    const when = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: objective.timezone }).format(new Date(job.startsAt));
    await ctx.db.insert("objectiveEvidence", { companyId: objective.companyId, objectiveId: objective._id, dedupKey: key, source: { table: "jobs", id: job._id }, role: "excluded", words: `Visit ${when}: booked less than ${scope.leadHours} hours ahead.`, value: 0, eventAt: job._creationTime, observedAt: now, active: true });
  }
  const windowStart = now - scope.windowDays * DAY_MS;
  const recent = await ctx.db
    .query("objectiveEvidence")
    .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id).gte("observedAt", windowStart - 7 * DAY_MS))
    .take(2000);
  const inWindow = recent.filter((row) => row.eventAt > windowStart && row.active && row.role !== "milestone");
  const level = levelOf(inWindow.map((row) => ({ covered: row.value === 1, late: row.role === "excluded" })));
  const soon = await uncoveredSoon(ctx, objective.companyId, scope.leadHours, now);
  return { level, soon, truncated };
}

/**
 * Sales: one evidence row per plan whose monthly value moved since the start, with the signed change. A row is
 * updated in place (with the correction kept) when the plan moves again, and switched off when it's back to where it
 * started. Returns the measure: the net change ("add") or the total ("reach").
 */
async function reconcileSales(ctx: MutationCtx, objective: Doc<"objectives">, company: Doc<"companies">, scope: Extract<Doc<"objectiveRevisions">["scope"], { kind: "sales.net_recurring" }>, now: number): Promise<{ actual: number; partial: boolean }> {
  const read = await recurringValues(ctx, company, now);
  const { moves, net, total } = movements(read.values, decodeBaseline(objective.baseline?.ids ?? []), dollars);
  const rows = await ctx.db
    .query("objectiveEvidence")
    .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
    .take(5000);
  const byKey = new Map(rows.map((row) => [row.dedupKey, row]));
  const moved = new Set<string>();
  for (const move of moves) {
    const key = `plan:${move.planId}`;
    moved.add(key);
    const row = byKey.get(key);
    if (!row) {
      await ctx.db.insert("objectiveEvidence", { companyId: objective.companyId, objectiveId: objective._id, dedupKey: key, source: { table: "recurringPlans", id: move.planId }, role: "counted", words: move.words, value: move.delta, eventAt: now, observedAt: now, active: true });
      if (move.delta > 0) await logEvent(ctx, objective, { type: "milestone", words: move.words, ref: { table: "recurringPlans", id: move.planId }, dedupKey: `plan:${move.planId}:${move.after}` });
      else await logEvent(ctx, objective, { type: "correction", words: move.words, ref: { table: "recurringPlans", id: move.planId }, dedupKey: `plan:${move.planId}:${move.after}` });
    } else if (row.value !== move.delta || !row.active) {
      await ctx.db.patch(row._id, { value: move.delta, words: move.words, active: true, observedAt: now, correction: { at: now, words: `Was ${dollars(row.value)}; ${move.words}` } });
      await logEvent(ctx, objective, { type: move.delta >= row.value ? "milestone" : "correction", words: move.words, ref: { table: "recurringPlans", id: move.planId }, dedupKey: `plan:${move.planId}:${move.after}` });
    }
  }
  for (const row of rows) {
    if (!row.active || moved.has(row.dedupKey) || !row.dedupKey.startsWith("plan:")) continue;
    await ctx.db.patch(row._id, { active: false, observedAt: now, correction: { at: now, words: "Back where it started, so it no longer changes the total." } });
  }
  return { actual: scope.mode === "add" ? net : total, partial: read.partial };
}

/**
 * Retention: one evidence row per booking by a cohort customer since the start, counted or excluded with the reason.
 * A booking that is cancelled later, or whose discount is changed past the ceiling, stops counting and says why.
 */
async function reconcileRetention(ctx: MutationCtx, objective: Doc<"objectives">, scope: Extract<Doc<"objectiveRevisions">["scope"], { kind: "retention.recovered_bookings" }>, now: number): Promise<{ actual: number; partial: boolean }> {
  const since = objective.activated?.at ?? now;
  const cohort = new Set(objective.baseline?.ids ?? []);
  const { rows: found, partial } = await candidates(ctx, objective.companyId, cohort, since, Math.min(now, objective.deadlineAt ?? now));
  const judged = judge(found, scope.discountCeiling, dollars);
  let actual = 0;
  for (const row of judged) {
    const key = `booking:${row.bookingId}`;
    const existing = await ctx.db
      .query("objectiveEvidence")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).eq("dedupKey", key))
      .first();
    const value = row.role === "counted" ? row.cents : 0;
    if (row.role === "counted") actual += row.cents;
    if (!existing) {
      await ctx.db.insert("objectiveEvidence", { companyId: objective.companyId, objectiveId: objective._id, dedupKey: key, source: { table: "bookings", id: row.bookingId }, role: row.role, words: row.words, value, eventAt: row.at, observedAt: now, active: true, ...(row.caseAt !== null ? { via: "Return outreach" } : {}) });
      if (row.role === "counted") await logEvent(ctx, objective, { type: "milestone", words: row.words, ref: { table: "bookings", id: row.bookingId }, dedupKey: `booked:${row.bookingId}` });
    } else if (existing.role !== row.role || existing.value !== value) {
      await ctx.db.patch(existing._id, { role: row.role, value, words: row.words, observedAt: now, correction: { at: now, words: row.words } });
      await logEvent(ctx, objective, { type: "correction", words: row.words, ref: { table: "bookings", id: row.bookingId }, dedupKey: `booking:${row.bookingId}:${row.role}:${value}` });
    }
  }
  return { actual, partial };
}

/** An amount on the objective's own unit, for people. */
export function amountOf(objective: Pick<Doc<"objectives">, "metric">, value: number): string {
  return objective.metric.unit === "cents" ? dollars(value) : objective.metric.unit === "%" ? `${value}%` : String(value);
}

/** What carries on by itself when an objective ends: nothing it touched is cancelled. */
function continuesWords(kind: Doc<"objectiveRevisions">["scope"]["kind"]): string {
  if (kind === SALES_KIND) return "Quotes and recurring service already under way carry on as they are; nothing is cancelled.";
  if (kind === RETENTION_KIND) return "Return conversations already open carry on as cases; nothing is cancelled.";
  return "Anything still in progress, like onboarding already started, continues on its own; nothing is cancelled.";
}

/**
 * One check: re-read the records, update the evidence and the count, judge health, close at the target or the
 * deadline, wake what is due and set the next check. Holds a short lease so two checks never overlap.
 */
export async function evaluate(ctx: MutationCtx, objectiveId: Id<"objectives">, reason: string, expectedAt?: number): Promise<void> {
  const now = Date.now();
  const objective = await ctx.db.get(objectiveId);
  if (!objective || objective.state !== "active") return;
  // A checkpoint wake-up superseded by a later plan of checks does nothing.
  if (expectedAt !== undefined && objective.nextCheckAt !== expectedAt) return;
  if (objective.leaseUntil !== undefined && objective.leaseUntil > now) return;
  await ctx.db.patch(objective._id, { leaseUntil: now + LEASE_MS });
  const company = await ctx.db.get(objective.companyId);
  const revision = await currentRevision(ctx, objective);
  if (!company || !revision) return void (await ctx.db.patch(objective._id, { leaseUntil: undefined }));
  const off = await objectivesOff(ctx, objective.companyId);
  const approval = off ? null : await waitingApproval(ctx, objective, revision.steps.map((step) => step.agent));
  const approvalBlocker = approval ? { words: `Waiting for your decision: ${approval.summary}`, href: "/app/approvals", ref: { table: "approvals", id: approval._id as string } } : undefined;
  const deadlinePassed = objective.deadlineAt !== undefined && now >= objective.deadlineAt;

  if (revision.scope.kind === DISPATCH_KIND) {
    const scope = revision.scope;
    const { level, soon, truncated } = await reconcileDispatch(ctx, objective, scope, now);
    const actual = level.level ?? 0;
    if (deadlinePassed) {
      await ctx.db.patch(objective._id, { actual, measuredAt: now, cursorAt: now, standing: { counted: level.covered, eligible: level.eligible, excluded: level.late, exceptions: soon.uncovered.length } });
      const result = level.level === null ? "unverified" : level.level >= objective.target ? "achieved" : "missed";
      await close(ctx, { ...objective, actual }, result, `The end date passed at ${level.level ?? "—"}% over the last ${scope.windowDays} days. Dispatch keeps covering visits as it always does.`);
      return;
    }
    const health = off ? "blocked" : approvalBlocker ? "blocked" : standardHealth(level.level, level.eligible, objective.target);
    const shortage = await openShortage(ctx, objective.companyId);
    const blocker = off
      ? { words: off }
      : (approvalBlocker ??
        (soon.noOffer.length
          ? { words: `${soon.noOffer.length} ${soon.noOffer.length === 1 ? "visit" : "visits"} inside ${scope.leadHours} hours ${soon.noOffer.length === 1 ? "has" : "have"} no cleaner and no offer out.`, href: "/app/agents/dispatch", ref: { table: "jobs", id: soon.noOffer[0]._id as string } }
          : undefined));
    if (level.level !== null && level.eligible >= MIN_CHECKS && level.level < objective.target) {
      const day = Math.floor(now / DAY_MS);
      const fresh = await logEvent(ctx, objective, { type: "health", words: `Coverage is ${level.level}% over the last ${scope.windowDays} days, under the ${objective.target}% standard.${shortage ? ` Dispatch sees a staffing shortage (${shortage.title}); any staffing request goes through Dispatch's usual handoff to Recruiter.` : ""}`, dedupKey: `below:${day}` });
      if (fresh) await notify(ctx, objective, { kind: "needs_information", headline: `Coverage below standard: ${level.level}%`, summary: `${level.covered} of ${level.eligible} visits were covered ${scope.leadHours} hours ahead in the last ${scope.windowDays} days.`, key: `below:${day}` });
    }
    for (const job of soon.noOffer.slice(0, 5)) {
      await notify(ctx, objective, { kind: "needs_information", headline: "A visit soon has no cleaner", summary: `A visit inside ${scope.leadHours} hours has no accepted cleaner and no offer out.`, key: `nooffer:${job._id}:${job.startsAt}` });
    }
    if (truncated) await logEvent(ctx, objective, { type: "partial", words: "More than 500 visits reached their checkpoint at once; the rest are checked next time.", dedupKey: `partial:${Math.floor(now / DAY_MS)}` });
    const next = await nextCheckpoint(ctx, objective.companyId, scope.leadHours, now);
    const nextCheckAt = Math.min(next ?? Number.MAX_SAFE_INTEGER, now + CHECK_EVERY_MS, objective.deadlineAt ?? Number.MAX_SAFE_INTEGER);
    await ctx.db.patch(objective._id, {
      actual,
      measuredAt: now,
      cursorAt: truncated ? objective.cursorAt : now,
      standing: { counted: level.covered, eligible: level.eligible, excluded: level.late, exceptions: soon.uncovered.length },
      health,
      blocker,
      nextCheckAt,
      updatedAt: now,
    });
    // An exact wake-up at the next checkpoint, so each visit is judged at its mark rather than at the next sweep.
    if (nextCheckAt - now < CHECK_EVERY_MS) await ctx.scheduler.runAt(nextCheckAt, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "checkpoint", expectedAt: nextCheckAt });
    if (!off && soon.noOffer.length) await dispatchDue(ctx, (await ctx.db.get(objective._id))!, revision, now);
    await ctx.db.patch(objective._id, { leaseUntil: undefined });
    return;
  }

  let actual = objective.actual;
  let measured = objective.measuredAt !== undefined;
  let partial = false;
  if (revision.scope.kind === RECRUITER_KIND) {
    actual = await reconcileRecruiter(ctx, objective, company, revision, now);
    measured = true;
  } else if (revision.scope.kind === SALES_KIND) {
    ({ actual, partial } = await reconcileSales(ctx, objective, company, revision.scope, now));
    measured = true;
  } else if (revision.scope.kind === RETENTION_KIND) {
    ({ actual, partial } = await reconcileRetention(ctx, objective, revision.scope, now));
    measured = true;
  }
  if (partial) await logEvent(ctx, objective, { type: "partial", words: "The company has more records than one check reads, so this check read them in part.", dedupKey: `partial:${Math.floor(now / DAY_MS)}` });
  const fresh = { ...objective, actual, measuredAt: now };

  if (actual >= objective.target) {
    await ctx.db.patch(objective._id, { actual, measuredAt: now });
    await close(ctx, fresh, "achieved", `Achieved: ${amountOf(objective, actual)} of ${amountOf(objective, objective.target)} verified. ${continuesWords(revision.scope.kind)}`);
    return;
  }
  if (deadlinePassed) {
    const result = resultAtDeadline({ actual, target: objective.target, measured });
    await ctx.db.patch(objective._id, { actual, measuredAt: now });
    await close(ctx, fresh, result, `The deadline passed with ${amountOf(objective, actual)} of ${amountOf(objective, objective.target)} verified. ${continuesWords(revision.scope.kind)}`);
    return;
  }

  const blocker = off ? { words: off } : approvalBlocker;
  const health = healthOf({ actual, target: objective.target, startedAt: objective.activated?.at ?? objective.createdAt, deadlineAt: objective.deadlineAt, now, blocked: Boolean(blocker) });
  if (actual > objective.actual && objective.actual === 0) {
    const first = await logEvent(ctx, objective, { type: "first_value", words: "First verified result.", dedupKey: "first_value" });
    if (first) await notify(ctx, objective, { kind: "first_result", headline: `First result: ${objective.title}`, summary: `${amountOf(objective, actual)} of ${amountOf(objective, objective.target)} verified so far.`, key: "first_value" });
  }
  // A decision the run is waiting on already reaches the person as an approval notice; it is shown here as the blocker, not noticed twice.
  if (health !== objective.health && (health === "behind" || health === "at_risk")) {
    await logEvent(ctx, objective, { type: "health", words: health === "behind" ? "Behind pace for the deadline." : "Slightly behind pace for the deadline.", dedupKey: `health:${health}:${Math.floor(now / DAY_MS)}` });
  }
  await ctx.db.patch(objective._id, {
    actual,
    measuredAt: now,
    health,
    blocker,
    nextCheckAt: Math.min(now + CHECK_EVERY_MS, objective.deadlineAt ?? Number.MAX_SAFE_INTEGER),
    updatedAt: now,
  });
  if (!off) {
    const current = (await ctx.db.get(objective._id))!;
    await dispatchDue(ctx, current, revision, now);
  }
  await ctx.db.patch(objective._id, { leaseUntil: undefined });
  void reason;
}
