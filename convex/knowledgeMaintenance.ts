/**
 * Keeping Company Knowledge current (docs/knowledge/00-architecture.md, section 10). Once a day:
 * - An approved entry whose review date passed gets one "Due for review" item for that date. Its approved words
 *   keep working: a date alone never takes knowledge away. Confirming it ("Still right") sets the next date.
 * - An entry whose "effective until" date passed leaves the search index (retrieval already ignores it from that
 *   moment), and its Owner or Manager is told, so nothing stale lingers in a derived copy.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { openReview, removePassages } from "./lib/knowledge/store";

export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const company of page.page) await ctx.scheduler.runAfter(0, internal.knowledgeMaintenance.company, { companyId: company._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.knowledgeMaintenance.sweep, { cursor: page.continueCursor });
    return null;
  },
});

export const company = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const due = await ctx.db.query("knowledgeEntries").withIndex("by_company_review_due", (q) => q.eq("companyId", args.companyId).gt("reviewDueAt", 0).lte("reviewDueAt", now)).take(100);
    let opened = 0;
    for (const entry of due) {
      if (entry.status !== "approved" || entry.reviewDueAt === undefined) continue;
      await openReview(ctx, { companyId: args.companyId, kind: "review_due", key: `due:${entry._id}:${entry.reviewDueAt}`, entryId: entry._id, detail: { kind: "review_due", dueAt: entry.reviewDueAt }, access: entry.access });
      opened += 1;
    }
    const approved = await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", args.companyId).eq("status", "approved")).take(1000);
    let expired = 0;
    for (const entry of approved) {
      if (entry.effectiveUntil === undefined || entry.effectiveUntil > now) continue;
      const indexed = await ctx.db.query("knowledgePassages").withIndex("by_company_entry", (q) => q.eq("companyId", args.companyId).eq("entryId", entry._id)).first();
      if (!indexed) continue;
      await removePassages(ctx, entry);
      await openReview(ctx, { companyId: args.companyId, kind: "review_due", key: `expired:${entry._id}:${entry.effectiveUntil}`, entryId: entry._id, detail: { kind: "review_due", dueAt: entry.effectiveUntil, expired: true }, access: entry.access });
      expired += 1;
    }
    return { opened, expired };
  },
});
