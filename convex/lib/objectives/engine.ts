/**
 * The Objective Engine (docs/objectives/00-architecture.md). One path for every kind:
 *
 *   prepare  → a draft objective and a revision with its bounded plan, from records (no effects)
 *   activate → binds to that exact revision and its hash, for a person allowed to start it
 *   evaluate → measures from records, records evidence once, sets health, dispatches the next bounded run of the
 *              lead agent through the existing runtime (its gate, levels and approvals decide every action), and
 *              closes the objective at its deadline or when the target is met
 *   control  → pause, resume, cancel, archive. Each bumps the work token, so runs started under the old token stop
 *              at the gate's next check (lib/objectives/guard.ts)
 *
 * Evaluation is one mutation: Convex runs it as a transaction, so two wakes for the same objective serialize and
 * evidence keyed by record and milestone is written once however often it runs. Reads are bounded per kind.
 * Nothing here sends a message, moves money or changes a business setting.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { availability, mayUse, type Access } from "../../agents/chat/start";
import { enqueueAgentRun } from "../../agents/runtime/runs";
import { AGENT_PROFILES } from "../departments";
import { userError } from "../errors";
import { notifyMembers } from "../notify/route";
import { isManager } from "../roles";
import { backoffMs, bindHash, dayWords, healthOf, MAX_ATTEMPTS, neededGain, resolveDeadline, resultAtClose, targetWords, type DeadlineInput } from "./metrics";
import { kindOf, type EvidenceItem, type KindDef, type Measured } from "./registry";
import type { Health, Lifecycle, Scope, Step, Target } from "./schema";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How often an active objective looks again with nothing happening. Events wake it sooner. */
export const CHECK_EVERY = 6 * HOUR;
/** The least time between two runs an objective starts for the same step. */
const DISPATCH_GAP = 20 * HOUR;
/** Events within this time share one evaluation. */
const WAKE_DELAY = 5 * 1000;
const FEED_LIMIT = 40;
export const OPEN_FOR_COMPANY = 25;

export type Actor = Doc<"objectiveEvents">["actor"];

// ── Switches ────────────────────────────────────────────────────────────────────────────────────

/** Why objectives may not start or do work now, if anything stops them: Selestial's switch, then the company's. */
export function objectivesStopped(company: Pick<Doc<"companies">, "objectives">): string | null {
  if (process.env.OBJECTIVES_PAUSED === "on") return "Objectives are paused by Selestial. Progress is still measured; no new work starts.";
  if (company.objectives?.stopped) return "Objectives are paused for this company by Selestial. Progress is still measured; no new work starts.";
  return null;
}

// ── Access ──────────────────────────────────────────────────────────────────────────────────────

/** Who may see an objective: a manager or the Owner whose areas include its lead agent. */
export function mayRead(access: Pick<Access, "member" | "role">, objective: Pick<Doc<"objectives">, "lead">): boolean {
  return isManager(access.role) && mayUse(access, objective.lead);
}

export async function readable(ctx: QueryCtx | MutationCtx, access: Access, objectiveId: Id<"objectives">): Promise<Doc<"objectives"> | null> {
  const row = await ctx.db.get(objectiveId);
  if (!row || row.companyId !== access.companyId || !mayRead(access, row)) return null;
  return row;
}

async function event(ctx: MutationCtx, objective: Doc<"objectives">, type: string, words: string, actor: Actor, extra: { ref?: Doc<"objectiveEvents">["ref"]; milestone?: boolean; at?: number } = {}) {
  await ctx.db.insert("objectiveEvents", { companyId: objective.companyId, objectiveId: objective._id, type, words, actor, revision: objective.activeRevision ?? objective.revision, at: extra.at ?? Date.now(), ...(extra.ref ? { ref: extra.ref } : {}), ...(extra.milestone ? { milestone: true } : {}) });
}

const memberActor = (access: Access): Actor => ({ kind: "member", memberId: access.member._id });

// ── Prepare ─────────────────────────────────────────────────────────────────────────────────────

export type PrepareRequest = {
  kind: string;
  request: string;
  target: Target;
  deadline?: DeadlineInput;
  scope?: Scope;
  /** Revise this objective instead of opening another. */
  objectiveId?: Id<"objectives">;
  /** Why the revision is made, in the person's words ("Increase the radius to 30 miles"). */
  reason?: string;
  /** Names the request, so a repeated message or a double press returns the same draft. */
  dedupKey: string;
};

export type PrepareResult = { ok: true; objectiveId: Id<"objectives">; revision: number; reused: boolean } | { ok: false; why: string; alternative?: string };

function unsupported(kindKey: string): PrepareResult {
  return { ok: false, why: `Selestial can't track "${kindKey}" as an objective yet.`, alternative: "Today an objective can be a hiring target: a number of cleaners ready for work by a date. For anything else, ask the agent directly and it will do what it can now." };
}

export async function prepareObjective(ctx: MutationCtx, access: Access, input: PrepareRequest): Promise<PrepareResult> {
  const kind = kindOf(input.kind);
  if (!kind) return unsupported(input.kind);
  if (!isManager(access.role)) return { ok: false, why: "Only the Owner or a manager can set objectives." };
  if (!mayUse(access, kind.agent)) return { ok: false, why: `Your access doesn't include ${AGENT_PROFILES[kind.agent].name}'s work. Ask the Owner if you need it.` };
  const company = access.company;
  const now = Date.now();
  const request = input.request.trim().slice(0, 1000);
  if (!request) return { ok: false, why: "Say what you'd like accomplished." };
  const state = await availability(ctx, access, kind.agent);
  if (!state.ok) return { ok: false, why: state.why, alternative: state.fix === "plan" ? "You can still do this by hand in the app, or add the agent to your plan in Plan & Usage." : undefined };

  // A repeated message or double press returns the same draft.
  const seen = await ctx.db
    .query("objectives")
    .withIndex("by_company_dedup", (q) => q.eq("companyId", company._id).eq("dedupKey", input.dedupKey.slice(0, 200)))
    .first();
  if (seen && !input.objectiveId) return { ok: true, objectiveId: seen._id, revision: seen.revision, reused: true };

  const existing = input.objectiveId ? await readable(ctx, access, input.objectiveId) : null;
  if (input.objectiveId && !existing) return { ok: false, why: "That objective isn't available." };
  if (existing && (existing.lifecycle === "completed" || existing.lifecycle === "cancelled" || existing.lifecycle === "archived")) return { ok: false, why: "That objective has ended. Start a new one instead." };
  if (existing && existing.kind !== kind.key) return { ok: false, why: "A change can't turn an objective into a different kind. Start a new one instead." };

  let deadline: number | undefined;
  let deadlineDay: string | undefined;
  if (kind.type === "target") {
    const asked = input.deadline ?? (existing?.deadlineDay ? { date: existing.deadlineDay } : undefined);
    if (!asked) return { ok: false, why: "Say by when, as a number of days or a date." };
    const resolved = resolveDeadline(asked, now, company.timezone);
    if (!resolved.ok) return { ok: false, why: resolved.why };
    deadline = resolved.deadline;
    deadlineDay = resolved.day;
  }
  const scope: Scope = { ...(existing?.scope ?? {}), ...(input.scope ?? {}) };
  if (scope.needId) {
    const need = await ctx.db.get(scope.needId);
    if (!need || need.companyId !== company._id) return { ok: false, why: "That role isn't one of this company's." };
  }
  const prepared = await kind.prepare(ctx, company, { target: input.target, scope, deadline, deadlineDay, request }, now);
  if (!prepared.ok) return { ok: false, why: prepared.why, alternative: prepared.alternative };

  // Overlap with work already running for the same responsibility is shown, never silently doubled.
  const open = await ctx.db
    .query("objectives")
    .withIndex("by_company_kind_lifecycle", (q) => q.eq("companyId", company._id).eq("kind", kind.key).eq("lifecycle", "active"))
    .take(10);
  const overlapping = open.filter((row) => row._id !== existing?._id && (!row.scope.needId || !prepared.scope.needId || row.scope.needId === prepared.scope.needId));
  const gaps = [...prepared.gaps, ...overlapping.map((row) => `"${row.title}" is already working on the same role. Both would count the same new hires once each, but Recruiter won't contact anyone twice for them.`)];

  const definition = { kind: kind.key, target: input.target, scope: prepared.scope, deadline, steps: prepared.steps.map((s) => ({ key: s.key, actions: s.actions, dependsOn: s.dependsOn })) };
  const bindsTo = bindHash(definition);
  const fields = {
    title: prepared.title,
    target: input.target,
    scope: prepared.scope,
    ...(deadline !== undefined ? { deadline, deadlineDay } : {}),
    constraints: [],
    steps: prepared.steps,
    ownerKeeps: kind.ownerKeeps,
    firstActions: prepared.firstActions,
    facts: prepared.facts,
    gaps,
    approvals: prepared.approvals,
    usage: prepared.usage,
    ...(prepared.question ? { question: prepared.question } : {}),
    bindsTo,
  };

  if (existing) {
    const revision = existing.revision + 1;
    // An earlier unactivated draft revision is replaced, so only one change waits for review at a time.
    const last = await revisionOf(ctx, existing._id, existing.revision);
    if (last?.state === "draft" && existing.lifecycle !== "draft") await ctx.db.patch(last._id, { state: "discarded" });
    await ctx.db.insert("objectiveRevisions", { companyId: company._id, objectiveId: existing._id, revision, state: "draft", ...fields, reason: input.reason?.trim().slice(0, 300) || "Changed in chat", createdBy: access.member._id, createdAt: now });
    await ctx.db.patch(existing._id, { revision, updatedAt: now, ...(existing.lifecycle === "draft" ? { title: prepared.title, target: input.target, scope: prepared.scope, ...(deadline !== undefined ? { deadline, deadlineDay } : {}), request } : {}) });
    await event(ctx, existing, "revision.prepared", existing.lifecycle === "draft" ? "Plan updated." : `A change was prepared for review: ${input.reason?.trim() || "changed in chat"}. Nothing changes until it's approved.`, memberActor(access));
    return { ok: true, objectiveId: existing._id, revision, reused: false };
  }

  const objectiveId = await ctx.db.insert("objectives", {
    companyId: company._id,
    kind: kind.key,
    type: kind.type,
    title: prepared.title,
    request,
    createdBy: access.member._id,
    responsible: access.member._id,
    lead: kind.agent,
    agents: kind.agents,
    metric: { key: kind.metric.key, version: kind.metric.version, unit: kind.metric.unit, label: kind.metric.label },
    scope: prepared.scope,
    timezone: company.timezone,
    target: input.target,
    ...(deadline !== undefined ? { deadline, deadlineDay } : {}),
    constraints: [],
    ownerKeeps: kind.ownerKeeps,
    lifecycle: "draft",
    health: "not_started",
    revision: 1,
    workToken: 0,
    dedupKey: input.dedupKey.slice(0, 200),
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("objectiveRevisions", { companyId: company._id, objectiveId, revision: 1, state: "draft", ...fields, reason: "Asked in chat", createdBy: access.member._id, createdAt: now });
  const row = (await ctx.db.get(objectiveId))!;
  await event(ctx, row, "prepared", "Plan prepared. Nothing runs until it's started.", memberActor(access));
  return { ok: true, objectiveId, revision: 1, reused: false };
}

export async function revisionOf(ctx: QueryCtx | MutationCtx, objectiveId: Id<"objectives">, revision: number): Promise<Doc<"objectiveRevisions"> | null> {
  return ctx.db
    .query("objectiveRevisions")
    .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objectiveId).eq("revision", revision))
    .unique();
}

/** Answers the plan's one open question (a role among several) and prepares the next revision. */
export async function answerQuestion(ctx: MutationCtx, access: Access, objectiveId: Id<"objectives">, revision: number, choice: string): Promise<PrepareResult> {
  const objective = await readable(ctx, access, objectiveId);
  if (!objective) return { ok: false, why: "That objective isn't available." };
  const row = await revisionOf(ctx, objectiveId, revision);
  if (!row?.question || revision !== objective.revision) return { ok: false, why: "That question was already answered or the plan changed. Look at the latest plan." };
  if (!row.question.choices.includes(choice)) return { ok: false, why: "Pick one of the choices offered." };
  const scope: Scope = { ...row.scope };
  if (row.question.key === "role") {
    const need = (await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", objective.companyId).eq("status", "open")).take(25)).find((n) => n.title === choice);
    if (!need) return { ok: false, why: "That role isn't open any more." };
    scope.needId = need._id;
  }
  return prepareObjective(ctx, access, { kind: objective.kind, request: objective.request, target: row.target, deadline: row.deadlineDay ? { date: row.deadlineDay } : undefined, scope, objectiveId, reason: `${row.question.text} ${choice}`, dedupKey: `${objective.dedupKey}:answer:${revision}` });
}

// ── Activate ────────────────────────────────────────────────────────────────────────────────────

export async function activateObjective(ctx: MutationCtx, access: Access, input: { objectiveId: Id<"objectives">; revision: number; bindsTo: string }): Promise<{ already: boolean }> {
  const objective = await readable(ctx, access, input.objectiveId);
  if (!objective) throw userError("That objective isn't available.");
  const kind = kindOf(objective.kind);
  if (!kind) throw userError("This kind of objective is no longer supported.");
  if (objective.activeRevision === input.revision && objective.lifecycle === "active") return { already: true };
  if (objective.lifecycle !== "draft" && objective.lifecycle !== "active" && objective.lifecycle !== "paused") throw userError("This objective has ended. Start a new one instead.");
  if (input.revision !== objective.revision) throw userError("This plan has changed since you saw it. Review the latest version before starting it.", "invalid");
  const row = await revisionOf(ctx, objective._id, input.revision);
  if (!row || row.state !== "draft") throw userError("This plan has changed since you saw it. Review the latest version before starting it.", "invalid");
  if (row.bindsTo !== input.bindsTo) throw userError("This plan has changed since you saw it. Review the latest version before starting it.", "invalid");
  if (row.question) throw userError(`Answer "${row.question.text}" before starting.`);
  const stopped = objectivesStopped(access.company);
  if (stopped) throw userError(stopped, "not_allowed");
  const state = await availability(ctx, access, kind.agent);
  if (!state.ok) throw userError(state.why, "not_allowed");
  if (row.deadline !== undefined && row.deadline <= Date.now()) throw userError("The deadline has already passed. Change it before starting.");

  const now = Date.now();
  const first = objective.lifecycle === "draft";
  // The baseline is read from records now, once. A later revision keeps the original baseline.
  const baseline = first ? await kind.measure(ctx, access.company, { scope: row.scope, activatedAt: now, createdAt: objective.createdAt }, now) : null;
  if (objective.activeRevision !== undefined) {
    const old = await revisionOf(ctx, objective._id, objective.activeRevision);
    if (old && old.state === "active") await ctx.db.patch(old._id, { state: "superseded" });
  }
  await ctx.db.patch(row._id, { state: "active", activatedAt: now, activatedBy: access.member._id });
  // The records already in scope are the baseline by name: none of them is later counted as a gain.
  for (const item of baseline?.baseline ?? []) {
    await ctx.db.insert("objectiveEvidence", { companyId: objective.companyId, objectiveId: objective._id, key: `${item.table}:${item.recordId}:baseline`, table: item.table, recordId: item.recordId, milestone: "baseline", label: item.label, counted: false, reason: "In scope when this started, so part of the baseline.", value: 1, eventAt: now, observedAt: now, revision: row.revision });
  }
  await ctx.db.patch(objective._id, {
    lifecycle: "active",
    activeRevision: row.revision,
    workToken: objective.workToken + 1,
    title: row.title,
    target: row.target,
    scope: row.scope,
    ...(row.deadline !== undefined ? { deadline: row.deadline, deadlineDay: row.deadlineDay } : {}),
    ...(baseline ? { baseline: { value: baseline.total, at: now, source: kind.metric.label, complete: baseline.complete }, activatedAt: now, activatedBy: access.member._id, health: "not_started" as Health } : {}),
    pausedUntil: undefined,
    nextEvaluationAt: now,
    updatedAt: now,
  });
  const fresh = (await ctx.db.get(objective._id))!;
  await event(ctx, fresh, first ? "activated" : "revision.activated", first ? `Started. ${AGENT_PROFILES[kind.agent].name} is on it${row.deadlineDay ? `, by ${dayWords(row.deadlineDay)}` : ""}.` : `Change approved: ${row.reason}. Work under the earlier plan stops.`, memberActor(access), { milestone: first });
  await ctx.scheduler.runAfter(0, internal.objectives.evaluate, { objectiveId: objective._id, reason: first ? "activated" : "revised" });
  return { already: false };
}

// ── Control ─────────────────────────────────────────────────────────────────────────────────────

export type Control = "pause" | "resume" | "cancel" | "archive" | "discard_change";

const CONTROL_FROM: Record<Control, readonly Lifecycle[]> = {
  pause: ["active"],
  resume: ["paused"],
  cancel: ["draft", "active", "paused"],
  archive: ["completed", "cancelled"],
  discard_change: ["active", "paused"],
};

/** What a control will do, in words shown before the person confirms. Changes nothing. */
export function controlPreview(objective: Doc<"objectives">, action: Control, until?: number): string[] {
  const agent = AGENT_PROFILES[objective.lead].name;
  switch (action) {
    case "pause":
      return [`${agent} stops starting new work for this objective${until ? ` until ${new Date(until).toISOString().slice(0, 10)}` : ""}.`, "Messages already accepted by the provider can't be recalled.", "Progress is still measured. Approvals already waiting stay in Approvals.", "Other work by your agents carries on."];
    case "resume":
      return [`${agent} picks up where it left off.`, "Nothing missed is sent all at once: the next check decides what to do."];
    case "cancel":
      return ["This stops the objective and any work it started that hasn't happened yet.", "It doesn't cancel bookings, interviews, offers, hiring, or anyone's employment.", "Its history and evidence stay available."];
    case "archive":
      return ["Moves it out of your active list. Its history stays available."];
    case "discard_change":
      return ["Throws away the change waiting for review. The running plan carries on as approved."];
  }
}

export async function controlObjective(ctx: MutationCtx, access: Access, input: { objectiveId: Id<"objectives">; action: Control; until?: number }): Promise<{ lifecycle: Lifecycle }> {
  const objective = await readable(ctx, access, input.objectiveId);
  if (!objective) throw userError("That objective isn't available.");
  if (!CONTROL_FROM[input.action].includes(objective.lifecycle)) {
    // A repeated press of the same control is harmless.
    if ((input.action === "pause" && objective.lifecycle === "paused") || (input.action === "resume" && objective.lifecycle === "active") || (input.action === "cancel" && objective.lifecycle === "cancelled") || (input.action === "archive" && objective.lifecycle === "archived")) return { lifecycle: objective.lifecycle };
    throw userError(`This objective is ${objective.lifecycle}, so it can't be ${input.action === "discard_change" ? "changed" : `${input.action}d`} now.`);
  }
  const now = Date.now();
  const actor = memberActor(access);
  if (input.action === "discard_change") {
    const row = await revisionOf(ctx, objective._id, objective.revision);
    if (!row || row.state !== "draft") throw userError("There's no change waiting for review.");
    await ctx.db.patch(row._id, { state: "discarded" });
    await event(ctx, objective, "revision.discarded", "The change was discarded. The running plan carries on.", actor);
    await ctx.db.patch(objective._id, { updatedAt: now });
    return { lifecycle: objective.lifecycle };
  }
  if (input.action === "pause") {
    if (input.until !== undefined && (input.until <= now || input.until > now + 90 * DAY)) throw userError("Pause until a time within the next 90 days.");
    await ctx.db.patch(objective._id, { lifecycle: "paused", workToken: objective.workToken + 1, pausedUntil: input.until, nextEvaluationAt: input.until, updatedAt: now });
    await event(ctx, objective, "paused", input.until ? `Paused until ${new Date(input.until).toISOString().slice(0, 10)}. No new work starts until then.` : "Paused. No new work starts until it's resumed.", actor);
    return { lifecycle: "paused" };
  }
  if (input.action === "resume") {
    if (objective.deadline !== undefined && objective.deadline <= now) {
      await ctx.db.patch(objective._id, { lifecycle: "active", pausedUntil: undefined, nextEvaluationAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.objectives.evaluate, { objectiveId: objective._id, reason: "resumed" });
      return { lifecycle: "active" };
    }
    await ctx.db.patch(objective._id, { lifecycle: "active", workToken: objective.workToken + 1, pausedUntil: undefined, nextEvaluationAt: now, updatedAt: now });
    await event(ctx, objective, "resumed", "Resumed.", actor);
    await ctx.scheduler.runAfter(0, internal.objectives.evaluate, { objectiveId: objective._id, reason: "resumed" });
    return { lifecycle: "active" };
  }
  if (input.action === "archive") {
    await ctx.db.patch(objective._id, { lifecycle: "archived", updatedAt: now });
    await event(ctx, objective, "archived", "Archived.", actor);
    return { lifecycle: "archived" };
  }
  // Cancel: stops the objective's own work; nothing else.
  const gained = await gainedSoFar(ctx, objective);
  await ctx.db.patch(objective._id, { lifecycle: "cancelled", workToken: objective.workToken + 1, closedAt: now, nextEvaluationAt: undefined, blocker: undefined, summary: objective.lifecycle === "draft" ? "Cancelled before it started." : `Cancelled with ${gained} of ${neededGain(objective.target, objective.baseline?.value ?? 0)} counted. Work already done stays done.`, updatedAt: now });
  await event(ctx, objective, "cancelled", "Cancelled. Work it started that hasn't happened yet won't happen. Bookings, interviews, offers and hiring aren't affected.", actor);
  return { lifecycle: "cancelled" };
}

// ── Evaluate ────────────────────────────────────────────────────────────────────────────────────

async function gainedSoFar(ctx: QueryCtx | MutationCtx, objective: Doc<"objectives">): Promise<number> {
  const rows = await ctx.db
    .query("objectiveEvidence")
    .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
    .take(1000);
  return rows.filter((row) => row.counted && !row.reversedAt).reduce((sum, row) => sum + row.value, 0);
}

/** Writes each item once (by record and milestone). Returns what was new, and reverses counts that no longer hold. */
async function recordEvidence(ctx: MutationCtx, objective: Doc<"objectives">, measured: Measured, now: number) {
  const revision = objective.activeRevision ?? objective.revision;
  const existing = await ctx.db
    .query("objectiveEvidence")
    .withIndex("by_objective_observed", (q) => q.eq("objectiveId", objective._id))
    .take(1000);
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const fresh: EvidenceItem[] = [];
  const restored: EvidenceItem[] = [];
  const seen = new Set<string>();
  for (const item of [...measured.counted, ...measured.milestones]) {
    if (item.counted && byKey.has(`${item.table}:${item.recordId}:baseline`)) continue;
    const key = `${item.table}:${item.recordId}:${item.milestone}`;
    seen.add(key);
    const row = byKey.get(key);
    if (!row) {
      await ctx.db.insert("objectiveEvidence", { companyId: objective.companyId, objectiveId: objective._id, key, table: item.table, recordId: item.recordId, milestone: item.milestone, label: item.label, counted: item.counted, reason: item.reason, value: item.value, eventAt: item.eventAt, observedAt: now, revision });
      fresh.push(item);
    } else if (row.reversedAt && item.counted) {
      await ctx.db.patch(row._id, { reversedAt: undefined, reversedReason: undefined, observedAt: now });
      restored.push(item);
    }
  }
  const reversed: Doc<"objectiveEvidence">[] = [];
  // Only a counted record is reversed when it stops holding; milestones stay as history. An incomplete read
  // reverses nothing, since a record may simply not have been read.
  if (measured.complete) {
    for (const row of existing) {
      if (!row.counted || row.reversedAt || seen.has(row.key)) continue;
      await ctx.db.patch(row._id, { reversedAt: now, reversedReason: "No longer meets the rule (for example, no longer marked ready)." });
      reversed.push(row);
    }
  }
  const gained = existing.filter((row) => row.counted && !row.reversedAt && !reversed.includes(row)).reduce((s, r) => s + r.value, 0) + fresh.filter((i) => i.counted).reduce((s, i) => s + i.value, 0) + restored.reduce((s, i) => s + i.value, 0);
  return { fresh, reversed, restored, gained };
}

function noticeFacts(objective: Doc<"objectives">, title: string, body: string) {
  return { title, body, objectiveTitle: objective.title, actionPath: `/app/objectives/${objective._id}` };
}

async function tell(ctx: MutationCtx, objective: Doc<"objectives">, key: string, title: string, body: string) {
  await notifyMembers(ctx, { companyId: objective.companyId, event: "objective_update", ref: objective._id, key, facts: noticeFacts(objective, title, body), also: [objective.responsible] });
}

/** The stored funnel: the kind's stages, with the counted stage taken from evidence so it always matches the headline. */
function funnelOf(measured: Measured, gained: number) {
  return measured.funnel.map((stage) => ({ label: stage.label, value: stage.counted ? gained : stage.value }));
}

export type Evaluated = { lifecycle: Lifecycle; health: Health; gained: number; dispatched: boolean };

export async function evaluateObjective(ctx: MutationCtx, objectiveId: Id<"objectives">, reason: string): Promise<Evaluated | null> {
  const objective = await ctx.db.get(objectiveId);
  if (!objective) return null;
  const now = Date.now();
  // A pause with an end resumes itself when due.
  if (objective.lifecycle === "paused" && objective.pausedUntil !== undefined && objective.pausedUntil <= now) {
    await ctx.db.patch(objective._id, { lifecycle: "active", workToken: objective.workToken + 1, pausedUntil: undefined, updatedAt: now });
    await event(ctx, objective, "resumed", "The pause ended, so work picked up again.", { kind: "system" });
    return evaluateObjective(ctx, objectiveId, reason);
  }
  if (objective.lifecycle !== "active" && objective.lifecycle !== "paused") return null;
  const kind = kindOf(objective.kind);
  const company = await ctx.db.get(objective.companyId);
  if (!kind || !company) return null;

  const measured = await kind.measure(ctx, company, objective, now);
  const { fresh, reversed, restored, gained } = await recordEvidence(ctx, objective, measured, now);
  const baseline = objective.baseline?.value ?? measured.total;
  const needed = neededGain(objective.target, baseline);
  for (const item of fresh) {
    await event(ctx, objective, item.counted ? "counted" : `milestone.${item.milestone}`, item.label, { kind: "system" }, { ref: { table: item.table, id: item.recordId, href: item.href }, milestone: item.counted, at: item.eventAt });
  }
  for (const row of reversed) await event(ctx, objective, "reversed", `${row.label}: no longer counted. ${row.reversedReason ?? ""}`.trim(), { kind: "system" }, { ref: { table: row.table, id: row.recordId } });
  for (const item of restored) await event(ctx, objective, "restored", `${item.label}: counted again.`, { kind: "system" }, { ref: { table: item.table, id: item.recordId, href: item.href } });
  const newlyCounted = fresh.filter((i) => i.counted);
  if (newlyCounted.length) await tell(ctx, objective, `counted:${gained}`, `${gained} of ${needed}: ${newlyCounted[0].label}`, `"${objective.title}" moved forward, counted from your records.`);

  const deadlinePassed = objective.deadline !== undefined && objective.deadline <= now;
  const met = needed > 0 && gained >= needed;
  const startedAt = objective.activatedAt ?? objective.createdAt;
  const current = { value: baseline + gained, at: now, complete: measured.complete };

  // Close at the deadline, or once a target is met: queued work stops, the result is recorded and the owner told.
  if (objective.type === "target" && (met || deadlinePassed)) {
    const result = met ? "achieved" : resultAtClose(needed, gained, measured.complete);
    const words = met
      ? `Reached: ${gained} of ${needed} ${kind.metric.unitPlural}, counted from your records.`
      : result === "unverified"
        ? `Ended without a verifiable count: some records couldn't be read. ${gained} of ${needed} were counted.`
        : `Ended with ${gained} of ${needed} ${kind.metric.unitPlural}.${measured.blocker ? ` What held it back: ${measured.blocker.words}` : measured.pipeline ? ` ${measured.pipeline} more are still in progress, and ${AGENT_PROFILES[kind.agent].name}'s normal work on them continues.` : ""}`;
    await ctx.db.patch(objective._id, { lifecycle: "completed", result, health: met ? "met" : "behind", current, progress: { funnel: funnelOf(measured, gained), pipeline: measured.pipeline, healthWhy: words }, workToken: objective.workToken + 1, closedAt: now, nextEvaluationAt: undefined, wakeAt: undefined, blocker: undefined, summary: words, lastEvaluatedAt: now, ...(fresh.length ? { lastEvidenceAt: now } : {}), updatedAt: now });
    await event(ctx, objective, "completed", words, { kind: "system" }, { milestone: true });
    await tell(ctx, objective, `completed:${result}`, met ? `Objective reached: ${objective.title}` : `Objective ended: ${objective.title}`, words);
    await settleSteps(ctx, objective, measured, met ? "met" : "ended");
    return { lifecycle: "completed", health: met ? "met" : "behind", gained, dispatched: false };
  }

  const view = healthOf({ now, startedAt, deadline: objective.deadline, needed, gained, complete: measured.complete, pipeline: measured.pipeline, blocked: !!measured.blocker });
  const blocker = measured.blocker ? { ...measured.blocker, since: objective.blocker?.kind === measured.blocker.kind ? objective.blocker.since : now } : undefined;
  if (blocker && objective.blocker?.kind !== blocker.kind && objective.lifecycle === "active") {
    await event(ctx, objective, "blocked", blocker.words, { kind: "system" }, { ...(blocker.action ? { ref: { table: "link", id: blocker.kind, href: blocker.action.href } } : {}) });
    await tell(ctx, objective, `blocked:${blocker.kind}:${Math.floor(now / DAY)}`, `Needs you: ${objective.title}`, `${blocker.words} ${blocker.impact}`);
  }
  if (!blocker && objective.blocker) await event(ctx, objective, "unblocked", "Nothing is waiting on you now.", { kind: "system" });

  let dispatched = false;
  if (objective.lifecycle === "active") dispatched = await dispatch(ctx, company, objective, kind, measured, now);
  await settleSteps(ctx, objective, measured, null);
  const next = Math.min(now + CHECK_EVERY, objective.deadline ?? Number.MAX_SAFE_INTEGER);
  await ctx.db.patch(objective._id, {
    health: objective.lifecycle === "paused" ? objective.health : view.health,
    current,
    blocker,
    nextStep: measured.nextStep,
    progress: { funnel: funnelOf(measured, gained), pipeline: measured.pipeline, healthWhy: view.why },
    lastEvaluatedAt: now,
    ...(fresh.length || reversed.length ? { lastEvidenceAt: now } : {}),
    nextEvaluationAt: objective.lifecycle === "paused" ? objective.pausedUntil : next,
    wakeAt: undefined,
    updatedAt: now,
  });
  void reason;
  return { lifecycle: objective.lifecycle, health: view.health, gained, dispatched };
}

/**
 * Moves each step of the running revision to the state its records show. The "check" step follows the agent's runs
 * (running while one works, done once one finished). At the close, a reached objective's last step is done and any
 * other unfinished step is skipped.
 */
async function settleSteps(ctx: MutationCtx, objective: Doc<"objectives">, measured: Measured, closing: "met" | "ended" | null) {
  if (objective.activeRevision === undefined) return;
  const row = await revisionOf(ctx, objective._id, objective.activeRevision);
  if (!row) return;
  const now = Date.now();
  const runs = await Promise.all([...new Set(row.steps.map((s) => s.runId).filter((id): id is Id<"agentRuns"> => !!id))].map((id) => ctx.db.get(id)));
  const checked = runs.some((run) => run?.status === "done") ? "done" : runs.some((run) => run && (run.status === "queued" || run.status === "running" || run.status === "waiting_approval")) ? "running" : null;
  let changed = false;
  const last = row.steps.length - 1;
  const steps = row.steps.map((step, index): Step => {
    let state = measured.stepStates?.[step.key] ?? (step.key === "check" && checked ? checked : step.state);
    if (closing === "met" && index === last) state = "done";
    else if (closing && state !== "done") state = "skipped";
    if (state === step.state) return step;
    changed = true;
    return { ...step, state, updatedAt: now };
  });
  if (changed) await ctx.db.patch(row._id, { steps });
}

/**
 * Starts the lead agent's next bounded run for the objective, through the existing runtime: the run is limited to
 * the plan's catalog actions, runs for the person who started the objective (their role and areas), and goes through
 * the gate, the owner's levels and approvals for every action. At most one run per objective at a time, at most one
 * start per DISPATCH_GAP, and failures back off and stop after MAX_ATTEMPTS.
 */
async function dispatch(ctx: MutationCtx, company: Doc<"companies">, objective: Doc<"objectives">, kind: KindDef, measured: Measured, now: number): Promise<boolean> {
  if (objectivesStopped(company)) return false;
  if (objective.activeRevision === undefined || !objective.activatedBy) return false;
  const row = await revisionOf(ctx, objective._id, objective.activeRevision);
  if (!row) return false;
  const stepIndex = row.steps.findIndex((s) => s.key === "check");
  const working = row.steps.find((s) => (measured.stepStates?.[s.key] ?? s.state) === "running" && s.actions.length) ?? row.steps[stepIndex];
  if (!working) return false;
  // The run already working, or one waiting on a person, is left to finish.
  const lastRunId = row.steps.map((s) => s.runId).filter((id): id is Id<"agentRuns"> => !!id).pop();
  const lastRun = lastRunId ? await ctx.db.get(lastRunId) : null;
  if (lastRun && (lastRun.status === "queued" || lastRun.status === "running" || lastRun.status === "waiting_approval")) return false;
  if (lastRun && now - lastRun.createdAt < DISPATCH_GAP && lastRun.status === "done") return false;
  const attempts = row.steps[0]?.attempts ?? 0;
  if (lastRun && lastRun.status !== "done") {
    if (attempts >= MAX_ATTEMPTS) return false;
    if (now - lastRun.createdAt < backoffMs(attempts)) return false;
  }
  // Nothing left for the agent to do: no run.
  if (lastRun && !Object.values(measured.stepStates ?? {}).some((state) => state === "running" || state === "blocked")) return false;

  const member = await ctx.db.get(objective.activatedBy);
  if (!member || member.companyId !== company._id || member.status !== "active") return false;
  const allowed = [...new Set(row.steps.flatMap((s) => s.actions))].filter((a) => kind.allowedActions.includes(a));
  const day = Math.floor(now / DAY);
  const started = await enqueueAgentRun(ctx, {
    companyId: company._id,
    agent: kind.agent,
    trigger: { kind: "manual", name: "objective.step", ref: { table: "objectives", id: objective._id } },
    entityKey: `objective:${objective._id}`,
    dedupKey: `objective:${objective._id}:${objective.workToken}:${working.key}:${day}:${attempts}`,
    goal: kind.goalFor(objective, working),
    allowedActions: allowed,
    requestedBy: { memberId: member._id, via: "selestial" },
  });
  if (!started) {
    const steps = row.steps.map((s, i) => (i === 0 ? { ...s, attempts: attempts + 1, updatedAt: now } : s));
    await ctx.db.patch(row._id, { steps });
    if (attempts + 1 === MAX_ATTEMPTS) await event(ctx, objective, "dispatch.stopped", `${AGENT_PROFILES[kind.agent].name} couldn't start work after ${MAX_ATTEMPTS} tries, so it stopped trying. Check that the agent is switched on and your plan includes it.`, { kind: "system" });
    return false;
  }
  if (started.outcome === "duplicate") return false;
  await ctx.db.patch(started.runId, { objective: { id: objective._id, revision: row.revision, step: working.key, token: objective.workToken } });
  const steps = row.steps.map((s) => (s.key === working.key ? { ...s, runId: started.runId, state: s.state === "pending" ? ("running" as const) : s.state, updatedAt: now } : s.key === row.steps[0].key ? { ...s, attempts: lastRun && lastRun.status !== "done" ? attempts + 1 : 0 } : s));
  await ctx.db.patch(row._id, { steps });
  await event(ctx, objective, "dispatched", `${AGENT_PROFILES[kind.agent].name} started: ${working.title.toLowerCase()}.`, { kind: "agent", agent: kind.agent }, { ref: { table: "agentRuns", id: started.runId } });
  return true;
}

// ── Waking ──────────────────────────────────────────────────────────────────────────────────────

/** A business event a kind listens to: the company's active objectives of that kind look again, once, shortly. */
export async function wakeForEvent(ctx: MutationCtx, companyId: Id<"companies">, type: string): Promise<void> {
  const active = await ctx.db
    .query("objectives")
    .withIndex("by_company_lifecycle_updated", (q) => q.eq("companyId", companyId).eq("lifecycle", "active"))
    .take(OPEN_FOR_COMPANY);
  const now = Date.now();
  for (const objective of active) {
    if (!kindOf(objective.kind)?.wakeOn.includes(type)) continue;
    if (objective.wakeAt !== undefined && objective.wakeAt > now - MINUTE) continue;
    await ctx.db.patch(objective._id, { wakeAt: now + WAKE_DELAY });
    await ctx.scheduler.runAfter(WAKE_DELAY, internal.objectives.evaluate, { objectiveId: objective._id, reason: `event:${type}` });
  }
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

export function healthWords(health: Health): string {
  switch (health) {
    case "not_started":
      return "Starting";
    case "on_track":
      return "On track";
    case "at_risk":
      return "At risk";
    case "behind":
      return "Behind";
    case "blocked":
      return "Needs you";
    case "insufficient_data":
      return "Not enough data yet";
    case "met":
      return "Reached";
  }
}

export function lifecycleWords(lifecycle: Lifecycle): string {
  return { draft: "Draft", active: "Active", paused: "Paused", completed: "Completed", cancelled: "Cancelled", archived: "Archived" }[lifecycle];
}

/** The row Today and the list show for an objective. */
export function rowOf(objective: Doc<"objectives">) {
  const kind = kindOf(objective.kind);
  const baseline = objective.baseline?.value ?? null;
  const needed = baseline === null ? objective.target.amount : neededGain(objective.target, baseline);
  const gained = objective.current && baseline !== null ? Math.max(0, objective.current.value - baseline) : 0;
  return {
    id: objective._id,
    title: objective.title,
    kind: objective.kind,
    lifecycle: objective.lifecycle,
    lifecycleWords: lifecycleWords(objective.lifecycle),
    health: objective.health,
    healthWords: healthWords(objective.health),
    result: objective.result ?? null,
    lead: objective.lead,
    agents: objective.agents,
    target: objective.target,
    targetWords: targetWords(objective.target, kind?.metric.unitPlural ?? "results"),
    gained,
    needed,
    deadline: objective.deadline ?? null,
    deadlineDay: objective.deadlineDay ?? null,
    blocker: objective.blocker ? { words: objective.blocker.words, action: objective.blocker.action ?? null } : null,
    nextStep: objective.nextStep ?? null,
    lastEvidenceAt: objective.lastEvidenceAt ?? null,
    lastEvaluatedAt: objective.lastEvaluatedAt ?? null,
    updatedAt: objective.updatedAt,
    hasChange: objective.activeRevision !== undefined && objective.revision > objective.activeRevision,
  };
}
export type ObjectiveRow = ReturnType<typeof rowOf>;

/** Exceptions first: needs you, behind, at risk; then the rest by how recently they changed. */
export function byImportance(a: ObjectiveRow, b: ObjectiveRow): number {
  const rank = (row: ObjectiveRow) => (row.lifecycle === "draft" ? 5 : row.blocker ? 0 : row.health === "behind" ? 1 : row.health === "at_risk" ? 2 : row.lifecycle === "paused" ? 4 : 3);
  return rank(a) - rank(b) || b.updatedAt - a.updatedAt;
}

export { FEED_LIMIT };
