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
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { verifiedPlan } from "./lib/billing/access";
import { isFullPlan } from "./lib/billing/catalog";
import { enqueue } from "./lib/google/jobs";
import { openReview, removePassages } from "./lib/knowledge/store";
import { knowledgeChoices, knowledgeConnections } from "./knowledgeDrive";
import { endRead } from "./knowledgeSources";

const DAY = 86_400_000;
/** A source read by a person or a sync within this long is not read again by the daily pass. */
const FRESH_MS = 20 * 60 * 60 * 1000;
/** The day's reads are spread over this window, so one company's pages don't all go at once. */
const SPREAD_MS = 2 * 60 * 60 * 1000;
/** Web pages and calls read again per kind and state per day; the rest, oldest first, the next day. */
const REREADS_PER_DAY = 200;
/**
 * A source "processing" or "queued" this long was stopped part way (its worker failed): it is released, never left stuck.
 * A file someone added is read at once, so an hour is enough. Pages and Drive files wait their turn for up to two hours.
 */
export const UPLOAD_STUCK_MS = 60 * 60 * 1000;
export const STUCK_MS = 6 * 60 * 60 * 1000;
const stuck = (source: Doc<"knowledgeSources">, now: number) => (source.status === "processing" || source.status === "queued") && source.updatedAt <= now - (source.kind === "upload" ? UPLOAD_STUCK_MS : STUCK_MS);
/** Entries checked per step for review dates and expiry; more continue in scheduled steps. */
const ENTRY_PAGE = 200;

/** The key of the daily Drive read: one per choice per day, so the pass never queues the same read twice. */
export const dailySyncKey = (resourceId: string, at: number) => `knowledge_import:${resourceId}:day:${Math.floor(at / DAY)}`;

/** Whether the company may have Selestial read its sources on its own: a full plan, not stopped for an unpaid bill. */
function mayReadOnItsOwn(company: Doc<"companies"> | null): company is Doc<"companies"> {
  if (!company || company.billingStoppedAt !== undefined) return false;
  const plan = verifiedPlan(company);
  return !plan || isFullPlan(plan);
}

/** Queues today's re-reads of a company's Drive choices and web pages. Returns how many were queued. */
export async function rereadSources(ctx: MutationCtx, companyId: Doc<"companies">["_id"], now: number): Promise<{ drive: number; web: number; calls: number }> {
  const company = await ctx.db.get(companyId);
  if (!mayReadOnItsOwn(company)) return { drive: 0, web: 0, calls: 0 };
  let drive = 0;
  // Drive picks and spreadsheets sent to knowledge from Google Sheets, each read with its own connection.
  const connections = (await knowledgeConnections(ctx, companyId)).filter((c) => c.status === "connected");
  if (connections.length) {
    const choices = (await knowledgeChoices(ctx, companyId, connections)).filter((r) => r.access !== "lost");
    for (const [i, resource] of choices.entries()) {
      const queued = await enqueue(ctx, { companyId, connectionId: resource.connectionId, kind: "knowledge_import", key: dailySyncKey(resource._id, now), payload: { resourceId: resource._id, scheduled: true }, at: now + ((i * 7 * 60_000) % SPREAD_MS) });
      if (!queued.repeated) drive += 1;
    }
  }
  let web = 0;
  let calls = 0;
  // Oldest read first, by kind, so uploads (never re-read) can't crowd pages and calls out of the day's pass.
  for (const kind of ["web", "call"] as const) {
    for (const status of ["ready", "temporary_error"] as const) {
      const rows = await ctx.db
        .query("knowledgeSources")
        .withIndex("by_company_kind_status_synced", (q) => q.eq("companyId", companyId).eq("kind", kind).eq("status", status).lt("syncedAt", now - FRESH_MS))
        .take(REREADS_PER_DAY);
      for (const source of rows) {
        if ((source.syncedAt ?? source.createdAt) > now - FRESH_MS) continue;
        const delay = ((web + calls) * 3 * 60_000) % SPREAD_MS;
        if (kind === "call") {
          // Read again from Selestial's own record of the call, each in its own step: a long transcript is a large write.
          if (status !== "ready") continue;
          await ctx.scheduler.runAfter(delay, internal.knowledgeCalls.refresh, { sourceId: source._id });
          calls += 1;
          continue;
        }
        await ctx.db.patch(source._id, { status: "queued", updatedAt: now });
        await ctx.scheduler.runAfter(delay, internal.knowledgeWeb.read, { sourceId: source._id });
        web += 1;
      }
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

/** One page of approved entries whose review date passed: each gets one "Due for review" item for that date. */
async function duePage(ctx: MutationCtx, companyId: Id<"companies">, now: number, cursor: string | null): Promise<{ opened: number; cursor: string; done: boolean }> {
  const page = await ctx.db.query("knowledgeEntries").withIndex("by_company_review_due", (q) => q.eq("companyId", companyId).gt("reviewDueAt", 0).lte("reviewDueAt", now)).paginate({ cursor, numItems: ENTRY_PAGE });
  let opened = 0;
  for (const entry of page.page) {
    if (entry.status !== "approved" || entry.reviewDueAt === undefined) continue;
    await openReview(ctx, { companyId, kind: "review_due", key: `due:${entry._id}:${entry.reviewDueAt}`, entryId: entry._id, detail: { kind: "review_due", dueAt: entry.reviewDueAt }, access: entry.access });
    opened += 1;
  }
  return { opened, cursor: page.continueCursor, done: page.isDone };
}

/** One page of approved entries: those past their "effective until" date leave the search index. */
async function expiryPage(ctx: MutationCtx, companyId: Id<"companies">, now: number, cursor: string | null): Promise<{ expired: number; cursor: string; done: boolean }> {
  const page = await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "approved")).paginate({ cursor, numItems: ENTRY_PAGE });
  let expired = 0;
  for (const entry of page.page) {
    if (entry.effectiveUntil === undefined || entry.effectiveUntil > now) continue;
    const indexed = await ctx.db.query("knowledgePassages").withIndex("by_company_entry", (q) => q.eq("companyId", companyId).eq("entryId", entry._id)).first();
    if (!indexed) continue;
    await removePassages(ctx, entry);
    await openReview(ctx, { companyId, kind: "review_due", key: `expired:${entry._id}:${entry.effectiveUntil}`, entryId: entry._id, detail: { kind: "review_due", dueAt: entry.effectiveUntil, expired: true }, access: entry.access });
    expired += 1;
  }
  return { expired, cursor: page.continueCursor, done: page.isDone };
}

/**
 * Sources left "processing" or "queued" by a worker that stopped part way (a crash, a timeout outside Selestial's
 * control) are released. A paid read ends as a failed attempt: its hold is released, nothing is charged, a
 * transcription the provider may have billed is recorded as uncertain, and after MAX_ATTEMPTS it stops asking.
 * Anything else keeps what was read before and is read again in the next daily pass where that happens.
 */
async function releaseSource(ctx: MutationCtx, source: Doc<"knowledgeSources">, now: number): Promise<void> {
  const companyId = source.companyId;
  const extraction = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", companyId).eq("sourceId", source._id)).order("desc").first();
  if (extraction?.status === "extracting" && (extraction.credits ?? 0) > 0) {
    // Words already held for a longer recording mean the provider wasn't called this time.
    await endRead(ctx, extraction, { note: "Reading stopped before it finished. Nothing was charged. You can give the go-ahead again.", retryable: true, providerMayHaveBilled: !extraction.heldTranscript });
  } else {
    if (extraction?.status === "extracting") await ctx.db.patch(extraction._id, { status: "failed", error: "Reading stopped before it finished.", updatedAt: now });
    // An earlier reading that is still kept counts, whatever happened to the newest attempt.
    const readBefore =
      extraction?.status === "ready" ||
      (await ctx.db
        .query("knowledgeExtractions")
        .withIndex("by_company_source", (q) => q.eq("companyId", companyId).eq("sourceId", source._id))
        .filter((q) => q.eq(q.field("status"), "ready"))
        .first()) !== null;
    // Calls are read again daily only when ready; pages and Drive files also when temporarily failed.
    const next = !readBefore ? "failed" : source.kind === "call" ? "ready" : "temporary_error";
    const note = !readBefore
      ? "Reading stopped before it finished. Remove it and add it again."
      : source.kind === "upload"
        ? "Reading stopped before it finished. What was read before is kept."
        : "Reading stopped before it finished. What was read before is kept, and it is read again tomorrow.";
    await ctx.db.patch(source._id, { status: next, statusNote: note, updatedAt: now });
  }
}

/** One source found every ten minutes by convex/stuckWork.ts, so a person isn't left on "Reading…" until the daily pass. */
export const releaseOne = internalMutation({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args): Promise<boolean> => {
    const source = await ctx.db.get(args.sourceId);
    const now = Date.now();
    if (!source || !stuck(source, now)) return false;
    await releaseSource(ctx, source, now);
    return true;
  },
});

async function releaseStuck(ctx: MutationCtx, companyId: Id<"companies">, now: number): Promise<number> {
  let released = 0;
  for (const status of ["processing", "queued"] as const) {
    const rows = await ctx.db.query("knowledgeSources").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(200);
    for (const source of rows) {
      if (!stuck(source, now)) continue;
      await releaseSource(ctx, source, now);
      released += 1;
    }
  }
  return released;
}

export const company = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const due = await duePage(ctx, args.companyId, now, null);
    if (!due.done) await ctx.scheduler.runAfter(0, internal.knowledgeMaintenance.moreEntries, { companyId: args.companyId, pass: "due", cursor: due.cursor, now });
    const expiry = await expiryPage(ctx, args.companyId, now, null);
    if (!expiry.done) await ctx.scheduler.runAfter(0, internal.knowledgeMaintenance.moreEntries, { companyId: args.companyId, pass: "expiry", cursor: expiry.cursor, now });
    const released = await releaseStuck(ctx, args.companyId, now);
    const reread = await rereadSources(ctx, args.companyId, now);
    return { opened: due.opened, expired: expiry.expired, released, reread };
  },
});

/** The next page of review dates or expiry, for a company with more approved entries than one step reads. */
export const moreEntries = internalMutation({
  args: { companyId: v.id("companies"), pass: v.union(v.literal("due"), v.literal("expiry")), cursor: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const page = args.pass === "due" ? await duePage(ctx, args.companyId, args.now, args.cursor) : await expiryPage(ctx, args.companyId, args.now, args.cursor);
    if (!page.done) await ctx.scheduler.runAfter(0, internal.knowledgeMaintenance.moreEntries, { ...args, cursor: page.cursor });
    return null;
  },
});
