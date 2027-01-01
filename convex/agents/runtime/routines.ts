/**
 * Repeating agent work (the Owner's direction, December 11, 2026): an agent asked to do something on a schedule
 * ("every Monday, check for quiet customers") keeps a routine. Each time it is due, `fire` starts a run with the note,
 * for the person who asked, under every check a run has (switched off, paused, kill switches, plan, daily limits): if
 * the agent can't start then, that time is skipped and the routine carries on. A routine ends at its end date, after
 * its number of runs, or when a person stops it (agentRuntime.ts stopRoutine).
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { personStopReason } from "./person";
import { enqueueAgentRun } from "./runs";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** The most runs one routine makes, and the longest it lasts. */
export const MAX_ROUTINE_RUNS = 104;
export const MAX_ROUTINE_DAYS = 366;
/** The most routines one company keeps running at once. */
export const MAX_ACTIVE_ROUTINES = 25;

export async function startRoutine(
  ctx: MutationCtx,
  input: { run: Doc<"agentRuns">; agent: Agent; note: string; everyHours: number; firstInHours: number; forDays: number },
): Promise<{ ok: true; routineId: Id<"agentRoutines">; nextAt: number; until: number } | { ok: false; why: string }> {
  const active = await ctx.db
    .query("agentRoutines")
    .withIndex("by_company_active", (q) => q.eq("companyId", input.run.companyId).eq("active", true))
    .take(MAX_ACTIVE_ROUTINES + 1);
  if (active.length >= MAX_ACTIVE_ROUTINES) return { ok: false, why: `This company already has ${MAX_ACTIVE_ROUTINES} repeating tasks. Stop one in Settings › Agent permissions first.` };
  const now = Date.now();
  const nextAt = now + Math.round(input.firstInHours * HOUR);
  const until = now + Math.round(Math.min(input.forDays, MAX_ROUTINE_DAYS) * DAY);
  const routineId = await ctx.db.insert("agentRoutines", {
    companyId: input.run.companyId,
    agent: input.agent,
    note: input.note.slice(0, 1500),
    everyHours: input.everyHours,
    nextAt,
    until,
    timesRun: 0,
    active: true,
    ...(input.run.requestedBy ? { requestedBy: input.run.requestedBy } : {}),
    createdByRun: input.run._id,
    createdAt: now,
  });
  await ctx.scheduler.runAt(nextAt, internal.agents.runtime.routines.fire, { routineId });
  return { ok: true, routineId, nextAt, until };
}

export const fire = internalMutation({
  args: { routineId: v.id("agentRoutines") },
  handler: async (ctx, args) => {
    const routine = await ctx.db.get(args.routineId);
    if (!routine || !routine.active) return null;
    const now = Date.now();
    // A late or repeated wake-up never runs it twice for one time.
    if (now < routine.nextAt - 60_000) return null;
    if (now > routine.until || routine.timesRun >= MAX_ROUTINE_RUNS) {
      await ctx.db.patch(routine._id, { active: false, stoppedAt: now });
      return null;
    }
    // A routine works for the person who asked for it. Once they no longer have access, it stops for good: nobody is
    // left to stop it from Settings on their behalf, and its runs would be refused anyway (person.ts).
    const gone = await personStopReason(ctx, routine, [routine.agent]);
    if (gone) {
      await ctx.db.patch(routine._id, { active: false, stoppedAt: now, stoppedWhy: gone });
      return null;
    }
    const occurrence = routine.timesRun + 1;
    await enqueueAgentRun(ctx, {
      companyId: routine.companyId,
      agent: routine.agent,
      trigger: { kind: "schedule", name: "agent.routine", ref: { table: "agentRuns", id: routine.createdByRun } },
      entityKey: `routine:${routine._id}`,
      dedupKey: `routine:${routine._id}:${occurrence}`,
      goal: `Your repeating task (time ${occurrence}, every ${routine.everyHours >= 24 && routine.everyHours % 24 === 0 ? `${routine.everyHours / 24} day${routine.everyHours === 24 ? "" : "s"}` : `${routine.everyHours} hours`}): ${routine.note}`,
      ...(routine.requestedBy ? { requestedBy: routine.requestedBy } : {}),
    });
    const nextAt = routine.nextAt + routine.everyHours * HOUR;
    const done = nextAt > routine.until || occurrence >= MAX_ROUTINE_RUNS;
    await ctx.db.patch(routine._id, { timesRun: occurrence, nextAt, ...(done ? { active: false, stoppedAt: now } : {}) });
    if (!done) await ctx.scheduler.runAt(Math.max(nextAt, now + 60_000), internal.agents.runtime.routines.fire, { routineId: routine._id });
    return null;
  },
});
