/**
 * Google Drive as a source of Company knowledge (docs/knowledge/00-architecture.md › Drive).
 *
 *   Connect (Settings › Connected apps, the Owner) → Select (Google's chooser; drive.file sees only what is picked)
 *   → Process (a knowledge_import job reads each file into a knowledge source) → Review (drafts in Needs review)
 *   → Activate (an Owner or Manager approves) → Sync now (unchanged files are skipped; changed ones become new
 *   versions waiting for review while the approved words keep working) → Deleted, unshared, deselected or
 *   disconnected: the text read from the file is purged at once and entries from it stop being used until a
 *   person keeps or archives them. Reconnected and read again: they are used again.
 *
 * Nothing here pastes Drive text into Chat or an agent. Agents read only approved entries.
 *
 * Spreadsheets sent from Integrations › Google Sheets (googleSheets.useAsKnowledge) are choices like any other, read
 * with the Sheets connection. An Owner may trust a choice (`setTrusted`, lib/knowledge/trust.ts): what is read from it
 * is then approved without review.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { activeConnection } from "./lib/google/connection";
import { GOOGLE_SHEET } from "./lib/google/drive";
import { enqueue } from "./lib/google/jobs";
import { MAX_FOLDER_FILES, MAX_PDF_PAGES, pageBlocks } from "./lib/knowledge/extract";
import { EXTRACTION_METHODS, SOURCE_GONE } from "./lib/knowledge/schema";
import { applyPlain, askGoAhead, markAwaiting, plainSections, releaseHolds, saveReady, stopSource } from "./knowledgeSources";
import { approveTrusted, retireMissing, trustHolds, trustOf } from "./lib/knowledge/trust";
import { isManager } from "./lib/roles";

/** How often a person may ask for the same Drive choice to be read again. */
const SYNC_BUCKET_MS = 60_000;
export const syncKey = (resourceId: Id<"googleResources">, at = Date.now(), bucket = SYNC_BUCKET_MS) => `knowledge_import:${resourceId}:${Math.floor(at / bucket)}`;

const methodValidator = v.union(...EXTRACTION_METHODS.map((m) => v.literal(m)));

/**
 * Sources stopped per step. Stopping one purges its extractions (up to 400k characters each) and holds its entries,
 * so each step takes few; every step, the first included, is scheduled, so a person's disconnect never carries it.
 */
const STOP_PAGE = 20;

type StopHow = { status: "removed" | "deleted" | "access_lost" | "disconnected"; note?: string };
type StopWhich = { resourceId: Id<"googleResources"> } | { connectionId: Id<"googleConnections"> };

function stopQuery(ctx: MutationCtx, which: StopWhich) {
  return "resourceId" in which
    ? ctx.db.query("knowledgeSources").withIndex("by_drive_resource", (q) => q.eq("drive.resourceId", which.resourceId))
    : ctx.db.query("knowledgeSources").withIndex("by_drive_connection", (q) => q.eq("drive.connectionId", which.connectionId));
}

/** One page of stopping. Returns how many were stopped, and schedules the next page when there is one. */
async function stopPage(ctx: MutationCtx, which: StopWhich, how: StopHow, cursor: string | null): Promise<number> {
  const reason = how.status === "deleted" ? "source_deleted" : how.status === "access_lost" ? "source_access_lost" : how.status === "disconnected" ? "source_disconnected" : "source_removed";
  const page = await stopQuery(ctx, which).paginate({ cursor, numItems: STOP_PAGE });
  let stopped = 0;
  for (const source of page.page) {
    if (source.kind !== "drive" || source.status === "removed") continue;
    if ("connectionId" in which && SOURCE_GONE.includes(source.status)) continue;
    // Already stopped for another reason (deleted, unshared): its text is gone; it now follows the choice's fate.
    if (SOURCE_GONE.includes(source.status)) {
      if (how.status === "removed") await ctx.db.patch(source._id, { status: how.status, updatedAt: Date.now() });
      continue;
    }
    await stopSource(ctx, source, how.status, reason);
    if (how.note) await ctx.db.patch(source._id, { statusNote: how.note });
    stopped += 1;
  }
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.knowledgeDrive.stopMore, { ...which, ...how, cursor: page.continueCursor });
  return stopped;
}

export const stopMore = internalMutation({
  args: {
    resourceId: v.optional(v.id("googleResources")),
    connectionId: v.optional(v.id("googleConnections")),
    status: v.union(v.literal("removed"), v.literal("deleted"), v.literal("access_lost"), v.literal("disconnected")),
    note: v.optional(v.string()),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const which: StopWhich | null = args.resourceId ? { resourceId: args.resourceId } : args.connectionId ? { connectionId: args.connectionId } : null;
    if (which) await stopPage(ctx, which, { status: args.status, note: args.note }, args.cursor);
    return null;
  },
});

/**
 * Stops every knowledge source a Drive choice brought in. Used when the choice is removed, deleted, unshared or
 * disconnected. Starts straight away, in scheduled steps of a few sources each.
 */
export async function stopDriveChoice(ctx: MutationCtx, resource: Pick<Doc<"googleResources">, "_id" | "companyId">, status: StopHow["status"], note?: string): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.knowledgeDrive.stopMore, { resourceId: resource._id, status, ...(note ? { note } : {}), cursor: null });
}

/** Google was disconnected: every Drive source of that connection stops, and its text is purged, in scheduled steps. */
export async function stopDriveConnection(ctx: MutationCtx, connection: Pick<Doc<"googleConnections">, "_id" | "companyId" | "feature">): Promise<void> {
  const note = connection.feature === "sheets" ? "Google Sheets was disconnected. Reconnect it and choose the spreadsheet again to use it." : "Google Drive was disconnected. Reconnect it and pick the file again to use it.";
  await ctx.scheduler.runAfter(0, internal.knowledgeDrive.stopMore, { connectionId: connection._id, status: "disconnected", note, cursor: null });
}

/**
 * The Google connections knowledge is read through: Drive (files and folders picked in Company Knowledge) and Sheets
 * (spreadsheets chosen under Integrations › Google Sheets and sent to knowledge). Each reads with its own token.
 */
export const KNOWLEDGE_FEATURES = ["drive", "sheets"] as const;

export async function knowledgeConnections(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"googleConnections">[]> {
  const out: Doc<"googleConnections">[] = [];
  for (const feature of KNOWLEDGE_FEATURES) {
    const connection = await activeConnection(ctx, companyId, feature);
    if (connection) out.push(connection);
  }
  return out;
}

/** The knowledge choices read through the given connections. */
export async function knowledgeChoices(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, connections: Doc<"googleConnections">[]): Promise<Doc<"googleResources">[]> {
  const ids = new Set(connections.map((c) => String(c._id)));
  return (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "drive_source")).take(100)).filter((r) => ids.has(String(r.connectionId)));
}

// ── For the Drive worker (googleExecutors.knowledgeImport) ─────────────────────────────────────────

const fileValidator = v.object({ fileId: v.string(), name: v.string(), mimeType: v.string(), revision: v.string(), link: v.optional(v.string()), size: v.optional(v.number()) });

/**
 * Matches what Drive lists to knowledge sources: new files become sources, changed ones are read again,
 * unchanged ones are skipped (no reading, no charge). Files that left a chosen folder stop being used.
 */
export const planFiles = internalMutation({
  args: { resourceId: v.id("googleResources"), files: v.array(fileValidator), complete: v.boolean() },
  handler: async (ctx, args) => {
    const resource = await ctx.db.get(args.resourceId);
    if (!resource || resource.kind !== "drive_source") return { read: [] as { sourceId: Id<"knowledgeSources">; fileId: string }[] };
    const now = Date.now();
    const read: { sourceId: Id<"knowledgeSources">; fileId: string }[] = [];
    const listed = new Set<string>();
    for (const file of args.files.slice(0, MAX_FOLDER_FILES)) {
      listed.add(file.fileId);
      const key = `drive:${file.fileId}`;
      const drive = { fileId: file.fileId, mimeType: file.mimeType, link: file.link, connectionId: resource.connectionId, resourceId: resource._id };
      const existing = await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", resource.companyId).eq("key", key)).first();
      if (!existing) {
        const sourceId = await ctx.db.insert("knowledgeSources", { companyId: resource.companyId, kind: "drive", label: file.name.slice(0, 200), status: "processing", key, contentType: file.mimeType, size: file.size, keepOriginal: false, drive, addedBy: resource.addedBy, createdAt: now, updatedAt: now });
        read.push({ sourceId, fileId: file.fileId });
        continue;
      }
      // Removed by a person after this choice was made: picking it again (a newer choice) brings it back; a sync does not.
      if (existing.status === "removed" && existing.updatedAt > resource.createdAt && existing.drive?.resourceId === resource._id) continue;
      const gone = SOURCE_GONE.includes(existing.status);
      const busy = existing.status === "processing" && existing.updatedAt > now - 10 * 60_000 && existing.revision === file.revision;
      const unchanged = existing.revision === file.revision && ["ready", "awaiting_confirmation", "unsupported"].includes(existing.status);
      // Checked and unchanged counts as synced: it is what "last synced" means to the person.
      await ctx.db.patch(existing._id, { label: file.name.slice(0, 200), drive, contentType: file.mimeType, size: file.size, ...(gone ? { status: "processing" as const, statusNote: undefined } : {}), ...(unchanged && !gone ? { syncedAt: now } : {}), updatedAt: now });
      if (!gone && (unchanged || busy)) continue;
      if (!gone) await ctx.db.patch(existing._id, { status: "processing", statusNote: undefined });
      read.push({ sourceId: existing._id, fileId: file.fileId });
    }
    if (args.complete) {
      // A folder holds at most MAX_FOLDER_FILES files, so its sources fit one read.
      for (const source of await ctx.db.query("knowledgeSources").withIndex("by_drive_resource", (q) => q.eq("drive.resourceId", resource._id)).take(MAX_FOLDER_FILES * 2)) {
        if (source.kind !== "drive" || !source.drive || listed.has(source.drive.fileId) || SOURCE_GONE.includes(source.status)) continue;
        // Deleted, trashed or moved out of the folder: with access to picked files only, Drive doesn't say which.
        // It is not "removed": that is a person's choice, and a file that comes back is used again.
        await stopSource(ctx, source, "deleted", "source_deleted");
        await ctx.db.patch(source._id, { statusNote: "It is no longer in the chosen Drive folder: deleted, in the trash or moved. If it comes back, Sync now uses it again." });
      }
    }
    return { read };
  },
});

/** A Drive file was read as text: it is stored like an upload, and what was paused because of it is used again. */
export const fileRead = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), revision: v.string(), method: methodValidator, text: v.string(), warnings: v.array(v.string()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "processing") return null;
    const recent = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).order("desc").take(10);
    const previous = recent[0] ?? null;
    const changed = previous !== null && previous.revision !== args.revision;
    // How its entries were last drafted, even when the latest reading wasn't drafted (read again after it came back).
    const drafted = recent.find((x) => x.drafted !== undefined)?.drafted;
    const extractionId = await saveReady(ctx, source, { revision: args.revision, method: args.method, text: args.text, sections: [], warnings: args.warnings, byModel: false, uncertain: false });
    await ctx.db.patch(source._id, { revision: args.revision, modifiedAt: Date.now() });
    const released = await releaseHolds(ctx, (await ctx.db.get(source._id))!);
    const trusted = (await trustOf(ctx, source)) !== null;
    // Drafts split by headings are kept in step for free. Drafts Selestial organized cost a credit, so the person decides.
    // A trusted source that was never drafted is split by headings at once: free, and what the Owner asked for.
    const plain = (changed && drafted === "plain") || (trusted && drafted === undefined && !previous?.drafting);
    let approved = 0;
    if (plain) {
      const fresh = (await ctx.db.get(source._id))!;
      await applyPlain(ctx, fresh, (await ctx.db.get(extractionId))!, {});
      if (trusted) await retireMissing(ctx, fresh, plainSections(args.text, fresh.label).map((s) => s.title));
    } else if (changed && drafted === "selestial") {
      await ctx.db.patch(source._id, { statusNote: "Changed in Google Drive since its drafts were made. Draft again to prepare the changes; approved entries keep their current words until you approve the new versions." });
      await askGoAhead(ctx, (await ctx.db.get(source._id))!, { needs: "drafting", credits: 1, revision: args.revision });
    }
    if (trusted) approved = await approveTrusted(ctx, (await ctx.db.get(source._id))!);
    await recordEvent(ctx, { companyId: source.companyId, type: "knowledge.source_synced", actor: { kind: "system" }, subject: { table: "knowledgeSources", id: source._id }, data: { changed, released, ...(trusted ? { approved } : {}) } });
    return null;
  },
});

/** A Drive PDF or image: held as a file until a person agrees to the credits, exactly like an upload. */
export const fileNeedsReading = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), storageId: v.id("_storage"), revision: v.string(), method: methodValidator, pages: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "processing") {
      await ctx.storage.delete(args.storageId);
      return null;
    }
    if (source.storageId) await ctx.storage.delete(source.storageId);
    await ctx.db.patch(source._id, { storageId: args.storageId, revision: args.revision });
    const credits = pageBlocks(args.pages ?? MAX_PDF_PAGES);
    await markAwaiting(ctx, (await ctx.db.get(source._id))!, { revision: args.revision, method: args.method, pages: args.pages, credits });
    // Drive files are read without anyone watching (a pick, a sync, the daily re-read): the go-ahead waits in Needs review.
    await askGoAhead(ctx, (await ctx.db.get(source._id))!, { needs: "reading", credits, revision: args.revision });
    return null;
  },
});

/** One file was deleted or unshared in Drive. */
export const fileLost = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), status: v.union(v.literal("deleted"), v.literal("access_lost")) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || SOURCE_GONE.includes(source.status)) return null;
    await stopSource(ctx, source, args.status, args.status === "deleted" ? "source_deleted" : "source_access_lost");
    await ctx.db.patch(source._id, { statusNote: args.status === "deleted" ? "The file was deleted or moved to the trash in Google Drive." : "Selestial can no longer open this file. Its owner may have stopped sharing it." });
    return null;
  },
});

/** The chosen file or folder itself was deleted or unshared. */
export const resourceLost = internalMutation({
  args: { resourceId: v.id("googleResources"), status: v.union(v.literal("deleted"), v.literal("access_lost")) },
  handler: async (ctx, args) => {
    const resource = await ctx.db.get(args.resourceId);
    if (!resource) return null;
    await ctx.db.patch(resource._id, { access: "lost", accessNote: args.status === "deleted" ? "It was deleted or moved to the trash in Google Drive." : "Selestial can no longer open it. Pick it again in Google's chooser." });
    await stopDriveChoice(ctx, resource, args.status);
    return null;
  },
});

// ── People ─────────────────────────────────────────────────────────────────────────────────────────

/** Sync now: reads the chosen Drive files again. Unchanged files are skipped and nothing is charged for them. */
export const syncNow = managerMutation({
  fullPlan: true,
  args: { resourceId: v.optional(v.id("googleResources")) },
  handler: async (ctx, args) => {
    const all = await knowledgeConnections(ctx, ctx.companyId);
    const connections = all.filter((c) => c.status === "connected");
    if (!connections.length) throw userError(all.some((c) => c.status === "expired") ? "Google needs to be reconnected. The Owner reconnects it under Settings › Connected apps." : "Google Drive isn't connected. The Owner connects it under Settings › Connected apps.");
    const rows = await knowledgeChoices(ctx, ctx.companyId, connections);
    const chosen = args.resourceId ? rows.filter((r) => r._id === args.resourceId) : rows;
    if (args.resourceId && !chosen.length) notFound();
    let queued = 0;
    for (const resource of chosen) {
      const result = await enqueue(ctx, { companyId: ctx.companyId, connectionId: resource.connectionId, kind: "knowledge_import", key: syncKey(resource._id), payload: { resourceId: resource._id }, requestedBy: ctx.member._id });
      if (!result.repeated) queued += 1;
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.drive_sync_requested", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { choices: chosen.length } });
    return { queued, choices: chosen.length };
  },
});

/**
 * The Owner trusts a Drive or Sheets knowledge choice, or stops trusting it (convex/lib/knowledge/trust.ts). Trusted:
 * what is read from it is approved without review, now and each time it changes. Untrusted: changes wait for review
 * again; what is already approved keeps working.
 */
export const setTrusted = ownerMutation({
  args: { resourceId: v.id("googleResources"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the company's Owner can trust a source.", "not_allowed");
    const resource = await ctx.db.get(args.resourceId);
    if (!resource || resource.companyId !== ctx.companyId || resource.kind !== "drive_source") notFound();
    if (args.trusted && resource!.access === "lost") throw userError("Selestial can't open this source right now. Pick it again first.");
    await ctx.db.patch(resource!._id, args.trusted ? { trustedBy: ctx.member._id, trustedAt: Date.now() } : { trustedBy: undefined, trustedAt: undefined });
    let sources = 0;
    if (args.trusted) {
      // Each file is brought up to date in its own step: a folder can hold many files, each with many entries.
      for (const source of await ctx.db.query("knowledgeSources").withIndex("by_drive_resource", (q) => q.eq("drive.resourceId", resource!._id)).take(MAX_FOLDER_FILES * 2)) {
        if (source.kind !== "drive" || source.status !== "ready") continue;
        await ctx.scheduler.runAfter(0, internal.knowledgeDrive.applyTrust, { sourceId: source._id });
        sources += 1;
      }
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.trusted ? "knowledge.source_trusted" : "knowledge.source_untrusted", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { sources } });
    return { sources };
  },
});

/** One file of a source the Owner just trusted: drafted by headings if it never was (free), then what waits is approved. */
export const applyTrust = internalMutation({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "ready" || !(await trustOf(ctx, source))) return null;
    const recent = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).order("desc").take(10);
    const extraction = recent[0];
    // Never drafted at all: split by headings now. Drafted by Selestial before: those entries are left as they are.
    if (extraction && extraction.status === "ready" && extraction.text && !extraction.drafting && !recent.some((x) => x.drafted !== undefined)) {
      await applyPlain(ctx, source, extraction, {});
      await retireMissing(ctx, source, plainSections(extraction.text, source.label).map((s) => s.title));
    }
    await approveTrusted(ctx, (await ctx.db.get(source._id))!);
    return null;
  },
});

/** The Drive side of Sources: the connection, what was chosen, and whether a read is under way. Owners and Managers. */
export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isManager(ctx.role)) return null;
    const connections = await knowledgeConnections(ctx, ctx.companyId);
    const connection = connections.find((c) => c.feature === "drive") ?? null;
    const sheets = connections.find((c) => c.feature === "sheets") ?? null;
    const resources = await knowledgeChoices(ctx, ctx.companyId, connections);
    const reading = new Set<string>();
    for (const status of ["queued", "running", "uncertain"] as const) {
      for (const job of await ctx.db.query("googleJobs").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(200)) {
        if (job.kind === "knowledge_import") reading.add(String((JSON.parse(job.payload) as { resourceId?: string }).resourceId));
      }
    }
    const sources = (await ctx.db.query("knowledgeSources").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(1000)).filter((s) => s.kind === "drive");
    const choices = [];
    for (const r of resources) {
      const trustedBy = await trustHolds(ctx, r);
      const truster = trustedBy ? await ctx.db.get(trustedBy) : null;
      choices.push({
        id: r._id,
        label: r.label,
        folder: r.detail === "application/vnd.google-apps.folder",
        spreadsheet: r.detail === GOOGLE_SHEET,
        from: r.connectionId === sheets?._id ? ("sheets" as const) : ("drive" as const),
        access: r.access,
        note: r.accessNote ?? null,
        reading: r.access === "unverified" || reading.has(r._id),
        files: sources.filter((s) => s.drive?.resourceId === r._id && s.status !== "removed").length,
        trusted: trustedBy !== null,
        trustedByName: truster?.name ?? null,
        trustedAt: trustedBy ? (r.trustedAt ?? null) : null,
      });
    }
    return {
      connected: connection?.status === "connected",
      status: connection?.status ?? "not_connected",
      email: connection?.email ?? null,
      sheetsConnected: sheets?.status === "connected",
      canChoose: ctx.role === "owner",
      canTrust: ctx.role === "owner" && !ctx.support,
      choices,
    };
  },
});
