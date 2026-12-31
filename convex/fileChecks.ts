/**
 * Inspecting uploaded files (convex/lib/files/intake.ts, docs/operations/09-file-intake.md).
 *
 * The scanner is the same one applicant briefs use (convex/lib/recruiter/fileScan.ts): the ClamAV service in
 * scripts/file-scanner, reached with FILE_SCAN_URL and FILE_SCAN_TOKEN. One setting turns scanning on for
 * every upload path. Without it, files are recorded "not_scanned", never "clean". An answer without an explicit
 * verdict, a timeout or an error is tried again up to SCAN_RETRIES times, then recorded "scan_failed" and held.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { companyMutation, staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { gateOf, LEGACY_CHECKED, QUARANTINE_DAYS, QUARANTINED, SCAN_RETRY_DELAYS_MS, servable, STATUS_WORDS, type FileStatus } from "./lib/files/intake";
import { inspectNow } from "./lib/files/inspect";
import { allow } from "./lib/rateLimit";
import { scannerConfigured } from "./lib/recruiter/fileScan";
import { noteSecuritySignal } from "./lib/security/record";

const DAY = 24 * 60 * 60 * 1000;
/** A legacy file is one stored before this long ago, so an upload in the middle of being kept is never taken for one. */
const LEGACY_AFTER_MS = 3 * 60 * 60 * 1000;
const LEGACY_PAGE = 100;

export const checkFor = internalQuery({
  args: { checkId: v.id("fileChecks") },
  handler: (ctx, args) => ctx.db.get(args.checkId),
});

export const settle = internalMutation({
  args: { checkId: v.id("fileChecks"), status: v.string(), detected: v.optional(v.string()), scanner: v.optional(v.string()), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.checkId);
    if (!row || row.status !== "checking") return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { status: args.status as FileStatus, detected: args.detected, scanner: args.scanner, reason: args.reason?.slice(0, 300), checkedAt: now, updatedAt: now });
    // A virus found, or contents that are not what the file claimed to be: a security event, by kinds only (never a name).
    if (args.status === "infected" || args.status === "rejected") {
      const detail = args.status === "infected" ? `policy=${row.policy} · source=${row.source}` : `policy=${row.policy} · source=${row.source} · declared=${row.declaredType || "none"} · looks=${args.detected ?? "unknown"}`;
      await noteSecuritySignal(ctx, { signal: args.status === "infected" ? "file.infected" : "file.type_mismatch", ...(row.companyId ? { companyId: row.companyId } : {}), subject: { table: "fileChecks", id: row._id }, detail });
    }
    return null;
  },
});

/**
 * A scan that didn't finish: tried again after a wait, the file held meanwhile. Only the run that saw this attempt
 * moves it on, so two runs at once (the scheduled one and a reader's) can't use up two retries.
 */
export const scanLater = internalMutation({
  args: { checkId: v.id("fileChecks"), attempts: v.number(), detected: v.optional(v.string()), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.checkId);
    if (!row || row.status !== "checking" || (row.attempts ?? 0) !== args.attempts) return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { attempts: args.attempts + 1, detected: args.detected, reason: args.reason?.slice(0, 300), updatedAt: now });
    const wait = SCAN_RETRY_DELAYS_MS[Math.min(args.attempts, SCAN_RETRY_DELAYS_MS.length - 1)];
    await ctx.scheduler.runAfter(wait, internal.fileChecks.inspect, { checkId: row._id });
    return null;
  },
});

/** Reads the file's first bytes, compares them with the declared type, then runs the scanner if one is set. */
export const inspect = internalAction({
  args: { checkId: v.id("fileChecks") },
  handler: async (ctx, args) => {
    await inspectNow(ctx, args.checkId);
    return null;
  },
});

/**
 * Deletes quarantined files' contents after QUARANTINE_DAYS, and re-runs inspections that never finished. A legacy
 * file the type check held is never deleted: it was someone's file before checks existed, so staff review it.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let deleted = 0;
    for (const status of QUARANTINED) {
      const rows = await ctx.db
        .query("fileChecks")
        .withIndex("by_status_deleted_updated", (q) => q.eq("status", status).eq("deletedAt", undefined).lt("updatedAt", now - QUARANTINE_DAYS * DAY))
        .take(100);
      for (const row of rows) {
        if (row.policy === "legacy") {
          // Moved out of this window so it never blocks the files that are deleted.
          await ctx.db.patch(row._id, { updatedAt: now });
          continue;
        }
        if (await ctx.db.system.get(row.storageId)) await ctx.storage.delete(row.storageId);
        await ctx.db.patch(row._id, { deletedAt: now, updatedAt: now });
        deleted += 1;
      }
    }
    const stuck = await ctx.db
      .query("fileChecks")
      .withIndex("by_status_updated", (q) => q.eq("status", "checking").lt("updatedAt", now - 15 * 60_000))
      .take(50);
    for (const row of stuck) {
      await ctx.db.patch(row._id, { updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.fileChecks.inspect, { checkId: row._id });
    }
    return { deleted, retried: stuck.length };
  },
});

/** For the staff console: how intake is going, and every file not accepted or held, with why. No file contents. */
export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const since = Date.now() - 7 * DAY;
    const counts: Record<string, number> = {};
    for (const status of Object.keys(STATUS_WORDS) as FileStatus[]) {
      const rows = await ctx.db
        .query("fileChecks")
        .withIndex("by_status_updated", (q) => q.eq("status", status).gt("updatedAt", since))
        .take(1001);
      counts[status] = rows.length;
    }
    const flagged = [];
    for (const status of [...QUARANTINED, "scan_failed" as const]) {
      const rows = await ctx.db
        .query("fileChecks")
        .withIndex("by_status_updated", (q) => q.eq("status", status))
        .order("desc")
        .take(50);
      flagged.push(...rows.map((row) => ({ id: row._id, companyId: row.companyId ?? null, source: row.source, fromLink: row.fromLink, declaredType: row.declaredType, detected: row.detected ?? null, size: row.size, status: row.status, reason: row.reason ?? null, at: row.updatedAt, deleted: row.deletedAt !== undefined, legacy: row.policy === "legacy" })));
    }
    return { scanner: scannerConfigured() ? "ClamAV (FILE_SCAN_URL)" : "none", last7Days: counts, capped: 1000, flagged: flagged.sort((a, b) => b.at - a.at).slice(0, 100) };
  },
});

/** For the signed file routes: whether this stored file may be served now (ready: not held, not quarantined). */
export const servableFile = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: (ctx, args) => servable(ctx, args.storageId),
});

/** For readers in actions (convex/lib/files/read.ts): the file's gate, and its check when one is still running. */
export const gateFor = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("fileChecks")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    return { gate: gateOf(row?.status ?? null), status: row?.status ?? null, checkId: row?._id ?? null, attempts: row?.attempts ?? 0 };
  },
});

/**
 * "Try the check again" on a held file whose check didn't finish. Any member of the company that keeps the file
 * may ask; the file is checked from the start, with its retries, and stays held until the check finishes.
 */
export const retry = companyMutation({
  anyArea: true,
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("fileChecks")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    if (!row || row.companyId !== ctx.companyId) notFound();
    if (row.status === "checking") return { status: "checking" as const };
    if (row.status !== "scan_failed") throw userError("This file's check has already finished.", "invalid");
    if (!(await allow(ctx, `files.retry:${ctx.companyId}`, 10, 10 * 60_000))) throw userError("Checks were asked for several times just now. Try again in a few minutes.", "limit");
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "checking", attempts: 0, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.fileChecks.inspect, { checkId: row._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "file.check_retried", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { checkId: row._id as string, source: row.source } });
    return { status: "checking" as const };
  },
});

/**
 * The background type check of files stored before intake existed (the owner's decision of December 12, 2026).
 * Walks stored files a page at a time. A file with an upload type and no record gets a "legacy" record and a type
 * check only. It stays served unless its bytes aren't what its type says; a held legacy file is never deleted.
 * Files with no type, a generic type or a type uploads can't have (Selestial's own outputs) are left as they are.
 */
export const checkLegacy = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), before: v.number() },
  handler: async (ctx, args) => {
    const page = await ctx.db.system.query("_storage").paginate({ cursor: args.cursor, numItems: LEGACY_PAGE });
    let recorded = 0;
    let reachedRecent = false;
    for (const meta of page.page) {
      if (meta._creationTime >= args.before) {
        reachedRecent = true;
        break;
      }
      const type = (meta.contentType ?? "").split(";")[0].trim().toLowerCase();
      if (!LEGACY_CHECKED.has(type)) continue;
      const known = await ctx.db
        .query("fileChecks")
        .withIndex("by_storage", (q) => q.eq("storageId", meta._id))
        .first();
      if (known) continue;
      const now = Date.now();
      const checkId: Id<"fileChecks"> = await ctx.db.insert("fileChecks", { storageId: meta._id, source: "legacy", policy: "legacy", fromLink: false, declaredType: type.slice(0, 120), size: meta.size, sha256: meta.sha256, status: "checking", createdAt: now, updatedAt: now });
      // Spread out, so a page of checks doesn't arrive at once.
      await ctx.scheduler.runAfter(recorded * 500, internal.fileChecks.inspect, { checkId });
      recorded += 1;
    }
    const done = page.isDone || reachedRecent;
    if (!done) await ctx.scheduler.runAfter(30_000, internal.fileChecks.checkLegacy, { cursor: page.continueCursor, before: args.before });
    return { recorded, done };
  },
});

/** Starts the legacy type check (staff admins). Safe to start again: files already recorded are skipped. */
export const startLegacyCheck = staffMutation({
  args: {},
  adminOnly: true,
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.fileChecks.checkLegacy, { cursor: null, before: Date.now() - LEGACY_AFTER_MS });
    return { started: true };
  },
});
