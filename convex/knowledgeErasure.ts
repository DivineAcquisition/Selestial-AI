/**
 * Erasing a client or cleaner from Company Knowledge, one page at a time (lib/knowledge/erase.ts). Each step reads
 * one page of one table from the job's row and schedules the next, through every phase, until the last page of the
 * last one, then deletes the row. Only the row's id travels through the scheduler.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { ERASE_PHASES, erasePage } from "./lib/knowledge/erase";

/** Gap ids carried from the gaps phase to the replies phase. More are not expected. */
const MAX_CARRIED = 5000;
/** A job not moved on for this long stopped part way (a step failed): the hourly pass starts it again. */
const STALLED_MS = 15 * 60 * 1000;
/** After this many restarts a job is reported in the logs on every pass, until it finishes. */
const REPORT_AFTER = 3;

const phaseValidator = v.union(v.literal("calls"), v.literal("gaps"), v.literal("replies"), v.literal("uses"), v.literal("versions"), v.literal("previews"));

export const step = internalMutation({
  args: {
    jobId: v.optional(v.id("knowledgeErasures")),
    // A step scheduled before erasures had a job row carried the job itself; it moves into a row here.
    companyId: v.optional(v.id("companies")),
    name: v.optional(v.string()),
    replacement: v.optional(v.string()),
    records: v.optional(v.array(v.string())),
    ownWords: v.optional(v.boolean()),
    phase: v.optional(phaseValidator),
    cursor: v.optional(v.union(v.string(), v.null())),
    erasedGaps: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    let jobId = args.jobId;
    if (!jobId) {
      if (!args.companyId || args.name === undefined || args.replacement === undefined || !args.records || args.ownWords === undefined || !args.phase) return null;
      const now = Date.now();
      // That older chain had stopped calls in the erasure itself; it starts again from calls to be sure.
      jobId = await ctx.db.insert("knowledgeErasures", { companyId: args.companyId, name: args.name, replacement: args.replacement, records: args.records, ownWords: args.ownWords, phase: "calls", cursor: null, erasedGaps: args.erasedGaps ?? [], resumed: 0, startedAt: now, updatedAt: now });
    }
    const job = await ctx.db.get(jobId);
    if (!job) return null;
    const page = await erasePage(ctx, job);
    const erasedGaps = [...job.erasedGaps, ...page.blankedGaps].slice(0, MAX_CARRIED);
    const next = ERASE_PHASES[ERASE_PHASES.indexOf(job.phase) + 1];
    if (page.done && !next) {
      await ctx.db.delete(jobId);
      return null;
    }
    await ctx.db.patch(jobId, page.done ? { phase: next, cursor: null, erasedGaps, updatedAt: Date.now() } : { cursor: page.cursor, erasedGaps, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.knowledgeErasure.step, { jobId });
    return null;
  },
});

/** Hourly: an erasure whose step failed is started again from its last page, and reported if it keeps failing. */
export const resume = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const stalled = await ctx.db.query("knowledgeErasures").withIndex("by_updated", (q) => q.lt("updatedAt", now - STALLED_MS)).take(50);
    for (const job of stalled) {
      const resumed = job.resumed + 1;
      // Ids only: the job holds the erased name, which never goes to a log.
      if (resumed > REPORT_AFTER) console.error(`Company Knowledge erasure ${job._id} (company ${job.companyId}) has stopped ${resumed} times, at ${job.phase}.`);
      await ctx.db.patch(job._id, { resumed, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.knowledgeErasure.step, { jobId: job._id });
    }
    return stalled.length;
  },
});
