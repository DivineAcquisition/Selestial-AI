/**
 * Service contracts: each site's agreed tasks, the visits they fall on, the monthly and quarterly work owed, and changes
 * to the scope. The rules are in lib/commercial/contracts.ts; the visits themselves are the recurring plan's.
 *
 * Changing a scope never touches the signed agreement, a finished visit or an invoice. It is written as a proposed
 * version with its effects shown, and applies to visits from its date once the Owner records that the client agreed.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders, type MemberAccess } from "./lib/builders";
import { activeVersions, addItems, closeOwedTask, contractOfSetup, followChecklist, itemsOf, OWED_WORDS, owedState, recordOwed, scopeAt, visitScope } from "./lib/commercial/contracts";
import { scopeRowValidator } from "./lib/commercial/schema";
import { neverDue, readScope, recurrenceWords, type ScopeRow, type ScopeTask } from "./lib/commercial/scope";
import { siteUsage } from "./lib/commercial/sites";
import { requiredCrew } from "./lib/dispatch/crew";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { cadenceDates, dayNumber, dayString, type Cadence } from "./lib/sales/cadence";
import { futureVisits, isDate, todayIn, versionFor, versionsOf } from "./lib/sales/plans";
import { canonical } from "./lib/services/store";
import { optionalText, text } from "./lib/text";

const { companyQuery, managerMutation, managerQuery, ownerMutation } = entitledBuilders({ feature: "commercial_contracts" });

const taskView = (task: ScopeTask) => ({ ...task, when: recurrenceWords(task.recurrence) });

async function planOf(ctx: QueryCtx | MutationCtx, contract: Doc<"serviceContracts">, siteKey: string): Promise<Doc<"recurringPlans"> | null> {
  const setup = await ctx.db.get(contract.setupId);
  const planId = setup?.sites.find((site) => site.key === siteKey)?.planId;
  return planId ? await ctx.db.get(planId) : null;
}

/** The contract behind a service setup: scope, next visits with their tasks, owed work and proposed changes. */
export const forSetup = companyQuery({
  supervisor: true,
  args: { setupId: v.id("serviceSetups") },
  handler: async (ctx, args) => {
    const setup = await owned(ctx, args.setupId);
    const contract = await contractOfSetup(ctx, setup._id);
    if (!contract) return null;
    const versions = await activeVersions(ctx, contract._id);
    const all = await ctx.db
      .query("contractVersions")
      .withIndex("by_contract_version", (q) => q.eq("contractId", contract._id))
      .take(200);
    const today = todayIn(contract.timezone);
    const sites = [];
    for (const site of versions[0]?.sites ?? []) {
      const plan = await planOf(ctx, contract, site.key);
      const tasks = scopeAt(versions, site.key, today) ?? site.tasks;
      const visits = [];
      if (plan) {
        const rows = await ctx.db
          .query("planVisits")
          .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", today))
          .take(40);
        for (const row of rows) {
          if (visits.length >= 6) break;
          if (row.state === "cancelled") continue;
          const items = row.jobId ? await itemsOf(ctx, ctx.companyId, row.jobId) : [];
          visits.push({ date: row.date, jobId: row.jobId ?? null, state: row.state, exception: row.exception ?? null, tasks: items.sort((a, b) => a.order - b.order).map((item) => ({ label: item.label, state: item.state })) });
        }
      }
      sites.push({ key: site.key, label: site.label, started: Boolean(plan), tasks: tasks.map(taskView), visits });
    }
    const owedRows = await ctx.db
      .query("scopeObligations")
      .withIndex("by_company_contract", (q) => q.eq("companyId", ctx.companyId).eq("contractId", contract._id))
      .order("desc")
      .take(60);
    const owed = [];
    for (const row of owedRows) {
      const state = await owedState(ctx, row);
      owed.push({ _id: row._id, task: row.task, siteKey: row.siteKey, period: row.period, dueDate: row.dueDate, state, words: OWED_WORDS[state], reason: row.decision?.reason ?? null });
    }
    return {
      _id: contract._id,
      status: contract.status,
      version: contract.currentVersion,
      sites,
      owed: owed.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.task.localeCompare(b.task)),
      changes: await Promise.all(all.filter((row) => row.change).map(async (row) => ({ version: row.version, by: row.createdBy ? ((await ctx.db.get(row.createdBy))?.name ?? null) : null, state: row.state, effectiveFrom: row.effectiveFrom, siteKey: row.change!.siteKey, reason: row.change!.reason, clientAgreed: row.decision?.clientAgreed ?? null, upcoming: row.state === "active" && row.effectiveFrom > today }))),
      /** A Supervisor reads what was agreed, as the office does, and changes none of it. */ role: ctx.role === "supervisor" ? ("office" as const) : ctx.role,
    };
  },
});

/**
 * One site's month: each date the crew comes, and what is done on it. A visit already made shows its own checklist and what
 * became of each task. Dates past the visits made so far are worked out by the same rule that will make them, and say so.
 */
export const month = companyQuery({
  supervisor: true,
  args: { contractId: v.id("serviceContracts"), siteKey: v.string(), month: v.string() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const first = `${args.month}-01`;
    if (!/^\d{4}-\d{2}$/.test(args.month) || !isDate(first)) throw userError("Choose a month.");
    const next = dayString(dayNumber(first)! + 31).slice(0, 7);
    const last = dayString(dayNumber(`${next}-01`)! - 1);
    const plan = await planOf(ctx, contract, args.siteKey);
    if (!plan) return { days: [], made: false };
    const days: { date: string; jobId: Id<"jobs"> | null; planned: boolean; exception: string | null; minutes: number | null; tasks: { id: string | null; label: string; state: string }[] }[] = [];
    const visits = await ctx.db
      .query("planVisits")
      .withIndex("by_plan_date", (q) => q.eq("planId", plan._id).gte("date", first).lte("date", last))
      .take(62);
    for (const visit of visits) {
      if (visit.state === "cancelled") continue;
      const job = visit.jobId ? await ctx.db.get(visit.jobId) : null;
      const items = visit.jobId ? await itemsOf(ctx, ctx.companyId, visit.jobId) : [];
      days.push({
        date: visit.date,
        jobId: visit.jobId ?? null,
        planned: false,
        exception: visit.exception ?? null,
        minutes: job ? Math.round((job.endsAt - job.startsAt) / 60_000) : null,
        tasks: items.sort((a, b) => a.order - b.order).map((item) => ({ id: item.scopeTaskId ?? null, label: item.label, state: item.state })),
      });
    }
    // Past the dates the plan has worked through, by the same steps it will take (lib/sales/plans.ts generateVisits).
    if (plan.status === "active") {
      const through = plan.generatedThrough ?? dayString(dayNumber(plan.startDate)! - 1);
      const from = through < first ? first : dayString(dayNumber(through)! + 1);
      const until = plan.endDate && plan.endDate < last ? plan.endDate : last;
      const versions = await versionsOf(ctx, plan._id);
      for (let at = dayNumber(from)!; at <= dayNumber(until)!; at += 1) {
        const date = dayString(at);
        const version = versionFor(versions, date);
        if (!version || !cadenceDates(version.cadence as Cadence, version.effectiveFrom, date, date, 1).length) continue;
        const scope = await visitScope(ctx, plan, date, { cadence: version.cadence as Cadence, from: version.effectiveFrom });
        days.push({ date, jobId: null, planned: true, exception: null, minutes: null, tasks: (scope?.items ?? []).map((item) => ({ id: item.scopeTaskId, label: item.label, state: "pending" })) });
      }
    }
    return { days, made: true };
  },
});

function difference(before: ScopeTask[], after: ScopeTask[]) {
  const was = new Map(before.map((task) => [task.id, task]));
  const is = new Set(after.map((task) => task.id));
  return {
    added: after.filter((task) => !was.has(task.id)).map((task) => ({ task: task.task, when: recurrenceWords(task.recurrence) })),
    removed: before.filter((task) => !is.has(task.id)).map((task) => ({ task: task.task, when: recurrenceWords(task.recurrence) })),
    changed: after.flatMap((task) => {
      const old = was.get(task.id);
      return old && canonical(old) !== canonical(task) ? [{ task: task.task, from: recurrenceWords(old.recurrence), to: recurrenceWords(task.recurrence) }] : [];
    }),
  };
}

async function amendment(ctx: (QueryCtx | MutationCtx) & MemberAccess, args: { contractId: Id<"serviceContracts">; siteKey: string; rows: ScopeRow[]; effectiveFrom: string }) {
  const contract = await owned(ctx, args.contractId);
  const versions = await activeVersions(ctx, contract._id);
  const plan = await planOf(ctx, contract, args.siteKey);
  if (!isDate(args.effectiveFrom) || args.effectiveFrom < todayIn(contract.timezone)) throw userError("A change starts today or later.");
  const before = scopeAt(versions, args.siteKey, args.effectiveFrom);
  if (!before) throw userError("That site isn't in this contract.");
  if (args.rows.length > 100) throw userError("A site's scope can hold at most 100 tasks.");
  const { tasks, undated } = readScope(args.rows);
  if (undated.length) throw userError(`Say which day each of these is done: ${undated.join(", ")}.`);
  if (!tasks.length) throw userError("Keep at least one task in the scope.");
  const current = plan ? versionFor(await versionsOf(ctx, plan._id), args.effectiveFrom) : null;
  const never = current ? neverDue(tasks, current.cadence as Cadence) : [];
  if (never.length) throw userError(`The crew never comes on the day chosen for: ${never.join(", ")}.`);
  const visits = plan ? await futureVisits(ctx, plan, args.effectiveFrom) : [];
  return { contract, versions, plan, tasks, diff: difference(before, tasks), visits };
}

/** What a change would do, before anything is written. */
export const previewAmendment = managerQuery({
  args: { contractId: v.id("serviceContracts"), siteKey: v.string(), rows: v.array(scopeRowValidator), effectiveFrom: v.string() },
  handler: async (ctx, args) => {
    const { diff, visits } = await amendment(ctx, args);
    return { ...diff, visits: visits.length, keeps: "The signed agreement, visits before this date and every invoice stay exactly as they are. The price doesn't change." };
  },
});

export const proposeAmendment = managerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), siteKey: v.string(), rows: v.array(scopeRowValidator), effectiveFrom: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const { contract, versions, tasks, diff } = await amendment(ctx, args);
    if (!diff.added.length && !diff.removed.length && !diff.changed.length) throw userError("Nothing is different from the current scope.");
    const reason = text(args.reason, "The reason", 300);
    const all = await ctx.db
      .query("contractVersions")
      .withIndex("by_contract_version", (q) => q.eq("contractId", contract._id))
      .take(200);
    const base = versions[versions.length - 1]!;
    const version = Math.max(...all.map((row) => row.version)) + 1;
    await ctx.db.insert("contractVersions", { companyId: ctx.companyId, contractId: contract._id, version, effectiveFrom: args.effectiveFrom, state: "proposed", sites: base.sites.map((site) => (site.key === args.siteKey ? { ...site, tasks } : site)), change: { siteKey: args.siteKey, from: contract.currentVersion, reason }, createdBy: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.change_proposed", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { version, siteKey: args.siteKey, effectiveFrom: args.effectiveFrom } });
    return { version };
  },
});

/**
 * The Owner's decision. Approving needs how the client agreed, in words. Visits already booked from the date keep their
 * time and crew: only the tasks not yet started on them change.
 */
export const decideAmendment = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), version: v.number(), approve: v.boolean(), clientAgreed: v.optional(v.string()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const row = await ctx.db
      .query("contractVersions")
      .withIndex("by_contract_version", (q) => q.eq("contractId", contract._id).eq("version", args.version))
      .unique();
    if (!row?.change) throw userError("That change no longer exists.");
    if (row.state !== "proposed") throw userError("This change was already decided.");
    const note = optionalText(args.note, "Note", 300);
    const now = Date.now();
    if (!args.approve) {
      await ctx.db.patch(row._id, { state: "declined", decision: { by: ctx.member._id, at: now, ...(note ? { note } : {}) } });
      return { applied: false, visits: 0 };
    }
    const clientAgreed = text(args.clientAgreed ?? "", "How the client agreed", 300);
    if (row.change.from !== contract.currentVersion) throw userError("The scope changed after this was written. Propose the change again from the current scope.");
    if (row.effectiveFrom < todayIn(contract.timezone)) throw userError("The change's start date has passed. Propose it again with a new date.");
    await ctx.db.patch(row._id, { state: "active", decision: { by: ctx.member._id, at: now, clientAgreed, ...(note ? { note } : {}) } });
    await ctx.db.patch(contract._id, { currentVersion: row.version, updatedAt: now });
    const plan = await planOf(ctx, contract, row.change.siteKey);
    const visits = plan ? await rescope(ctx, plan, row.effectiveFrom, byMember(ctx)) : 0;
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.changed", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { version: row.version, effectiveFrom: row.effectiveFrom, visits } });
    return { applied: true, visits };
  },
});

/** Puts the scope now in effect on the visits already booked from a date. Work a person already decided is left alone. */
async function rescope(ctx: MutationCtx, plan: Doc<"recurringPlans">, from: string, actor: Parameters<typeof recordOwed>[5]): Promise<number> {
  const stale = await ctx.db
    .query("scopeObligations")
    .withIndex("by_plan_due", (q) => q.eq("planId", plan._id).gte("dueDate", from))
    .take(200);
  for (const row of stale) {
    if (row.decision || (await owedState(ctx, row)) === "done") continue;
    await closeOwedTask(ctx, plan.companyId, row._id, "The scope of work changed.", actor, "cancelled");
    await ctx.db.delete(row._id);
  }
  const versions = await versionsOf(ctx, plan._id);
  const booked = (await futureVisits(ctx, plan, from)).sort((a, b) => a.visit.date.localeCompare(b.visit.date));
  let changed = 0;
  for (const { visit, job } of booked) {
    const version = versionFor(versions, visit.date);
    const scope = version ? await visitScope(ctx, plan, visit.date, { cadence: version.cadence as Cadence, from: version.effectiveFrom }) : null;
    if (!scope) continue;
    const items = await itemsOf(ctx, plan.companyId, job._id);
    // A task a person moved here belongs to its own decision, not to this date's schedule.
    const movedHere = new Set((await ctx.db.query("scopeObligations").withIndex("by_company_contract", (q) => q.eq("companyId", plan.companyId).eq("contractId", scope.contractId)).take(500)).filter((row) => row.jobId === job._id && row.decision?.kind === "moved").map((row) => row.taskId));
    const kept = items.filter((item) => item.state !== "pending" || !item.scopeTaskId || movedHere.has(item.scopeTaskId));
    for (const item of items) if (!kept.includes(item)) await ctx.db.delete(item._id);
    const there = new Set(kept.map((item) => item.scopeTaskId));
    await addItems(ctx, plan.companyId, job._id, scope.items.filter((item) => !there.has(item.scopeTaskId)), kept.reduce((max, item) => Math.max(max, item.order + 1), 0));
    await followChecklist(ctx, job._id, items);
    await recordOwed(ctx, plan, scope, visit.date, job._id, actor);
    changed += 1;
  }
  return changed;
}

/**
 * Moved work takes its time with it, as it does on the day it normally falls on (lib/sales/plans.ts). Somebody asked or
 * booked agreed to the visit's hours, so theirs aren't changed under them: the person moving the work is told instead.
 */
async function makeRoom(ctx: MutationCtx, job: Doc<"jobs">, personMinutes: number): Promise<{ minutes: number; booked: boolean }> {
  const minutes = Math.ceil(personMinutes / requiredCrew(job));
  const crew = await ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(50);
  const endsAt = job.endsAt + minutes * 60_000;
  const booked = crew.some((row) => row.status === "offered" || row.status === "accepted") || (job.hardDeadlineAt !== undefined && job.hardDeadlineAt < endsAt);
  if (!booked) await ctx.db.patch(job._id, { endsAt });
  return { minutes, booked };
}

/** Monthly or quarterly work without a visit: put it on another visit, or record that it isn't owed this period. */
export const decideOwed = managerMutation({
  fullPlan: true,
  args: { obligationId: v.id("scopeObligations"), decision: v.union(v.object({ kind: v.literal("move"), jobId: v.id("jobs") }), v.object({ kind: v.literal("waive") })), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.obligationId);
    const reason = text(args.reason, "The reason", 300);
    const state = await owedState(ctx, row);
    if (state === "done" || state === "waived") throw userError(state === "done" ? "This is already done." : "This was already waived.");
    const now = Date.now();
    const from = row.jobId ? await ctx.db.get(row.jobId) : null;
    let longer: { minutes: number; booked: boolean } | null = null;
    if (args.decision.kind === "move") {
      const { jobId } = args.decision;
      const visit = await ctx.db
        .query("planVisits")
        .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", jobId))
        .first();
      const job = await owned(ctx, jobId);
      if (visit?.planId !== row.planId || job.status !== "scheduled") throw userError("Choose an upcoming visit to the same site.");
      const versions = await activeVersions(ctx, row.contractId);
      const task = scopeAt(versions, row.siteKey, row.dueDate)?.find((t) => t.id === row.taskId);
      const items = await itemsOf(ctx, ctx.companyId, jobId);
      if (!items.some((item) => item.scopeTaskId === row.taskId)) await addItems(ctx, ctx.companyId, jobId, [{ ...(task?.zone ? { section: task.zone } : {}), label: row.task, requiresPhoto: task?.requiresPhoto ?? false, scopeTaskId: row.taskId, ...(task?.instruction ? { instruction: task.instruction } : {}) }], items.reduce((max, item) => Math.max(max, item.order + 1), 0));
      await followChecklist(ctx, jobId, items);
      await ctx.db.patch(row._id, { jobId, dueDate: visit.date, decision: { kind: "moved", reason, by: ctx.member._id, at: now }, updatedAt: now });
      if (task?.minutes && from?._id !== jobId) longer = await makeRoom(ctx, job, task.minutes);
      await closeOwedTask(ctx, ctx.companyId, row._id, `Moved to the ${visit.date} visit. ${reason}`, byMember(ctx));
    } else {
      await ctx.db.patch(row._id, { decision: { kind: "waived", reason, by: ctx.member._id, at: now }, updatedAt: now });
      await closeOwedTask(ctx, ctx.companyId, row._id, `Not owed this period. ${reason}`, byMember(ctx));
    }
    // It leaves the visit it was on, unless the crew already recorded it there.
    if (from && from.status === "scheduled" && (args.decision.kind === "waive" || from._id !== args.decision.jobId)) {
      const items = await itemsOf(ctx, ctx.companyId, from._id);
      for (const item of items) if (item.scopeTaskId === row.taskId && item.state === "pending") await ctx.db.delete(item._id);
      await followChecklist(ctx, from._id, items);
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.owed_decided", actor: byMember(ctx), subject: { table: "serviceContracts", id: row.contractId }, data: { taskId: row.taskId, period: row.period, decision: args.decision.kind } });
    return { longer };
  },
});

/** How many client buildings are serviced under a contract today. Measured, not limited (lib/commercial/sites.ts). */
export const usage = managerQuery({
  args: {},
  handler: async (ctx) => {
    const row = await siteUsage(ctx, ctx.company);
    // The proposed allowance is told to a company only once it is enforced.
    return { active: row.active.size, planned: row.planned.size, mode: row.mode, allowance: row.mode === "enforce" ? row.allowance : null };
  },
});
