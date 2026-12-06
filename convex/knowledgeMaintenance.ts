/**
 * Keeping Company Knowledge current (docs/knowledge/00-architecture.md, section 10). Once a day:
 * - An approved entry whose review date passed gets one "Due for review" item for that date. Its approved words
 *   keep working: a date alone never takes knowledge away. Confirming it ("Still right") sets the next date.
 * - An entry whose "effective until" date passed leaves the search index (retrieval already ignores it from that
 *   moment), and its Owner or Manager is told, so nothing stale lingers in a derived copy.
 * - Google Drive choices and web pages are read again (the owner's decision of December 6, 2026: daily). Unchanged
 *   files cost nothing and change nothing. Free catching up happens on its own; anything that costs credits (reading
 *   a PDF with AI, drafting again with Selestial) waits in Needs review for an Owner's or Manager's go-ahead.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { verifiedPlan } from "./lib/billing/access";
import { isFullPlan } from "./lib/billing/catalog";
import { activeConnection } from "./lib/google/connection";
import { enqueue } from "./lib/google/jobs";
import { openReview, removePassages } from "./lib/knowledge/store";
import { refreshCall } from "./knowledgeCalls";

const DAY = 86_400_000;
/** A source read by a person or a sync within this long is not read again by the daily pass. */
const FRESH_MS = 20 * 60 * 60 * 1000;
/** The day's reads are spread over this window, so one company's pages don't all go at once. */
const SPREAD_MS = 2 * 60 * 60 * 1000;

/** The key of the daily Drive read: one per choice per day, so the pass never queues the same read twice. */
export const dailySyncKey = (resourceId: string, at: number) => `knowledge_import:${resourceId}:day:${Math.floor(at / DAY)}`;

/** Whether the company may have Selestial read its sources on its own: a full plan, not locked for an unpaid bill. */
function mayReadOnItsOwn(company: Doc<"companies"> | null): company is Doc<"companies"> {
  if (!company || company.billingLockedAt !== undefined) return false;
  const plan = verifiedPlan(company);
  return !plan || isFullPlan(plan);
}

/** Queues today's re-reads of a company's Drive choices and web pages. Returns how many were queued. */
export async function rereadSources(ctx: MutationCtx, companyId: Doc<"companies">["_id"], now: number): Promise<{ drive: number; web: number; calls: number }> {
  const company = await ctx.db.get(companyId);
  if (!mayReadOnItsOwn(company)) return { drive: 0, web: 0, calls: 0 };
  let drive = 0;
  const connection = await activeConnection(ctx, companyId, "drive");
  if (connection?.status === "connected") {
    const choices = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "drive_source")).take(100)).filter((r) => r.connectionId === connection._id && r.access !== "lost");
    for (const [i, resource] of choices.entries()) {
      const queued = await enqueue(ctx, { companyId, connectionId: connection._id, kind: "knowledge_import", key: dailySyncKey(resource._id, now), payload: { resourceId: resource._id, scheduled: true }, at: now + ((i * 7 * 60_000) % SPREAD_MS) });
      if (!queued.repeated) drive += 1;
    }
  }
  let web = 0;
  let calls = 0;
  for (const status of ["ready", "temporary_error"] as const) {
    const rows = await ctx.db.query("knowledgeSources").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(500);
    for (const source of rows) {
      if ((source.syncedAt ?? source.createdAt) > now - FRESH_MS) continue;
      // A call is read again from Selestial's own record of it: no network, so it happens here.
      if (source.kind === "call") {
        if ((await refreshCall(ctx, source)) !== "skipped") calls += 1;
        continue;
      }
      if (source.kind !== "web") continue;
      await ctx.db.patch(source._id, { status: "queued", updatedAt: now });
      await ctx.scheduler.runAfter((web * 3 * 60_000) % SPREAD_MS, internal.knowledgeWeb.read, { sourceId: source._id });
      web += 1;
    }
  }
  return { drive, web, calls };
}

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
    const reread = await rereadSources(ctx, args.companyId, now);
    return { opened, expired, reread };
  },
});
