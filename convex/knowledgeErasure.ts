/**
 * Erasing a client or cleaner from Company Knowledge, one page at a time (lib/knowledge/erase.ts). Each step reads
 * one page of one table and schedules the next, through every phase, until the last page of the last one.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { ERASE_PHASES, erasePage } from "./lib/knowledge/erase";

/** Gap ids carried from the first phase to the second, to find replies made from them. More are not expected. */
const MAX_CARRIED = 5000;

export const step = internalMutation({
  args: {
    companyId: v.id("companies"),
    name: v.string(),
    replacement: v.string(),
    records: v.array(v.string()),
    ownWords: v.boolean(),
    phase: v.union(v.literal("gaps"), v.literal("replies"), v.literal("uses"), v.literal("versions"), v.literal("previews")),
    cursor: v.union(v.string(), v.null()),
    erasedGaps: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const page = await erasePage(ctx, args);
    const erasedGaps = [...args.erasedGaps, ...page.blankedGaps].slice(0, MAX_CARRIED);
    const next = ERASE_PHASES[ERASE_PHASES.indexOf(args.phase) + 1];
    if (!page.done) await ctx.scheduler.runAfter(0, internal.knowledgeErasure.step, { ...args, cursor: page.cursor, erasedGaps });
    else if (next) await ctx.scheduler.runAfter(0, internal.knowledgeErasure.step, { ...args, phase: next, cursor: null, erasedGaps });
    return null;
  },
});
