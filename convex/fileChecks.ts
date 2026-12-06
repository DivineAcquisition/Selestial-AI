/**
 * Inspecting uploaded files (convex/lib/files/intake.ts, docs/operations/09-file-intake.md).
 *
 * The scanner is pluggable and off by default:
 *   FILE_SCANNER          unset: no scanner; files are recorded "not_scanned", never "clean".
 *                         "http": the file is POSTed to FILE_SCANNER_URL, which must answer
 *                         {"verdict":"clean"} or {"verdict":"infected","signature":"…"}.
 *   FILE_SCANNER_URL      https address of the scanning service (an internal ClamAV REST wrapper, or a
 *                         commercial API behind a small adapter).
 *   FILE_SCANNER_TOKEN    sent as a bearer token.
 * Any other answer, a timeout or an error records "scan_failed"; it never records "clean".
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { staffQuery } from "./lib/builders";
import { QUARANTINE_DAYS, QUARANTINED, servable, signatureMatches, sniff, STATUS_WORDS, type FileStatus } from "./lib/files/intake";

const DAY = 24 * 60 * 60 * 1000;
const SCAN_TIMEOUT_MS = 30_000;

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
  const mode = process.env.FILE_SCANNER?.trim() ?? "";
  if (!mode) return { status: "not_scanned" };
  if (mode !== "http") return { status: "scan_failed", scanner: mode, reason: `Unknown FILE_SCANNER "${mode.slice(0, 20)}".` };
  const url = process.env.FILE_SCANNER_URL?.trim() ?? "";
  if (!/^https:\/\//.test(url)) return { status: "scan_failed", scanner: "http", reason: "FILE_SCANNER_URL is not an https address." };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", ...(process.env.FILE_SCANNER_TOKEN ? { authorization: `Bearer ${process.env.FILE_SCANNER_TOKEN}` } : {}) },
      body: blob,
      signal: AbortSignal.timeout(SCAN_TIMEOUT_MS),
    });
    if (!response.ok) return { status: "scan_failed", scanner: "http", reason: `The scanner answered ${response.status}.` };
    const body = (await response.json()) as { verdict?: unknown; signature?: unknown };
    if (body.verdict === "clean") return { status: "clean", scanner: "http" };
    if (body.verdict === "infected") return { status: "infected", scanner: "http", reason: typeof body.signature === "string" ? body.signature : "Flagged by the scanner." };
    return { status: "scan_failed", scanner: "http", reason: "The scanner's answer had no verdict." };
  } catch (error) {
    return { status: "scan_failed", scanner: "http", reason: error instanceof Error && error.name === "TimeoutError" ? "The scanner timed out." : "The scanner could not be reached." };
  }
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
    return { scanner: process.env.FILE_SCANNER?.trim() || "none", last7Days: counts, capped: 1000, flagged: flagged.sort((a, b) => b.at - a.at).slice(0, 100) };
  },
});

/** For the signed file routes: whether this stored file may be served (not quarantined). */
export const servableFile = internalQuery({
  args: { storageId: v.id("_storage") },
  handler: (ctx, args) => servable(ctx, args.storageId),
});
