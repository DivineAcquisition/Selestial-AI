/**
 * The objective engine's mutations-side helpers: the activity log, reconciling evidence from the records, judging
 * health, waking the agent step that is due, and closing at the target or the deadline. Called from
 * convex/objectives.ts (people) and its internal workers (scheduled checks and events). Every write here is
 * idempotent: logged facts carry a dedup key, evidence is one row per business fact, and runs are started through
 * the runtime's own dedup key, so a retried or doubled worker changes nothing twice.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { enqueueAgentRun } from "../../agents/runtime/runs";
import { noticeInApp, type NoticeKind } from "../activation/notices";
import { isManager } from "../roles";
import { deadlineWords, DAY_MS } from "./dates";
import { objectivesOff } from "./guard";
import { healthOf, resultAtDeadline } from "./lifecycle";
import { cleanerFacts, measure, newlyReady, RECRUITER_KIND } from "./recruiter";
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
}

export async function currentRevision(ctx: MutationCtx, objective: Pick<Doc<"objectives">, "_id" | "revision">): Promise<Doc<"objectiveRevisions"> | null> {
  return ctx.db
    .query("objectiveRevisions")
    .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objective._id).eq("revision", objective.revision))
    .unique();
}

/** Ready cleaners in scope, read from the records now. Used for the baseline and every check. */
export async function readRecruiter(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, scope: Doc<"objectiveRevisions">["scope"], now: number) {
  const facts = await cleanerFacts(ctx, company, now);
  return measure(facts, { zips: scope.zips, minWeekdays: scope.minWeekdays });
}

/**
 * Brings the evidence in line with the records: every newly ready cleaner in scope has one active counted row; a
 * counted cleaner no longer ready (or no longer in scope) is reconciled out with the reason. Returns the count.
 */
export async function reconcileRecruiter(ctx: MutationCtx, objective: Doc<"objectives">, company: Doc<"companies">, revision: Doc<"objectiveRevisions">, now: number): Promise<number> {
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
    `So far ${objective.actual} of ${objective.target} counted.`,
    `Your part: ${step.words}`,
  ];
  if (need) lines.push(`Work only on applicants for the role "${need.title}" (hiring need ${need._id}).`);
  if (revision.scope.zips.length) lines.push(`Only cleaners who work in these ZIP codes count: ${revision.scope.zips.slice(0, 30).join(", ")}.`);
  lines.push(`These stay with people: ${revision.withYou.join(" ")} Never decline an applicant or send an offer. Propose anything that needs a person.`);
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
  const need = revision.scope.needId ? await ctx.db.get(revision.scope.needId) : null;
  for (const step of revision.steps) {
    const cadence = Math.max(1, step.cadenceHours) * HOUR;
    const cycle = Math.floor((now - objective.activated.at) / cadence);
    const dispatched = await ctx.db
      .query("objectiveEvents")
      .withIndex("by_objective_dedup", (q) => q.eq("objectiveId", objective._id).gte("dedupKey", `dispatch:${revision.revision}:${step.key}:`).lt("dedupKey", `dispatch:${revision.revision}:${step.key};`))
      .take(step.maxRuns + 1);
    if (dispatched.length >= step.maxRuns) continue;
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
      await logEvent(ctx, objective, { type: "dispatched", words: started.outcome === "merged" ? "Added the latest to work already under way." : "Recruiter picked up the next round of work.", actor: { kind: "agent", agent: step.agent }, ref: { table: "agentRuns", id: started.runId }, dedupKey: key });
    } else {
      await ctx.db.patch(objective._id, { blocker: { words: "Recruiter can't take work right now. Check Settings → Agents.", href: "/app/settings/agents" } });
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
 * One check: re-read the records, update the evidence and the count, judge health, close at the target or the
 * deadline, wake what is due and set the next check. Holds a short lease so two checks never overlap.
 */
export async function evaluate(ctx: MutationCtx, objectiveId: Id<"objectives">, reason: string): Promise<void> {
  const now = Date.now();
  const objective = await ctx.db.get(objectiveId);
  if (!objective || objective.state !== "active") return;
  if (objective.leaseUntil !== undefined && objective.leaseUntil > now) return;
  await ctx.db.patch(objective._id, { leaseUntil: now + LEASE_MS });
  const company = await ctx.db.get(objective.companyId);
  const revision = await currentRevision(ctx, objective);
  if (!company || !revision) return void (await ctx.db.patch(objective._id, { leaseUntil: undefined }));

  let actual = objective.actual;
  let measured = objective.measuredAt !== undefined;
  if (objective.kind === RECRUITER_KIND) {
    actual = await reconcileRecruiter(ctx, objective, company, revision, now);
    measured = true;
  }
  const fresh = { ...objective, actual, measuredAt: now };

  if (actual >= objective.target) {
    await ctx.db.patch(objective._id, { actual, measuredAt: now });
    await close(ctx, fresh, "achieved", `Achieved: ${actual} of ${objective.target} verified. Anything still in progress, like onboarding already started, continues on its own.`);
    return;
  }
  if (objective.deadlineAt !== undefined && now >= objective.deadlineAt) {
    const result = resultAtDeadline({ actual, target: objective.target, measured });
    await ctx.db.patch(objective._id, { actual, measuredAt: now });
    await close(ctx, fresh, result, `The deadline passed with ${actual} of ${objective.target} verified. Applicants already in progress stay where they are; nothing is cancelled.`);
    return;
  }

  const off = await objectivesOff(ctx, objective.companyId);
  const approval = off ? null : await waitingApproval(ctx, objective, revision.steps.map((step) => step.agent));
  const blocker = off
    ? { words: off }
    : approval
      ? { words: `Waiting for your decision: ${approval.summary}`, href: "/app/approvals", ref: { table: "approvals", id: approval._id as string } }
      : undefined;
  const health = healthOf({ actual, target: objective.target, startedAt: objective.activated?.at ?? objective.createdAt, deadlineAt: objective.deadlineAt, now, blocked: Boolean(blocker) });
  if (actual > objective.actual && objective.actual === 0) {
    const first = await logEvent(ctx, objective, { type: "first_value", words: "First verified result.", dedupKey: "first_value" });
    if (first) await notify(ctx, objective, { kind: "first_result", headline: `First result: ${objective.title}`, summary: `${actual} of ${objective.target} verified so far.`, key: "first_value" });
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
