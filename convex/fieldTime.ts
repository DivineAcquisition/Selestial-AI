/**
 * Time records for the office: the correction requests waiting for a decision, a person's decision on one, a
 * direct correction, and the sweep that flags sessions left open (lib/field/time.ts).
 *
 * Time records are not pay. Team Pay reads them for "worked" minutes and the Owner still approves every
 * earning; nothing here approves, changes or pays an earning.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { managerMutation, managerQuery } from "./lib/builders";
import { notFound } from "./lib/errors";
import { decideCorrection, flagMissingCheckouts, officeCorrect } from "./lib/field/time";

/**
 * Every 30 minutes: a cleaner checked in before time records existed gets their open session, and open work
 * sessions well past their visit's end get a "missing check-out" flag.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Visits under way: anyone checked in before time records shipped gets the open session their check-in started,
    // so the backfill needs no manual run on a deployment.
    await adoptOpenCheckIns(ctx, now);
    return flagMissingCheckouts(ctx, now);
  },
});

const DAY = 86_400_000;

/** Visits that started in the last two days and are still in progress: each checked-in cleaner without a session gets one. */
async function adoptOpenCheckIns(ctx: MutationCtx, now: number): Promise<number> {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_status_start", (q) => q.eq("status", "in_progress").gte("startsAt", now - 2 * DAY))
    .order("desc")
    .take(200);
  let created = 0;
  for (const job of jobs) {
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
      .take(20);
    for (const assignment of rows) if (assignment.status === "accepted" && (await openSessionFor(ctx, assignment))) created += 1;
  }
  return created;
}

/** Creates the open work session a checked-in, unsubmitted cleaner should have. False when there is nothing to do. */
async function openSessionFor(ctx: MutationCtx, assignment: Doc<"assignments">): Promise<boolean> {
  if (!assignment.checkIn || assignment.completion) return false;
  const existing = await ctx.db
    .query("timeEntries")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", assignment.companyId).eq("assignmentId", assignment._id))
    .first();
  if (existing) return false;
  const at = assignment.checkIn.at;
  const position = assignment.checkIn.lat !== undefined && assignment.checkIn.lng !== undefined ? { lat: assignment.checkIn.lat, lng: assignment.checkIn.lng } : undefined;
  await ctx.db.insert("timeEntries", { companyId: assignment.companyId, jobId: assignment.jobId, assignmentId: assignment._id, cleanerId: assignment.cleanerId, kind: "work", startedAt: at, startVia: "link", startPosition: position, revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
  return true;
}

/** Correction requests waiting for the office, oldest first, with what they would change. */
export const pending = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("timeCorrections")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "pending"))
      .take(100);
    const out = [];
    for (const row of rows) {
      const cleaner = await ctx.db.get(row.cleanerId);
      const job = await ctx.db.get(row.jobId);
      const entry = row.entryId ? await ctx.db.get(row.entryId) : null;
      out.push({
        id: row._id,
        jobId: row.jobId,
        assignmentId: row.assignmentId,
        cleaner: cleaner?.name ?? "A cleaner",
        jobStartsAt: job?.startsAt ?? null,
        kind: row.kind,
        current: entry ? { startedAt: entry.startedAt, endedAt: entry.endedAt ?? null } : null,
        requested: row.requested,
        reason: row.reason,
        via: row.via,
        requestedAt: row.requestedAt,
        stale: entry !== null && row.entryRevision !== undefined && entry.revision !== row.entryRevision,
      });
    }
    return out;
  },
});

/** A person approves or declines a cleaner's correction. A decline needs a note the cleaner reads. */
export const decide = managerMutation({
  fullPlan: true,
  args: { correctionId: v.id("timeCorrections"), approve: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.correctionId);
    if (!row || row.companyId !== ctx.companyId) notFound();
    await decideCorrection(ctx, row, { approve: args.approve, note: args.note, memberId: ctx.member._id });
    return null;
  },
});

/** An Owner or Manager corrects a cleaner's time on a visit directly, with a reason. Kept as an approved correction. */
export const correct = managerMutation({
  fullPlan: true,
  args: {
    assignmentId: v.id("assignments"),
    entryId: v.optional(v.id("timeEntries")),
    kind: v.union(v.literal("work"), v.literal("break")),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const assignment = await ctx.db.get(args.assignmentId);
    const job = assignment ? await ctx.db.get(assignment.jobId) : null;
    const cleaner = assignment ? await ctx.db.get(assignment.cleanerId) : null;
    if (!assignment || !job || !cleaner || assignment.companyId !== ctx.companyId || job.companyId !== ctx.companyId) notFound();
    const row = await officeCorrect(ctx, { assignment, job, cleaner, company: ctx.company }, { entryId: args.entryId, kind: args.kind, startedAt: args.startedAt, endedAt: args.endedAt, reason: args.reason, memberId: ctx.member._id });
    return { correctionId: row._id };
  },
});

/**
 * One-time backfill, run after deploying time records: a cleaner already checked in (and not yet submitted)
 * when this shipped gets the open work session their check-in started, so they can check out. Finished visits
 * need nothing: their earnings read check-in to submitting, exactly as before. Idempotent and paged. The sweep does
 * the same for visits of the last two days on its own; this reaches older ones, run with
 * `npx convex run fieldTime:backfillOpenSessions`, and it schedules its own next page.
 */
export const backfillOpenSessions = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ created: number; done: boolean }> => {
    const page = await ctx.db
      .query("assignments")
      .withIndex("by_status_respondBy", (q) => q.eq("status", "accepted"))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    let created = 0;
    for (const assignment of page.page) if (await openSessionFor(ctx, assignment)) created += 1;
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.fieldTime.backfillOpenSessions, { cursor: page.continueCursor });
    return { created, done: page.isDone };
  },
});
