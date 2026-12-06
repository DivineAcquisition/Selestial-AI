/**
 * Inspecting uploaded files (convex/lib/files/intake.ts, docs/operations/09-file-intake.md).
 *
 * The scanner is the same one applicant briefs use (convex/lib/recruiter/fileScan.ts): the ClamAV service in
 * scripts/file-scanner, reached with FILE_SCAN_URL and FILE_SCAN_TOKEN. One setting turns scanning on for
 * every upload path. Without it, files are recorded "not_scanned", never "clean"; any answer without an
 * explicit verdict, a timeout or an error records "scan_failed".
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { staffQuery } from "./lib/builders";
import { fileScanner, scannerConfigured } from "./lib/recruiter/fileScan";
import { QUARANTINE_DAYS, QUARANTINED, servable, signatureMatches, sniff, STATUS_WORDS, type FileStatus } from "./lib/files/intake";

const DAY = 24 * 60 * 60 * 1000;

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
    return null;
  },
});

type Verdict = { status: FileStatus; scanner?: string; reason?: string };

async function scan(blob: Blob): Promise<Verdict> {
  const outcome = await fileScanner()(new Uint8Array(await blob.arrayBuffer()));
  if (outcome.state === "not_configured") return { status: "not_scanned" };
  if (outcome.state === "clean") return { status: "clean", scanner: outcome.engine };
  if (outcome.state === "infected") return { status: "infected", scanner: "ClamAV", reason: outcome.threats.join(", ") };
  return { status: "scan_failed", scanner: "ClamAV", reason: outcome.why };
}

/** Reads the file's first bytes, compares them with the declared type, then runs the scanner if one is set. */
export const inspect = internalAction({
  args: { checkId: v.id("fileChecks") },
  handler: async (ctx, args) => {
    const row: Doc<"fileChecks"> | null = await ctx.runQuery(internal.fileChecks.checkFor, { checkId: args.checkId });
    if (!row || row.status !== "checking") return null;
    const blob = await ctx.storage.get(row.storageId);
    if (!blob) {
      await ctx.runMutation(internal.fileChecks.settle, { checkId: row._id, status: "missing", reason: "The stored file was not there." });
      return null;
    }
    const detected = sniff(new Uint8Array(await blob.slice(0, 512).arrayBuffer()));
    if (!signatureMatches(row.declaredType, detected)) {
      await ctx.runMutation(internal.fileChecks.settle, { checkId: row._id, status: "rejected", detected, reason: `Declared ${row.declaredType || "no type"}, but the contents look like ${detected}.` });
      return null;
    }
    const verdict = await scan(blob);
    await ctx.runMutation(internal.fileChecks.settle, { checkId: row._id, status: verdict.status, detected, scanner: verdict.scanner, reason: verdict.reason });
    return null;
  },
});

/** Deletes quarantined files' contents after QUARANTINE_DAYS, and re-runs inspections that never finished. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let deleted = 0;
    for (const status of QUARANTINED) {
      const rows = await ctx.db
        .query("fileChecks")
        .withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - QUARANTINE_DAYS * DAY))
        .take(100);
      for (const row of rows) {
        if (row.deletedAt) continue;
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

/** For the staff console: how intake is going, and every file not accepted, with why. No file contents. */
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
    for (const status of QUARANTINED) {
      const rows = await ctx.db
        .query("fileChecks")
        .withIndex("by_status_updated", (q) => q.eq("status", status))
        .order("desc")
        .take(50);
      flagged.push(...rows.map((row) => ({ id: row._id, companyId: row.companyId ?? null, source: row.source, fromLink: row.fromLink, declaredType: row.declaredType, detected: row.detected ?? null, size: row.size, status: row.status, reason: row.reason ?? null, at: row.updatedAt, deleted: row.deletedAt !== undefined })));
    }
    return { scanner: scannerConfigured() ? "ClamAV (FILE_SCAN_URL)" : "none", last7Days: counts, capped: 1000, flagged: flagged.sort((a, b) => b.at - a.at).slice(0, 100) };
  },
});

/** For the signed file routes: whether this stored file may be served (not quarantined). */
export const servableFile = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: (ctx, args) => servable(ctx, args.storageId),
});
