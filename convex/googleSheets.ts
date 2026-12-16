/**
 * Settings › Integrations › Google Sheets: import business records from a spreadsheet the Owner chooses.
 *
 * The first release is one-time, reviewed imports. There is no live sync and nothing is written back to a sheet.
 *
 *  1. Connect. Google Sheets is its own Google tool connection (convex/google.ts) with the per-file drive.file
 *     scope, so its token, account and disconnect are its own. Only the Owner connects or disconnects.
 *  2. Choose a spreadsheet. The Owner picks it in Google's chooser (src/lib/app/google-picker.ts). Picking grants
 *     Selestial access to that one file, for the Google account connected here. Nothing else in Drive is visible.
 *  3. Choose a worksheet. The grant is the whole file; which tab to import is chosen here (`selectWorksheet`).
 *  4. Preview. The first rows of that worksheet, as Google returns them.
 *  5. Map, review and confirm. The worksheet is read once, in full, on the server, written as CSV and added to
 *     the company's migration as a file (`stage`). From there it is the same file reader, column mapping,
 *     duplicate matching, held import, report and undo as an uploaded export (convex/migration.ts), and it is
 *     listed in the same import history.
 *
 * Tokens never leave Convex. Every function is scoped to the caller's company: a source, a worksheet or a file
 * from another company is "not found". A spreadsheet that was deleted, trashed or unshared is shown as "access
 * removed" with the step that fixes it; an authorization Google ended is "reconnect required".
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accessTokenFor } from "./google";
import { companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { admitFile } from "./lib/files/intake";
import { activeConnection, requireFeature } from "./lib/google/connection";
import { GOOGLE_SHEET } from "./lib/google/drive";
import { enabledFeatures } from "./lib/google/features";
import { googleApp } from "./lib/google/oauth";
import { trustHolds } from "./lib/knowledge/trust";
import { isSpreadsheetId, SHEET_LIMITS, sheetProblem, spreadsheetMeta, tableToCsv, toTable, worksheetValues } from "./lib/google/sheets";
import { allow } from "./lib/rateLimit";
import { secretsConfigured } from "./lib/recruiter/secrets";
import { roleOf } from "./lib/roles";
import { editable, ensureMigration, LIMITS } from "./migration";

/** How many spreadsheets a company keeps chosen at once. Choosing one more replaces the oldest. */
const MAX_SOURCES = 20;
/** A staging that hasn't finished in this long is treated as stopped, so the Owner can try again. */
const STAGING_STALE_MS = 3 * 60 * 1000;

export type SheetsState = "not_connected" | "connected" | "reconnect_required" | "access_removed" | "disconnected";

/** Where Google Sheets stands for a company, for its card on the Integrations page and for its own page. */
export async function sheetsState(ctx: QueryCtx, companyId: Id<"companies">): Promise<{ state: SheetsState; connection: Doc<"googleConnections"> | null; sources: Doc<"googleSheetSources">[] }> {
  const connection = await activeConnection(ctx, companyId, "sheets");
  if (!connection) {
    const before = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", companyId).eq("feature", "sheets")).first();
    return { state: before ? "disconnected" : "not_connected", connection: null, sources: [] };
  }
  const sources = await ctx.db.query("googleSheetSources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(MAX_SOURCES + 5);
  if (connection.status === "expired" || !enabledFeatures(connection.grantedScopes).includes("sheets")) return { state: "reconnect_required", connection, sources };
  if (sources.some((s) => s.status === "access_removed")) return { state: "access_removed", connection, sources };
  return { state: "connected", connection, sources };
}

/** Where a spreadsheet stands as Company Knowledge: not sent, being read, ready (with its status), or unreachable. */
function knowledgeOf(resource: Doc<"googleResources"> | undefined, read: Doc<"knowledgeSources">[], trusted: Set<string>) {
  if (!resource) return null;
  const source = read.find((k) => k.drive?.resourceId === resource._id && k.status !== "removed");
  return { resourceId: resource._id, access: resource.access, note: resource.accessNote ?? null, trusted: trusted.has(resource._id), status: source?.status ?? null, sourceId: source?._id ?? null, syncedAt: source?.syncedAt ?? null };
}

async function ownSource(ctx: QueryCtx & { companyId: Id<"companies"> }, id: Id<"googleSheetSources">): Promise<Doc<"googleSheetSources">> {
  const source = await ctx.db.get(id);
  if (!source || source.companyId !== ctx.companyId) notFound();
  return source!;
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const role = roleOf(ctx.member.role);
    const canImport = !ctx.support && (role === "owner" || role === "manager");
    const { state, connection, sources } = await sheetsState(ctx, ctx.companyId);
    const migration = await ctx.db.query("migrations").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    // Which chosen spreadsheets are also Company Knowledge, and how far that got.
    const knowledge = new Map<string, Doc<"googleResources">>();
    const trusted = new Set<string>();
    for (const r of await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "drive_source")).take(200)) {
      knowledge.set(r.externalId, r);
      if (await trustHolds(ctx, r)) trusted.add(r._id);
    }
    const read = (await ctx.db.query("knowledgeSources").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(1000)).filter((k) => k.kind === "drive");
    const files = migration ? (await ctx.db.query("migrationFiles").withIndex("by_migration", (q) => q.eq("migrationId", migration._id)).take(LIMITS.files + 20)).filter((f) => f.origin?.kind === "google_sheets") : [];
    return {
      available: googleApp() !== null && (await secretsConfigured()),
      canConnect: role === "owner" && !ctx.support,
      canImport,
      state,
      account: connection ? { email: connection.email, connectedAt: connection.connectedAt, problem: connection.status !== "connected" ? (connection.problem ?? null) : null } : null,
      sources: sources
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((s) => ({
          id: s._id,
          spreadsheetId: s.spreadsheetId,
          name: s.name,
          status: s.status,
          problem: s.problem ?? null,
          worksheets: s.worksheets,
          sheetId: s.sheetId ?? null,
          // Rows are the company's records: only the people who import see them.
          preview: canImport && s.preview && s.preview.sheetId === s.sheetId ? s.preview : null,
          previewing: Boolean(s.previewing),
          staging: s.staging && Date.now() - s.staging.startedAt < STAGING_STALE_MS ? { sheetId: s.staging.sheetId } : null,
          lastFileId: s.lastFileId ?? null,
          checkedAt: s.checkedAt ?? null,
          knowledge: knowledgeOf(knowledge.get(s.spreadsheetId), read, trusted),
        })),
      // The import history: every worksheet added to the company's migration, newest first.
      imports: files
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((f) => ({ fileId: f._id, name: f.name, spreadsheetName: f.origin!.spreadsheetName, sheetTitle: f.origin!.sheetTitle, status: f.status, problem: f.problem ?? null, kind: f.kind, rowCount: f.rowCount, mappingConfirmed: f.mappingConfirmed, createdAt: f.createdAt })),
      migration: migration ? { status: migration.status, step: migration.step } : null,
    };
  },
});

// ── Choosing a spreadsheet and a worksheet ──────────────────────────────────────────────────────

/** The Owner picked a spreadsheet in Google's chooser. It is checked with Google straight away, as the company. */
export const choose = ownerMutation({
  args: { spreadsheetId: v.string(), name: v.string() },
  handler: async (ctx, args) => {
    const connection = await requireFeature(ctx, ctx.companyId, "sheets");
    const spreadsheetId = args.spreadsheetId.trim();
    if (!isSpreadsheetId(spreadsheetId)) throw userError("That isn't a Google spreadsheet Selestial can open. Choose it in Google's chooser.");
    const name = args.name.trim().slice(0, 200) || "Untitled spreadsheet";
    const sources = await ctx.db.query("googleSheetSources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(MAX_SOURCES + 5);
    const existing = sources.find((s) => s.spreadsheetId === spreadsheetId);
    let id: Id<"googleSheetSources">;
    if (existing) {
      // Choosing it again is how access is given back after it was removed.
      await ctx.db.patch(existing._id, { status: "checking", problem: undefined, name });
      id = existing._id;
    } else {
      if (sources.length >= MAX_SOURCES) await ctx.db.delete(sources.sort((a, b) => a.createdAt - b.createdAt)[0]._id);
      id = await ctx.db.insert("googleSheetSources", { companyId: ctx.companyId, connectionId: connection._id, spreadsheetId, name, status: "checking", worksheets: [], chosenBy: ctx.member._id, createdAt: Date.now() });
    }
    await ctx.scheduler.runAfter(0, internal.googleSheets.inspect, { sourceId: id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "google.sheet_chosen", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return id;
  },
});

/**
 * Sends a chosen spreadsheet to Company Knowledge as well (docs/knowledge/00-architecture.md › Sheets as data). It
 * becomes a knowledge choice read with this Google Sheets connection: every worksheet is read, each becomes a
 * reference entry whose rows agents can look up once it is approved, and it is read again every day. Trusted, its
 * entries are approved without review now and each time it changes. Imports to records are not affected.
 */
export const useAsKnowledge = ownerMutation({
  args: { sourceId: v.id("googleSheetSources"), trusted: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("The company's Owner sends a spreadsheet to Company Knowledge.", "not_allowed");
    const source = await ownSource(ctx, args.sourceId);
    const connection = await requireFeature(ctx, ctx.companyId, "sheets");
    if (source.connectionId !== connection._id) notFound();
    if (source.status === "access_removed") throw userError("Selestial can't open this spreadsheet right now. Choose it again in Google's chooser first.");
    const trust = args.trusted ? { trustedBy: ctx.member._id, trustedAt: Date.now() } : {};
    // Already a knowledge source, from here or picked in Drive: it is the same file, read once.
    const existing = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "drive_source")).take(200)).find((r) => r.externalId === source.spreadsheetId);
    if (existing) {
      if (args.trusted && !existing.trustedBy) await ctx.db.patch(existing._id, trust);
      return { resourceId: existing._id, added: false };
    }
    const resourceId = await ctx.db.insert("googleResources", { companyId: ctx.companyId, connectionId: connection._id, kind: "drive_source", externalId: source.spreadsheetId, label: source.name, detail: GOOGLE_SHEET, access: "unverified", addedBy: ctx.member._id, createdAt: Date.now(), ...trust });
    // Checked against Google with this connection's token, then read (convex/googleWork.ts › verifyResource).
    await ctx.scheduler.runAfter(0, internal.googleWork.verifyResource, { resourceId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "google.sheet_to_knowledge", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { trusted: Boolean(args.trusted) } });
    return { resourceId, added: true };
  },
});

/** Reads the worksheet list again: after a tab was added or renamed, or to check access came back. */
export const refresh = managerMutation({
  args: { sourceId: v.id("googleSheetSources") },
  handler: async (ctx, args) => {
    const source = await ownSource(ctx, args.sourceId);
    await requireFeature(ctx, ctx.companyId, "sheets");
    if (!(await allow(ctx, `sheets.refresh:${ctx.member._id}`, 20, 10 * 60 * 1000))) throw userError("Too many refreshes in a few minutes. Wait a moment.", "limit");
    await ctx.db.patch(source._id, { status: "checking", problem: undefined });
    await ctx.scheduler.runAfter(0, internal.googleSheets.inspect, { sourceId: source._id });
    return null;
  },
});

/** Stops offering a spreadsheet. What was already imported from it stays, with its history. */
export const forget = ownerMutation({
  args: { sourceId: v.id("googleSheetSources") },
  handler: async (ctx, args) => {
    const source = await ownSource(ctx, args.sourceId);
    await ctx.db.delete(source._id);
    return null;
  },
});

/** Chooses the worksheet to import and asks Google for its first rows. */
export const selectWorksheet = managerMutation({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number() },
  handler: async (ctx, args) => {
    const source = await ownSource(ctx, args.sourceId);
    await requireFeature(ctx, ctx.companyId, "sheets");
    if (source.status !== "ready") throw userError("Selestial is still checking this spreadsheet, or can't open it. See what it says above.");
    if (!source.worksheets.some((w) => w.sheetId === args.sheetId)) throw userError("That worksheet isn't in this spreadsheet any more. Refresh the list of worksheets.");
    await ctx.db.patch(source._id, { sheetId: args.sheetId, previewing: true, problem: undefined });
    await ctx.scheduler.runAfter(0, internal.googleSheets.loadPreview, { sourceId: source._id, sheetId: args.sheetId });
    return null;
  },
});

// ── Adding a worksheet to the import ───────────────────────────────────────────────────────────

/**
 * Reads the chosen worksheet in full and adds it to the company's migration as a file, where it is mapped,
 * checked for duplicates and reviewed before anything is created. Nothing is imported by this step.
 */
export const stage = managerMutation({
  fullPlan: true,
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("The company's Owner or a Manager adds a spreadsheet to the import.");
    const source = await ownSource(ctx, args.sourceId);
    await requireFeature(ctx, ctx.companyId, "sheets");
    if (source.status !== "ready") throw userError("Selestial can't open this spreadsheet right now. See what it says above.");
    if (!source.worksheets.some((w) => w.sheetId === args.sheetId)) throw userError("That worksheet isn't in this spreadsheet any more. Refresh the list of worksheets.");
    if (source.staging && Date.now() - source.staging.startedAt < STAGING_STALE_MS) return { started: false };
    const migrationId = await ensureMigration(ctx);
    const migration = (await ctx.db.get(migrationId))!;
    editable(migration);
    const files = (await ctx.db.query("migrationFiles").withIndex("by_migration", (q) => q.eq("migrationId", migrationId)).take(LIMITS.files + 20)).filter((f) => f.status !== "removed");
    if (files.length >= LIMITS.files) throw userError(`An import can have up to ${LIMITS.files} files and worksheets. Remove one in Move to Selestial first.`);
    if (!(await allow(ctx, `migration.upload:${ctx.member._id}`, 30, 10 * 60 * 1000))) throw userError("Too many files in a few minutes. Wait a moment.", "limit");
    await ctx.db.patch(source._id, { staging: { sheetId: args.sheetId, startedAt: Date.now(), by: ctx.member._id }, problem: undefined });
    await ctx.scheduler.runAfter(0, internal.googleSheets.readWorksheet, { sourceId: source._id, sheetId: args.sheetId });
    return { started: true };
  },
});

// ── Google steps ────────────────────────────────────────────────────────────────────────────────

export const sourceFor = internalQuery({
  args: { sourceId: v.id("googleSheetSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source) return null;
    const connection = await ctx.db.get(source.connectionId);
    return connection && connection.status !== "disconnected" ? source : null;
  },
});

export const inspected = internalMutation({
  args: { sourceId: v.id("googleSheetSources"), name: v.optional(v.string()), worksheets: v.optional(v.array(v.object({ sheetId: v.number(), title: v.string(), rows: v.number(), columns: v.number() }))), state: v.union(v.literal("ready"), v.literal("access_removed"), v.literal("failed")), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source) return null;
    const worksheets = args.worksheets ?? source.worksheets;
    // A chosen worksheet that is gone is unchosen, so nothing reads a tab that no longer exists.
    const keep = source.sheetId !== undefined && worksheets.some((w) => w.sheetId === source.sheetId);
    await ctx.db.patch(source._id, {
      status: args.state,
      problem: args.problem,
      worksheets,
      ...(args.name ? { name: args.name } : {}),
      ...(keep ? {} : { sheetId: undefined, preview: undefined }),
      checkedAt: Date.now(),
    });
    return null;
  },
});

/** Asks Google for the spreadsheet's worksheets, as the company. Choosing a file is not proof Selestial can open it. */
export const inspect = internalAction({
  args: { sourceId: v.id("googleSheetSources") },
  handler: async (ctx, args): Promise<null> => {
    const source = await ctx.runQuery(internal.googleSheets.sourceFor, args);
    if (!source) return null;
    const access = await accessTokenFor(ctx, source.connectionId);
    if (!access.ok) {
      // An ended authorization marks the connection expired (accessTokenFor); the source waits for the reconnect.
      await ctx.runMutation(internal.googleSheets.inspected, { sourceId: args.sourceId, state: "failed", problem: access.kind === "auth" ? "Google authorization for Sheets has ended. Reconnect Google Sheets to continue." : access.why });
      return null;
    }
    try {
      const meta = await spreadsheetMeta(access.token, source.spreadsheetId);
      if (!meta.worksheets.length) {
        await ctx.runMutation(internal.googleSheets.inspected, { sourceId: args.sourceId, name: meta.title, worksheets: [], state: "failed", problem: "This spreadsheet has no worksheets with rows Selestial can read." });
        return null;
      }
      await ctx.runMutation(internal.googleSheets.inspected, { sourceId: args.sourceId, name: meta.title, worksheets: meta.worksheets, state: "ready" });
    } catch (error) {
      const problem = sheetProblem(error);
      await ctx.runMutation(internal.googleSheets.inspected, { sourceId: args.sourceId, state: problem.state === "access_removed" ? "access_removed" : "failed", problem: problem.words });
    }
    return null;
  },
});

export const previewed = internalMutation({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number(), header: v.optional(v.array(v.string())), rows: v.optional(v.array(v.array(v.string()))), rowCount: v.optional(v.number()), state: v.optional(v.union(v.literal("access_removed"), v.literal("failed"))), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    // Another worksheet was chosen meanwhile: this answer is for a tab nobody is looking at.
    if (!source || source.sheetId !== args.sheetId) return null;
    if (args.problem) {
      await ctx.db.patch(source._id, { previewing: false, problem: args.problem, ...(args.state === "access_removed" ? { status: "access_removed" as const } : {}) });
      return null;
    }
    await ctx.db.patch(source._id, { previewing: false, problem: undefined, preview: { sheetId: args.sheetId, header: args.header ?? [], rows: args.rows ?? [], rowCount: args.rowCount ?? 0, fetchedAt: Date.now() } });
    return null;
  },
});

/** The first rows of the chosen worksheet. Only a few rows are asked for; the full worksheet is read when it is added. */
export const loadPreview = internalAction({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const source = await ctx.runQuery(internal.googleSheets.sourceFor, { sourceId: args.sourceId });
    const worksheet = source?.worksheets.find((w) => w.sheetId === args.sheetId);
    if (!source || !worksheet) return null;
    const access = await accessTokenFor(ctx, source.connectionId);
    if (!access.ok) {
      await ctx.runMutation(internal.googleSheets.previewed, { sourceId: args.sourceId, sheetId: args.sheetId, state: "failed", problem: access.kind === "auth" ? "Google authorization for Sheets has ended. Reconnect Google Sheets to continue." : access.why });
      return null;
    }
    try {
      // A few rows past the preview, in case the header isn't on the first row.
      const values = await worksheetValues(access.token, source.spreadsheetId, worksheet.title, SHEET_LIMITS.previewRows + 6);
      const table = toTable(values);
      if (!table) {
        await ctx.runMutation(internal.googleSheets.previewed, { sourceId: args.sourceId, sheetId: args.sheetId, state: "failed", problem: `“${worksheet.title}” is empty. Choose the worksheet with your records, with column names in its first row.` });
        return null;
      }
      // The grid size includes the header and any empty rows below the data, so it's an upper bound until the full read.
      await ctx.runMutation(internal.googleSheets.previewed, { sourceId: args.sourceId, sheetId: args.sheetId, header: table.header.slice(0, SHEET_LIMITS.columns).map((h) => h.slice(0, 120)), rows: table.rows.slice(0, SHEET_LIMITS.previewRows).map((row) => row.slice(0, SHEET_LIMITS.columns).map((cell) => cell.slice(0, 200))), rowCount: Math.max(table.rows.length, worksheet.rows - 1) });
    } catch (error) {
      const problem = sheetProblem(error);
      await ctx.runMutation(internal.googleSheets.previewed, { sourceId: args.sourceId, sheetId: args.sheetId, state: problem.state === "access_removed" ? "access_removed" : "failed", problem: problem.words });
    }
    return null;
  },
});

export const stageFailed = internalMutation({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number(), why: v.string(), accessRemoved: v.optional(v.boolean()), storageId: v.optional(v.id("_storage")) },
  handler: async (ctx, args) => {
    if (args.storageId) await ctx.storage.delete(args.storageId);
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.staging?.sheetId !== args.sheetId) return null;
    await ctx.db.patch(source._id, { staging: undefined, problem: args.why, ...(args.accessRemoved ? { status: "access_removed" as const } : {}) });
    return null;
  },
});

/**
 * The worksheet, written as CSV, becomes a file of the company's migration. Every check an upload gets is made
 * here too: the person is still an Owner or Manager, the import isn't running, the file limit, the same content
 * added twice, and the shared file intake. Then the migration's own reader reads it.
 */
export const staged = internalMutation({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number(), storageId: v.id("_storage"), spreadsheetName: v.string(), sheetTitle: v.string() },
  handler: async (ctx, args): Promise<{ fileId: Id<"migrationFiles"> } | { problem: string }> => {
    const fail = async (problem: string) => {
      await ctx.storage.delete(args.storageId);
      const source = await ctx.db.get(args.sourceId);
      if (source && source.staging?.sheetId === args.sheetId) await ctx.db.patch(source._id, { staging: undefined, problem });
      return { problem };
    };
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.staging?.sheetId !== args.sheetId) return fail("This import was replaced by a newer one.");
    const member = await ctx.db.get(source.staging.by);
    const role = member ? roleOf(member.role) : "office";
    if (!member || member.status !== "active" || member.companyId !== source.companyId || (role !== "owner" && role !== "manager")) return fail("The person who started this can no longer import for this company.");
    const migration = await ctx.db.query("migrations").withIndex("by_company", (q) => q.eq("companyId", source.companyId)).first();
    if (!migration) return fail("Open Move to Selestial and try again.");
    if (migration.status === "importing") return fail("An import is running. Add this worksheet once it finishes.");
    const meta = await ctx.db.system.get(args.storageId);
    if (!meta) return fail("Selestial couldn't keep a copy of this worksheet. Try again.");
    const files = (await ctx.db.query("migrationFiles").withIndex("by_migration", (q) => q.eq("migrationId", migration._id)).take(LIMITS.files + 20)).filter((f) => f.status !== "removed");
    if (files.some((f) => f.sha256 === meta.sha256)) return fail("This worksheet hasn't changed since it was added, so its rows are already in your import. Nothing was added twice.");
    if (files.length >= LIMITS.files) return fail(`An import can have up to ${LIMITS.files} files and worksheets. Remove one in Move to Selestial first.`);
    const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "data_import", source: "migration.sheets", companyId: source.companyId, fromLink: false });
    if ("refused" in admitted) return fail(admitted.refused);
    const now = Date.now();
    const fileId = await ctx.db.insert("migrationFiles", {
      companyId: source.companyId,
      migrationId: migration._id,
      storageId: args.storageId,
      name: `${args.spreadsheetName} › ${args.sheetTitle}`.slice(0, 200),
      size: meta.size,
      sha256: meta.sha256,
      status: "reading",
      kind: "other",
      suggested: { kind: "other", because: [] },
      looksLike: null,
      header: [],
      rowCount: 0,
      mapping: {},
      mappingConfirmed: false,
      origin: { kind: "google_sheets", spreadsheetId: source.spreadsheetId, spreadsheetName: args.spreadsheetName.slice(0, 200), sheetId: args.sheetId, sheetTitle: args.sheetTitle.slice(0, 120) },
      uploadedBy: { kind: "member", memberId: member._id },
      createdAt: now,
    });
    // A company that never said where its records come from: a spreadsheet.
    await ctx.db.patch(migration._id, { ...(migration.source === null ? { source: "spreadsheet" as const } : {}), step: migration.step === "source" ? "files" : migration.step, updatedAt: now });
    await ctx.db.patch(source._id, { staging: undefined, problem: undefined, lastFileId: fileId });
    await ctx.scheduler.runAfter(0, internal.migration.readFile, { fileId });
    await recordEvent(ctx, { companyId: source.companyId, type: "migration.sheet_added", actor: { kind: "member", memberId: member._id }, subject: { table: "companies", id: source.companyId } });
    return { fileId };
  },
});

/** Reads the whole worksheet once, on the server, and hands it to the migration as CSV. Only GET requests reach Google. */
export const readWorksheet = internalAction({
  args: { sourceId: v.id("googleSheetSources"), sheetId: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const source = await ctx.runQuery(internal.googleSheets.sourceFor, { sourceId: args.sourceId });
    const worksheet = source?.worksheets.find((w) => w.sheetId === args.sheetId);
    if (!source || !worksheet) return null;
    const failed = (why: string, accessRemoved = false) => ctx.runMutation(internal.googleSheets.stageFailed, { sourceId: args.sourceId, sheetId: args.sheetId, why, accessRemoved });
    const access = await accessTokenFor(ctx, source.connectionId);
    if (!access.ok) {
      await failed(access.kind === "auth" ? "Google authorization for Sheets has ended. Reconnect Google Sheets to continue." : access.why);
      return null;
    }
    let values: string[][];
    try {
      // The header, up to the row limit, and a little more: enough to tell a worksheet that is too long.
      values = await worksheetValues(access.token, source.spreadsheetId, worksheet.title, LIMITS.rowsPerFile + 26);
    } catch (error) {
      const problem = sheetProblem(error);
      await failed(problem.words, problem.state === "access_removed");
      return null;
    }
    const table = toTable(values);
    if (!table || !table.rows.length) {
      await failed(`Selestial found no rows under the column names in “${worksheet.title}”. Check the worksheet has a header row and data.`);
      return null;
    }
    if (table.header.length > SHEET_LIMITS.columns) {
      await failed(`“${worksheet.title}” has more than ${SHEET_LIMITS.columns} columns. Hide or remove the columns you don't need, or copy the ones you do to a new worksheet.`);
      return null;
    }
    if (table.rows.length > LIMITS.rowsPerFile || worksheet.rows - 1 > LIMITS.rowsPerFile + 25) {
      await failed(`“${worksheet.title}” has more than ${LIMITS.rowsPerFile.toLocaleString()} rows. Split it into worksheets of up to ${LIMITS.rowsPerFile.toLocaleString()} rows and add each one.`);
      return null;
    }
    const csv = tableToCsv(table);
    const blob = new Blob([csv], { type: "text/csv" });
    if (blob.size > LIMITS.bytes) {
      await failed(`“${worksheet.title}” is larger than 5 MB as a file. Split it into smaller worksheets and add each one.`);
      return null;
    }
    const storageId = await ctx.storage.store(blob);
    await ctx.runMutation(internal.googleSheets.staged, { sourceId: args.sourceId, sheetId: args.sheetId, storageId, spreadsheetName: source.name, sheetTitle: worksheet.title });
    return null;
  },
});

/** Google Sheets was disconnected: the chosen spreadsheets are forgotten. Files already added to an import stay. */
export async function stopSheetsConnection(ctx: MutationCtx, connection: Doc<"googleConnections">): Promise<void> {
  for (const row of await ctx.db.query("googleSheetSources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(MAX_SOURCES + 5)) await ctx.db.delete(row._id);
}
