/**
 * Reading objectives for a chat: the list, and one objective explained from its records ("Why are we behind?").
 * Only reads. An explanation never starts, changes or charges for anything.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Access } from "../../agents/chat/start";
import { byImportance, mayRead, OPEN_FOR_COMPANY, readable, revisionOf, rowOf } from "./engine";
import { dayWords } from "./metrics";

export async function listForChat(ctx: QueryCtx | MutationCtx, access: Access) {
  const rows = [];
  for (const lifecycle of ["active", "paused", "draft"] as const) {
    const page = await ctx.db
      .query("objectives")
      .withIndex("by_company_lifecycle_updated", (q) => q.eq("companyId", access.companyId).eq("lifecycle", lifecycle))
      .order("desc")
      .take(OPEN_FOR_COMPANY);
    rows.push(...page.filter((row) => mayRead(access, row)).map(rowOf));
  }
  return rows.sort(byImportance).map((row) => ({ objectiveId: row.id, title: row.title, status: row.lifecycleWords, health: row.healthWords, progress: `${row.gained} of ${row.needed}`, by: row.deadlineDay ? dayWords(row.deadlineDay) : null, needsYou: row.blocker?.words ?? null, link: `/app/objectives/${row.id}` }));
}

export async function explainForChat(ctx: QueryCtx | MutationCtx, access: Access, objectiveId: Id<"objectives">) {
  const objective = await readable(ctx, access, objectiveId);
  if (!objective) return null;
  const row = rowOf(objective);
  const active = objective.activeRevision !== undefined ? await revisionOf(ctx, objective._id, objective.activeRevision) : null;
  const events = await ctx.db
    .query("objectiveEvents")
    .withIndex("by_objective_at", (q) => q.eq("objectiveId", objective._id))
    .order("desc")
    .take(8);
  return {
    objectiveId: objective._id,
    title: objective.title,
    asked: objective.request,
    status: row.lifecycleWords,
    health: row.healthWords,
    whyThisHealth: objective.progress?.healthWhy ?? null,
    progress: { counted: row.gained, needed: row.needed, baseline: objective.baseline?.value ?? null, measuredAt: objective.current?.at ?? null, complete: objective.current?.complete ?? null },
    deadline: objective.deadlineDay ? dayWords(objective.deadlineDay) : null,
    inProgress: objective.progress?.funnel ?? [],
    needsYou: objective.blocker ? { what: objective.blocker.words, impact: objective.blocker.impact, where: objective.blocker.action?.href ?? null } : null,
    nextStep: objective.nextStep ?? null,
    steps: active?.steps.map((s) => ({ title: s.title, state: s.state })) ?? [],
    youDecide: objective.ownerKeeps,
    result: objective.result ?? null,
    summary: objective.summary ?? null,
    recent: events.map((e) => ({ at: e.at, what: e.words })),
    link: `/app/objectives/${objective._id}`,
  };
}
