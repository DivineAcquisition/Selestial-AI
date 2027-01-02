/**
 * Sources for Company Knowledge: uploaded files now, Google Drive files and web pages through the same records
 * (docs/knowledge/00-architecture.md). A source is read into an extraction; a person then has it drafted into
 * entries, which wait in Needs review. Nothing from a source reaches an agent until a person approves it.
 *
 * Costs (rate card 2026-12k): reading text, Word, Excel, CSV and web pages is free. A PDF or image is read by AI
 * only after a person confirms the credits shown (1 per started 10 pages, or per image). A voice note or recording
 * is transcribed by ElevenLabs the same way, after a go-ahead: 1 credit per started 10 minutes, for its real length. Drafting entries with
 * Selestial is 1 credit; drafting them yourself is free. Work that fails is never charged.
 *
 * Removing a source stops it at once: its extracted text is deleted, entries still in review are archived, and
 * approved entries are paused until the Owner or a Manager keeps them as Selestial's own copy or archives them.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { transcribe } from "./lib/ai/elevenlabs";
import { recordUsage } from "./lib/ai/usage";
import { REGISTRY } from "./lib/ai/registry";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { companyQuery, managerMutation } from "./lib/builders";
import { careSettings } from "./lib/clientCare/settings";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { detectFormat, ExtractError, extractLocal, MAX_PDF_PAGES, MAX_RECORDING_BYTES, MAX_SOURCE_BYTES, MAX_RECORDING_SECONDS, minuteBlocks, pageBlocks, pdfPageCount, recordingType, splitSections } from "./lib/knowledge/extract";
import { organize, ORGANIZE_MAX_PARTS, ORGANIZE_PART_CHARS, readDocument, type DocumentFile, type DraftEntry } from "./lib/knowledge/model";
import { policyFindings } from "./lib/knowledge/policy";
import { isTable, splitTable } from "./lib/knowledge/table";
import { approveTrusted } from "./lib/knowledge/trust";
import { EXTRACTION_METHODS, SOURCE_GONE, type ExtractionMethod, type HoldReason, type SourceStatus } from "./lib/knowledge/schema";
import { closeReviews, collectionFor, createEntry, ensureWorkspace, holdEntry, LIMITS, openReview, rebuildPassages, saveDraft, submitDraft, versionOf } from "./lib/knowledge/store";
import { isManager } from "./lib/roles";
import { allow } from "./lib/rateLimit";
import { admitFile, clearance } from "./lib/files/intake";
import { readableUrl, readStoredFile } from "./lib/files/read";
import { signedKnowledgeFileUrl } from "./lib/knowledge/fileLinks";
import { scanRequired } from "./lib/recruiter/fileScan";
import { freshUpload } from "./lib/uploads";

const SOURCE_PAGE = (id: Id<"knowledgeSources">) => `/app/knowledge/sources/${id}`;

const STATUS_WORDS: Record<SourceStatus, string> = {
  queued: "Waiting to be read",
  processing: "Reading",
  awaiting_confirmation: "Needs your go-ahead",
  ready: "Read",
  failed: "Couldn't be read",
  unsupported: "Not supported",
  temporary_error: "Try again",
  auth_expired: "Reconnect Google",
  deleted: "Deleted in Drive",
  access_lost: "Access removed",
  disconnected: "Drive disconnected",
  removed: "Removed",
};

async function ownedSource(ctx: QueryCtx & { companyId: Id<"companies"> }, sourceId: string): Promise<Doc<"knowledgeSources">> {
  const id = ctx.db.normalizeId("knowledgeSources", sourceId);
  const source = id ? await ctx.db.get(id) : null;
  if (!source || source.companyId !== ctx.companyId) notFound();
  return source;
}

async function latestExtraction(ctx: QueryCtx, source: Doc<"knowledgeSources">): Promise<Doc<"knowledgeExtractions"> | null> {
  return ctx.db
    .query("knowledgeExtractions")
    .withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id))
    .order("desc")
    .first();
}

function extractionView(row: Doc<"knowledgeExtractions"> | null) {
  if (!row) return null;
  return {
    id: row._id,
    method: row.method,
    status: row.status,
    pages: row.pages ?? null,
    seconds: row.seconds ?? null,
    chars: row.chars ?? null,
    byModel: row.byModel,
    uncertain: row.uncertain,
    warnings: row.warnings,
    error: row.error ?? null,
    credits: row.credits ?? null,
    drafted: row.drafted ?? null,
    drafting: row.drafting === true,
    draftError: row.draftError ?? null,
    sections: row.sections?.length ?? 0,
  };
}

const METHOD_WORDS: Record<ExtractionMethod, string> = {
  text: "Text",
  markdown: "Markdown",
  csv: "CSV",
  docx: "Word",
  xlsx: "Excel",
  google_doc: "Google Doc",
  google_sheet: "Google Sheet",
  google_slides: "Google Slides (text only)",
  pdf_model: "PDF, read by AI",
  image_model: "Image, read by AI",
  html: "Web page",
  transcript: "Recording, transcribed by AI",
};

// ── Reading ────────────────────────────────────────────────────────────────────────────────────

/** Sources, newest first. Sources are the Owner's and Managers': others see none. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isManager(ctx.role)) return { canManage: false, sources: [] };
    const rows = await ctx.db
      .query("knowledgeSources")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(200);
    const sources = [];
    for (const row of rows) {
      if (row.status === "removed") continue;
      const extraction = await latestExtraction(ctx, row);
      const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", ctx.companyId).eq("sourceId", row._id)).take(100);
      sources.push({
        id: row._id,
        kind: row.kind,
        label: row.label,
        status: row.status,
        statusLabel: STATUS_WORDS[row.status],
        statusNote: row.statusNote ?? null,
        size: row.size ?? null,
        method: extraction ? METHOD_WORDS[extraction.method] : null,
        extraction: extractionView(extraction),
        entries: entries.filter((e) => e.status !== "archived").length,
        updatedAt: row.updatedAt,
        syncedAt: row.syncedAt ?? null,
      });
    }
    return { canManage: true, sources };
  },
});

export const source = companyQuery({
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) notFound();
    const row = await ownedSource(ctx, args.sourceId);
    if (row.status === "removed") notFound();
    const extraction = await latestExtraction(ctx, row);
    const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", ctx.companyId).eq("sourceId", row._id)).take(100);
    const collection = row.collectionId ? await ctx.db.get(row.collectionId) : null;
    return {
      id: row._id,
      kind: row.kind,
      label: row.label,
      status: row.status,
      statusLabel: STATUS_WORDS[row.status],
      statusNote: row.statusNote ?? null,
      size: row.size ?? null,
      contentType: row.contentType ?? null,
      keepOriginal: row.keepOriginal,
      hasOriginal: row.storageId !== undefined,
      url: row.url ?? null,
      driveLink: row.drive?.link ?? null,
      collection: collection ? { id: collection._id, name: collection.name } : null,
      method: extraction ? METHOD_WORDS[extraction.method] : null,
      extraction: extractionView(extraction),
      /** What was read, so the person can check it before drafting. Long text is shown in part. */
      text: extraction?.text ? extraction.text.slice(0, 20_000) : null,
      textCut: (extraction?.text?.length ?? 0) > 20_000,
      entries: entries.map((e) => ({ id: e._id, title: e.title, status: e.status, held: e.hold !== undefined })),
      createdAt: row.createdAt,
      syncedAt: row.syncedAt ?? null,
    };
  },
});

/**
 * A link to the original file, when the person chose to keep it: a signed address that stops working within the
 * hour, checked again on every request (`fileForLink`), so a removed source or a quarantined file stops opening at
 * once. Never a lasting storage address. Null when the file isn't cleared or this deployment can't sign.
 */
export const originalUrl = companyQuery({
  args: { sourceId: v.string(), asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) notFound();
    const row = await ownedSource(ctx, args.sourceId);
    if (!row.storageId || SOURCE_GONE.includes(row.status)) return null;
    if ((await clearance(ctx, row.storageId, scanRequired())).state !== "cleared") return null;
    return signedKnowledgeFileUrl(row._id, args.asOf);
  },
});

/** The stored file behind a signed knowledge address, or null: the source is gone, not kept, or not cleared. */
export const fileForLink = internalQuery({
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgeSources", args.sourceId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || !row.storageId || SOURCE_GONE.includes(row.status)) return null;
    if ((await clearance(ctx, row.storageId, scanRequired())).state !== "cleared") return null;
    return { storageId: row.storageId, contentType: row.contentType, label: row.label };
  },
});

// ── Adding a file ──────────────────────────────────────────────────────────────────────────────

export const uploadUrl = managerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `knowledge.upload:${ctx.member._id}`, 40, 10 * 60_000))) throw userError("Too many uploads in a few minutes. Wait a moment.");
    return ctx.storage.generateUploadUrl();
  },
});

/**
 * A file uploaded to Company Knowledge. The same file added again is recognized by its content and not read
 * twice. Reading starts at once for formats Selestial reads itself; a PDF or image waits for a go-ahead.
 */
export const addUpload = managerMutation({
  fullPlan: true,
  args: { storageId: v.id("_storage"), name: v.string(), collectionId: v.optional(v.string()), keepOriginal: v.boolean(), durationSeconds: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await ensureWorkspace(ctx, ctx.companyId);
    const label = args.name.trim().slice(0, 200) || "Uploaded file";
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) throw userError("The upload wasn't found. Try again.");
    // A recording: its length, as the browser read it, prices the go-ahead. The charge follows the real length.
    const recording = recordingType(label, meta.contentType ?? undefined) !== null;
    const seconds = recording && args.durationSeconds !== undefined && Number.isFinite(args.durationSeconds) && args.durationSeconds > 0 ? Math.round(args.durationSeconds) : undefined;
    // Too big or too long: the source says why and the recording is deleted at once. Not thrown, so the delete stands.
    if (recording && (meta.size > MAX_RECORDING_BYTES || (seconds ?? 0) > MAX_RECORDING_SECONDS)) {
      await ctx.storage.delete(args.storageId);
      const now = Date.now();
      const sourceId = await ctx.db.insert("knowledgeSources", {
        companyId: ctx.companyId,
        kind: "upload",
        label,
        status: "unsupported",
        statusNote: meta.size > MAX_RECORDING_BYTES ? "Recordings can be up to 500 MB. Save a smaller copy (audio only is much smaller) and add it again." : "Recordings can be up to 3 hours long. Split it and add the parts.",
        key: `refused:${meta.sha256}:${now}`,
        contentType: (meta.contentType ?? "").split(";")[0].trim().toLowerCase() || undefined,
        size: meta.size,
        ...(seconds !== undefined ? { mediaSeconds: seconds } : {}),
        keepOriginal: false,
        addedBy: ctx.member._id,
        createdAt: now,
        updatedAt: now,
      });
      return { sourceId, duplicate: false };
    }
    const collection = args.collectionId ? await collectionFor(ctx, ctx.companyId, args.collectionId) : null;
    const key = `sha:${meta.sha256}`;
    const same = (await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).take(10)).find((row) => !SOURCE_GONE.includes(row.status));
    if (same) {
      await ctx.storage.delete(args.storageId);
      return { sourceId: same._id, duplicate: true };
    }
    // Every file Selestial reads goes through the shared intake: its type and size now, its own bytes and the virus
    // check before anything reads it (extract waits for the verdict). Recordings are never opened by Selestial.
    if (!recording) {
      const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "knowledge", source: "knowledge.upload", companyId: ctx.companyId, fromLink: false });
      if ("refused" in admitted) {
        await ctx.storage.delete(args.storageId);
        const at = Date.now();
        const sourceId = await ctx.db.insert("knowledgeSources", {
          companyId: ctx.companyId,
          kind: "upload",
          label,
          status: "unsupported",
          statusNote: admitted.refused,
          key: `refused:${meta.sha256}:${at}`,
          contentType: (meta.contentType ?? "").split(";")[0].trim().toLowerCase() || undefined,
          size: meta.size,
          keepOriginal: false,
          addedBy: ctx.member._id,
          createdAt: at,
          updatedAt: at,
        });
        return { sourceId, duplicate: false };
      }
    }
    const now = Date.now();
    const sourceId = await ctx.db.insert("knowledgeSources", {
      companyId: ctx.companyId,
      kind: "upload",
      label,
      status: "queued",
      key,
      contentType: (meta.contentType ?? "").split(";")[0].trim().toLowerCase() || undefined,
      size: meta.size,
      ...(seconds !== undefined ? { mediaSeconds: seconds } : {}),
      storageId: args.storageId,
      keepOriginal: args.keepOriginal,
      revision: meta.sha256,
      collectionId: collection?._id,
      addedBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.source_added", actor: byMember(ctx), subject: { table: "knowledgeSources", id: sourceId }, data: { kind: "upload" } });
    await ctx.scheduler.runAfter(0, internal.knowledgeSources.extract, { sourceId });
    return { sourceId, duplicate: false };
  },
});

/** Text a person pasted or typed in as a source, read the same way as an uploaded text file. */
export const addText = managerMutation({
  fullPlan: true,
  args: { label: v.string(), text: v.string(), collectionId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await ensureWorkspace(ctx, ctx.companyId);
    const label = args.label.trim().slice(0, 200) || "Pasted text";
    const text = args.text.trim();
    if (!text) throw userError("Paste some text first.");
    if (text.length > 200_000) throw userError("That's more text than Selestial reads at once. Paste it in parts.");
    const collection = args.collectionId ? await collectionFor(ctx, ctx.companyId, args.collectionId) : null;
    const hash = await sha256(text);
    const key = `sha:${hash}`;
    const same = (await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).take(10)).find((row) => !SOURCE_GONE.includes(row.status));
    if (same) return { sourceId: same._id, duplicate: true };
    const now = Date.now();
    const sourceId = await ctx.db.insert("knowledgeSources", { companyId: ctx.companyId, kind: "upload", label, status: "processing", key, contentType: "text/plain", size: text.length, keepOriginal: false, revision: hash, collectionId: collection?._id, addedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await saveReady(ctx, (await ctx.db.get(sourceId))!, { revision: hash, method: "text", text, sections: [], warnings: [], byModel: false, uncertain: false });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.source_added", actor: byMember(ctx), subject: { table: "knowledgeSources", id: sourceId }, data: { kind: "text" } });
    return { sourceId, duplicate: false };
  },
});

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Extraction (internal) ──────────────────────────────────────────────────────────────────────

export const toExtract = internalQuery({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "queued" || !source.storageId) return null;
    const cleared = await clearance(ctx, source.storageId, scanRequired());
    return { storageId: source.storageId, label: source.label, contentType: source.contentType, revision: source.revision ?? "", size: source.size ?? 0, mediaSeconds: source.mediaSeconds ?? null, clearance: cleared, createdAt: source.createdAt };
  },
});

export const markProcessing = internalMutation({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "queued") return false;
    await ctx.db.patch(source._id, { status: "processing", updatedAt: Date.now() });
    return true;
  },
});

/** How long a file waits for its intake verdict, and how often extract looks again. */
const CLEARANCE_WAIT_MS = 30 * 60_000;
const CLEARANCE_RECHECK_MS = 20_000;

export const extract = internalAction({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runQuery(internal.knowledgeSources.toExtract, args);
    if (!job) return null;
    // Nothing reads the file, or hands it to a model, until intake has a verdict on it.
    if (job.clearance.state === "waiting") {
      if (Date.now() - job.createdAt > CLEARANCE_WAIT_MS) {
        await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "failed", note: "The virus check didn't finish, so the file wasn't read. Add it again." });
      } else {
        await ctx.scheduler.runAfter(CLEARANCE_RECHECK_MS, internal.knowledgeSources.extract, args);
      }
      return null;
    }
    if (job.clearance.state === "blocked") {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "failed", note: `${job.clearance.words}. It wasn't read.` });
      return null;
    }
    if (!(await ctx.runMutation(internal.knowledgeSources.markProcessing, args))) return null;
    // A recording is never loaded here: it waits for the go-ahead, then ElevenLabs fetches it by a short-lived link.
    if (recordingType(job.label, job.contentType) !== null) {
      if (job.size > MAX_RECORDING_BYTES) {
        await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "unsupported", note: "Recordings can be up to 500 MB. Save a smaller copy and add it again." });
        return null;
      }
      const seconds = job.mediaSeconds ?? undefined;
      await ctx.runMutation(internal.knowledgeSources.awaitConfirmation, { sourceId: args.sourceId, revision: job.revision, method: "transcript", seconds, credits: minuteBlocks(seconds ?? MAX_RECORDING_SECONDS) });
      return null;
    }
    // Checked before the bytes are loaded, so an oversized file can't run the reader out of memory.
    if (job.size > MAX_SOURCE_BYTES) {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "unsupported", note: `This file is ${(job.size / 1048576).toFixed(1)} MB. Files up to ${MAX_SOURCE_BYTES / 1048576} MB can be read: split it and add the parts.` });
      return null;
    }
    const read = await readStoredFile(ctx, job.storageId);
    if (!read.ok) {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "failed", note: read.gate === "missing" ? "The file couldn't be opened. Add it again." : read.words });
      return null;
    }
    const bytes = new Uint8Array(await read.blob.arrayBuffer());
    const detected = detectFormat(job.label, job.contentType, bytes);
    if (!detected.ok) {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "unsupported", note: detected.reason });
      return null;
    }
    if (detected.byModel) {
      const pages = detected.method === "pdf_model" ? pdfPageCount(bytes) : 1;
      if (pages !== null && pages > MAX_PDF_PAGES) {
        await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "unsupported", note: `This PDF has ${pages} pages. Selestial reads up to ${MAX_PDF_PAGES} at a time: split it and add the parts.` });
        return null;
      }
      await ctx.runMutation(internal.knowledgeSources.awaitConfirmation, { sourceId: args.sourceId, revision: job.revision, method: detected.method, pages: pages ?? undefined, credits: pageBlocks(pages ?? MAX_PDF_PAGES) });
      return null;
    }
    try {
      const read = extractLocal(detected.method, bytes, job.label);
      await ctx.runMutation(internal.knowledgeSources.ready, { sourceId: args.sourceId, revision: job.revision, method: detected.method, text: read.text, warnings: read.warnings, byModel: false, uncertain: false });
    } catch (error) {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: args.sourceId, status: "failed", note: error instanceof ExtractError ? error.message : "This file couldn't be read. Check it opens, then add it again." });
    }
    return null;
  },
});

const methodValidator = v.union(...EXTRACTION_METHODS.map((m) => v.literal(m)));

export const failed = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), status: v.union(v.literal("failed"), v.literal("unsupported"), v.literal("temporary_error")), note: v.string() },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || SOURCE_GONE.includes(source.status)) return null;
    const now = Date.now();
    // A file that can't be read is not kept, unless the person asked to keep the original.
    if (source.storageId && !source.keepOriginal && args.status !== "temporary_error") {
      await ctx.storage.delete(source.storageId);
      await ctx.db.patch(source._id, { storageId: undefined });
    }
    await ctx.db.patch(source._id, { status: args.status, statusNote: args.note.slice(0, 400), updatedAt: now });
    return null;
  },
});

export const awaitConfirmation = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), revision: v.string(), method: methodValidator, pages: v.optional(v.number()), seconds: v.optional(v.number()), credits: v.number() },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "processing") return null;
    await markAwaiting(ctx, source, args);
    return null;
  },
});

/** A PDF or image waits for a person to agree to the credits. Nothing is read or charged until then. */
export async function markAwaiting(ctx: MutationCtx, source: Doc<"knowledgeSources">, args: { revision: string; method: ExtractionMethod; pages?: number; seconds?: number; credits: number }): Promise<void> {
  const now = Date.now();
  await ctx.db.insert("knowledgeExtractions", { companyId: source.companyId, sourceId: source._id, revision: args.revision, method: args.method, status: "awaiting_confirmation", pages: args.pages, seconds: args.seconds, byModel: true, uncertain: false, warnings: [], credits: args.credits, createdAt: now, updatedAt: now });
  const minutes = args.seconds !== undefined ? Math.max(1, Math.round(args.seconds / 60)) : null;
  await ctx.db.patch(source._id, {
    status: "awaiting_confirmation",
    statusNote: args.method === "transcript" ? (minutes !== null ? `This recording is about ${minutes} minute${minutes === 1 ? "" : "s"} long. Transcribing it uses ${args.credits} credit${args.credits === 1 ? "" : "s"}, for its real length.` : `Selestial couldn't tell how long this recording is, so up to ${args.credits} credits (3 hours) are held. You are charged only for its real length: 1 credit per started 10 minutes.`) : args.method === "image_model" ? "Selestial reads images with AI. It uses 1 credit." : args.pages ? `This PDF has ${args.pages} page${args.pages === 1 ? "" : "s"}. Reading it with AI uses ${args.credits} credit${args.credits === 1 ? "" : "s"}.` : `Reading this PDF with AI uses up to ${args.credits} credits: 1 for every 10 pages actually read.`,
    updatedAt: now,
  });
}

/**
 * A changed source whose catching up costs credits waits in Needs review, with the cost, until an Owner or Manager
 * gives the go-ahead (the owner's decision of December 6, 2026). One open item per source; a later change updates it.
 */
export async function askGoAhead(ctx: MutationCtx, source: Doc<"knowledgeSources">, need: { needs: "reading" | "drafting" | "transcribing"; credits: number; revision: string }): Promise<void> {
  await openReview(ctx, { companyId: source.companyId, kind: "source_changed", key: `changed:${source._id}`, sourceId: source._id, detail: { kind: "source_changed", ...need }, access: "managers", priority: "normal" });
}

/** Closes a source's go-ahead item once the work was started, is no longer needed, or the source went away. */
export async function settleGoAhead(ctx: MutationCtx, source: Pick<Doc<"knowledgeSources">, "_id" | "companyId">, how: { resolution: string; by?: Id<"members">; dismissed?: boolean; needs?: ("reading" | "drafting" | "transcribing")[] }): Promise<void> {
  const rows = await ctx.db.query("knowledgeReviews").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(100);
  const now = Date.now();
  for (const row of rows) {
    if (row.status !== "open" || row.detail.kind !== "source_changed") continue;
    if (how.needs && !how.needs.includes(row.detail.needs)) continue;
    await ctx.db.patch(row._id, { status: how.dismissed ? "dismissed" : "resolved", resolution: how.resolution, resolvedAt: now, updatedAt: now, ...(how.by ? { resolvedBy: how.by } : {}) });
  }
}

export const ready = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), revision: v.string(), method: methodValidator, text: v.string(), warnings: v.array(v.string()), byModel: v.boolean(), uncertain: v.boolean(), pages: v.optional(v.number()), extractionId: v.optional(v.id("knowledgeExtractions")) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || (source.status !== "processing" && source.status !== "awaiting_confirmation")) return null;
    await saveReady(ctx, source, { ...args, sections: [] });
    return null;
  },
});

/**
 * Stores what was read, lets go of the file unless it is kept, and proposes Playbook changes the text implies.
 * Exported for Drive and web sources, which arrive here the same way.
 */
export async function saveReady(
  ctx: MutationCtx,
  source: Doc<"knowledgeSources">,
  read: { revision: string; method: ExtractionMethod; text: string; sections: { heading: string; text: string }[]; warnings: string[]; byModel: boolean; uncertain: boolean; pages?: number; extractionId?: Id<"knowledgeExtractions"> },
): Promise<Id<"knowledgeExtractions">> {
  const now = Date.now();
  const fields = { revision: read.revision, method: read.method, status: "ready" as const, text: read.text, sections: read.sections, chars: read.text.length, pages: read.pages, byModel: read.byModel, uncertain: read.uncertain, warnings: read.warnings.slice(0, 30), updatedAt: now };
  let extractionId = read.extractionId;
  if (extractionId) await ctx.db.patch(extractionId, fields);
  else extractionId = await ctx.db.insert("knowledgeExtractions", { companyId: source.companyId, sourceId: source._id, ...fields, createdAt: now });
  // Older readings of this source are no longer needed: their text goes.
  const older = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(50);
  for (const row of older) if (row._id !== extractionId && (row.text !== undefined || row.heldTranscript !== undefined)) await ctx.db.patch(row._id, { text: undefined, sections: undefined, heldTranscript: undefined, status: row.status === "ready" ? "purged" : row.status });
  if (source.storageId && !source.keepOriginal) {
    await ctx.storage.delete(source.storageId);
    await ctx.db.patch(source._id, { storageId: undefined });
  }
  await ctx.db.patch(source._id, { status: "ready", statusNote: undefined, syncedAt: now, updatedAt: now });
  await settleGoAhead(ctx, source, { resolution: "Read.", needs: ["reading", "transcribing"] });
  const company = await ctx.db.get(source.companyId);
  if (company) {
    for (const finding of policyFindings(read.text, careSettings(company).policy)) {
      await openReview(ctx, {
        companyId: source.companyId,
        kind: "policy_proposal",
        key: `policy:${finding.target}:${finding.proposedValue}`,
        sourceId: source._id,
        detail: { kind: "policy_proposal", ...finding },
        access: "managers",
        priority: "normal",
      });
    }
  }
  return extractionId;
}

// ── Reading a PDF or image with AI, after a go-ahead ───────────────────────────────────────────

/** The go-ahead to read a PDF or image with AI, for the credits shown. Nothing is charged if reading fails. */
export const confirmReading = managerMutation({
  fullPlan: true,
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    const source = await ownedSource(ctx, args.sourceId);
    if (source.status !== "awaiting_confirmation") throw userError("This file isn't waiting to be read.");
    const extraction = await latestExtraction(ctx, source);
    if (!extraction || extraction.status !== "awaiting_confirmation" || !extraction.credits) throw userError("This file isn't waiting to be read.");
    const recording = extraction.method === "transcript";
    // Checked again at the go-ahead: nothing is charged or sent to a model for a file intake hasn't cleared.
    if (!recording && source.storageId) {
      const cleared = await clearance(ctx, source.storageId, scanRequired());
      if (cleared.state === "waiting") throw userError("The file is still being checked. Try again in a minute.");
      if (cleared.state === "blocked") throw userError(`${cleared.words}. Nothing was charged.`);
    }
    const opened = await openExecution(ctx, {
      company: ctx.company,
      key: `knowledge.${recording ? "transcribe" : "read"}:${extraction._id}:${extraction.updatedAt}`,
      agent: "knowledge",
      task: recording ? "knowledge_transcription" : "knowledge_page_reading",
      units: extraction.credits,
      autonomous: false,
      memberId: ctx.member._id,
      source: { table: "knowledgeSources", id: source._id },
      origin: "member",
      link: { label: source.label, path: SOURCE_PAGE(source._id) },
    });
    if (!opened.ok) return { ok: false as const, message: opened.message };
    const now = Date.now();
    await ctx.db.patch(extraction._id, { status: "extracting", executionId: opened.executionId, requestedBy: ctx.member._id, updatedAt: now });
    await ctx.db.patch(source._id, { status: "processing", statusNote: undefined, updatedAt: now });
    await settleGoAhead(ctx, source, { resolution: "Go-ahead given.", by: ctx.member._id, needs: ["reading", "transcribing"] });
    await ctx.scheduler.runAfter(0, internal.knowledgeSources.readWithModel, { extractionId: extraction._id });
    return { ok: true as const, credits: opened.credits };
  },
});

export const toRead = internalQuery({
  args: { extractionId: v.id("knowledgeExtractions") },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || extraction.status !== "extracting" || !extraction.executionId) return null;
    const source = await ctx.db.get(extraction.sourceId);
    if (!source || source.status !== "processing" || !source.storageId) return null;
    return { executionId: extraction.executionId, storageId: source.storageId, sourceId: source._id, method: extraction.method, revision: extraction.revision, label: source.label, contentType: source.contentType, held: extraction.heldTranscript ?? null };
  },
});

export const readWithModel = internalAction({
  args: { extractionId: v.id("knowledgeExtractions") },
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runQuery(internal.knowledgeSources.toRead, args);
    if (!job) return null;
    const reserved = await reserveExecution(ctx, job.executionId);
    if (!reserved.ok) {
      await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: `${reserved.message}`, retryable: true, notAnAttempt: true });
      return null;
    }
    if (job.method === "transcript") {
      // Already transcribed, and held back until the go-ahead covered its real length: not sent again.
      if (job.held) {
        await ctx.runMutation(internal.knowledgeSources.transcribed, { extractionId: args.extractionId, text: job.held.text, seconds: job.held.seconds, speakers: job.held.speakers, language: job.held.language, reused: true });
        return null;
      }
      const address = await readableUrl(ctx, job.storageId);
      const mimeType = recordingType(job.label, job.contentType);
      if (!address.ok || !mimeType) {
        await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: address.ok ? "The recording couldn't be opened. Nothing was charged." : `${address.words} Nothing was charged.`, retryable: !address.ok, notAnAttempt: !address.ok });
        return null;
      }
      const url = address.url;
      const heard = await transcribe(paidAi(ctx, { payer: { executionId: job.executionId }, agent: "knowledge", what: "knowledge.transcription", leaseMs: 15 * 60_000 }), { url, mimeType }, () => ctx.runAction(internal.recordings.measure, { url }));
      if (!heard.ok) {
        // A timeout may still be finished and billed by ElevenLabs, so it is metered even though nothing is charged.
        await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: heard.note, retryable: heard.kind !== "rejected_input", providerMayHaveBilled: heard.kind === "timeout" || heard.kind === "uncertain" });
        return null;
      }
      await ctx.runMutation(internal.knowledgeSources.transcribed, { extractionId: args.extractionId, text: heard.transcript.text, seconds: heard.transcript.seconds, speakers: heard.transcript.speakers, language: heard.transcript.language ?? undefined });
      return null;
    }
    const read = await readStoredFile(ctx, job.storageId);
    if (!read.ok && read.gate !== "missing") {
      await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: `${read.words} Nothing was charged.`, retryable: true, notAnAttempt: true });
      return null;
    }
    const bytes = read.ok ? new Uint8Array(await read.blob.arrayBuffer()) : null;
    const detected = bytes ? detectFormat(job.label, job.contentType, bytes) : null;
    if (!bytes || !detected?.ok || !detected.byModel) {
      await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: "The file couldn't be opened. Nothing was charged.", retryable: false });
      return null;
    }
    const outcome = await readDocument(paidAi(ctx, { payer: { executionId: job.executionId }, agent: "knowledge", what: "knowledge.document_read" }), { bytes, mimeType: detected.mimeType as DocumentFile["mimeType"] });
    if (!outcome.ok) {
      await ctx.runMutation(internal.knowledgeSources.readEnded, { extractionId: args.extractionId, note: outcome.note, retryable: outcome.state !== "refused", model: outcome.model ? { provider: outcome.model.provider, model: outcome.model.model } : undefined });
      return null;
    }
    await ctx.runMutation(internal.knowledgeSources.readDone, { extractionId: args.extractionId, reading: outcome.reading, model: { provider: outcome.model.provider, model: outcome.model.model }, usage: outcome.usage });
    return null;
  },
});

/** Paid attempts at one file before Selestial stops offering to try again. Each failure is free to the company. */
const MAX_ATTEMPTS = 3;

export type ReadEnding = { note: string; retryable: boolean; providerMayHaveBilled?: boolean; notAnAttempt?: boolean };

/**
 * A paid read ended without words: its hold is released (nothing charged), a transcription the provider may have
 * billed is recorded as uncertain, and the go-ahead can be given again until it has failed MAX_ATTEMPTS times.
 */
export async function endRead(ctx: MutationCtx, extraction: Doc<"knowledgeExtractions">, args: ReadEnding): Promise<void> {
  if (extraction.executionId) await finishExecution(ctx, extraction.executionId, { ended: "failed" });
  if (args.providerMayHaveBilled && extraction.method === "transcript") {
    await recordUsage(ctx, { companyId: extraction.companyId, memberId: extraction.requestedBy, feature: "knowledge_read", capability: "transcribe", model: REGISTRY.transcribe.primary, units: { audioSeconds: extraction.seconds ?? MAX_RECORDING_SECONDS }, outcome: "uncertain" });
  }
  const now = Date.now();
  // Credits that couldn't be held (a billing refusal) isn't an attempt: nothing was sent to a provider.
  const attempts = (extraction.attempts ?? 0) + (args.notAnAttempt ? 0 : 1);
  const retryable = args.retryable && attempts < MAX_ATTEMPTS;
  const note = (args.retryable && !retryable ? `${args.note} It failed ${MAX_ATTEMPTS} times, so Selestial stopped trying. Remove it and add it again later.` : args.note).slice(0, 400);
  // The go-ahead can be given again: a new execution is opened then. Words held for a longer recording go when it
  // has failed for good.
  await ctx.db.patch(extraction._id, { status: retryable ? "awaiting_confirmation" : "failed", executionId: undefined, error: note, attempts, ...(retryable ? {} : { heldTranscript: undefined }), updatedAt: now });
  const source = await ctx.db.get(extraction.sourceId);
  if (source && !SOURCE_GONE.includes(source.status)) await ctx.db.patch(source._id, { status: retryable ? "awaiting_confirmation" : "failed", statusNote: note, updatedAt: now });
}

export const readEnded = internalMutation({
  args: { extractionId: v.id("knowledgeExtractions"), note: v.string(), retryable: v.boolean(), model: v.optional(v.object({ provider: v.string(), model: v.string() })), providerMayHaveBilled: v.optional(v.boolean()), notAnAttempt: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || extraction.status !== "extracting") return null;
    await endRead(ctx, extraction, args);
    return null;
  },
});

/**
 * A recording came back as words. It is charged for its real length (never more than the go-ahead held), and a
 * recording with no speech in it is not charged at all.
 */
export const transcribed = internalMutation({
  args: { extractionId: v.id("knowledgeExtractions"), text: v.string(), seconds: v.number(), speakers: v.number(), language: v.optional(v.string()), reused: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || extraction.status !== "extracting" || !extraction.executionId || extraction.method !== "transcript") return null;
    const source = await ctx.db.get(extraction.sourceId);
    const entry = REGISTRY.transcribe.primary;
    if (!args.reused) await recordUsage(ctx, { companyId: extraction.companyId, memberId: extraction.requestedBy, feature: "knowledge_read", capability: "transcribe", model: entry, units: { audioSeconds: args.seconds }, outcome: "ok" });
    const text = args.text.trim().slice(0, 400_000);
    const tooLong = args.seconds > MAX_RECORDING_SECONDS;
    if (!source || source.status !== "processing" || !text || tooLong) {
      await finishExecution(ctx, extraction.executionId, { ended: "failed" });
      const note = tooLong ? "This recording is longer than 3 hours. Nothing was charged. Split it and add the parts." : !text ? "No speech was found in this recording. Nothing was charged." : "Transcribing stopped.";
      await ctx.db.patch(extraction._id, { status: "failed", error: note, heldTranscript: undefined, updatedAt: Date.now() });
      if (source && source.status === "processing") await ctx.db.patch(source._id, { status: "failed", statusNote: note, updatedAt: Date.now() });
      return null;
    }
    // Longer than the go-ahead covered (the length came from the person's browser): nothing is charged and the
    // words are held back, unseen, until someone agrees to the measured length. They are not transcribed again.
    const blocks = minuteBlocks(args.seconds);
    const agreed = extraction.credits ?? 1;
    if (blocks > agreed) {
      await finishExecution(ctx, extraction.executionId, { ended: "failed" });
      const now = Date.now();
      const minutes = Math.max(1, Math.round(args.seconds / 60));
      const note = `This recording is ${minutes} minutes long, longer than the length its file reported, so it needs ${blocks} credits, not ${agreed}. Nothing was charged. Its words are ready and are shown once you agree to ${blocks} credits.`;
      await ctx.db.patch(extraction._id, { status: "awaiting_confirmation", executionId: undefined, credits: blocks, seconds: args.seconds, heldTranscript: { text, seconds: args.seconds, speakers: args.speakers, language: args.language }, error: undefined, updatedAt: now });
      await ctx.db.patch(source._id, { status: "awaiting_confirmation", mediaSeconds: args.seconds, statusNote: note, updatedAt: now });
      return null;
    }
    await finishExecution(ctx, extraction.executionId, { completedUnits: Math.min(blocks, agreed) });
    const warnings = [
      "Transcribed by AI. Check names, prices, numbers and dates against the recording before approving.",
      ...(args.speakers > 1 ? [`${args.speakers} speakers are labelled Speaker 1, Speaker 2 and so on. Selestial doesn't know who they are.`] : []),
      "Spoken words wander. Drafts keep only what reads as a rule, an answer or a procedure; check nothing said in passing became a promise.",
    ];
    await saveReady(ctx, source, { revision: extraction.revision, method: "transcript", text, sections: [], warnings, byModel: true, uncertain: true, extractionId: extraction._id });
    await ctx.db.patch(extraction._id, { seconds: args.seconds, heldTranscript: undefined });
    await ctx.db.patch(source._id, { mediaSeconds: args.seconds });
    return null;
  },
});

const readingValidator = v.object({ isDocument: v.boolean(), pages: v.number(), markdown: v.string(), uncertain: v.array(v.object({ where: v.string(), what: v.string() })), handwriting: v.boolean() });

export const readDone = internalMutation({
  args: { extractionId: v.id("knowledgeExtractions"), reading: readingValidator, model: v.object({ provider: v.string(), model: v.string() }), usage: v.object({ inputTokens: v.number(), outputTokens: v.number() }) },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || extraction.status !== "extracting" || !extraction.executionId) return null;
    const source = await ctx.db.get(extraction.sourceId);
    const entry = REGISTRY.image_understanding.primary;
    await recordUsage(ctx, { companyId: extraction.companyId, memberId: extraction.requestedBy, feature: "knowledge_read", capability: "image_understanding", model: { provider: entry.provider, model: args.model.model, rates: entry.rates }, units: args.usage, outcome: "ok" });
    const text = args.reading.markdown.trim().slice(0, 400_000);
    // Removed while it was being read: the reading is thrown away and nothing is charged.
    if (!source || source.status !== "processing" || !args.reading.isDocument || !text) {
      await finishExecution(ctx, extraction.executionId, { ended: "failed" });
      const note = !args.reading.isDocument || !text ? "This file doesn't look like a document with text to read. Nothing was charged." : "Reading stopped.";
      await ctx.db.patch(extraction._id, { status: "failed", error: note, updatedAt: Date.now() });
      if (source && source.status === "processing") await ctx.db.patch(source._id, { status: "failed", statusNote: note, updatedAt: Date.now() });
      return null;
    }
    const pages = Math.min(args.reading.pages, MAX_PDF_PAGES);
    await finishExecution(ctx, extraction.executionId, { completedUnits: pageBlocks(pages) });
    const warnings = [
      "Read by AI. Check names, numbers and dates against the original before approving.",
      ...(args.reading.handwriting ? ["Some of it is handwritten. Check those parts closely."] : []),
      ...args.reading.uncertain.slice(0, 20).map((u) => `${u.where.slice(0, 80)}: ${u.what.slice(0, 200)}`),
    ];
    await saveReady(ctx, source, { revision: extraction.revision, method: extraction.method, text, sections: [], warnings, byModel: true, uncertain: args.reading.uncertain.length > 0 || args.reading.handwriting, pages, extractionId: extraction._id });
    return null;
  },
});

// ── Drafting entries from what was read ────────────────────────────────────────────────────────

/**
 * Turns what was read into drafts waiting in Needs review. With Selestial (1 credit) the text is organized into
 * separate entries; without, each headed section becomes a draft the person finishes. Either way nothing is
 * approved here.
 */
export const draft = managerMutation({
  fullPlan: true,
  args: { sourceId: v.string(), how: v.union(v.literal("selestial"), v.literal("plain")) },
  handler: async (ctx, args) => {
    const source = await ownedSource(ctx, args.sourceId);
    if (source.status !== "ready") throw userError("This source hasn't been read yet.");
    const extraction = await latestExtraction(ctx, source);
    if (!extraction || extraction.status !== "ready" || !extraction.text) throw userError("This source hasn't been read yet.");
    if (extraction.drafting) throw userError("Selestial is already drafting from this source.");
    if (extraction.drafted) throw userError("Drafts were already made from this reading. Open them in Needs review.");
    await ensureWorkspace(ctx, ctx.companyId);
    if (args.how === "plain") {
      await settleGoAhead(ctx, source, { resolution: "Split into drafts without Selestial.", by: ctx.member._id, needs: ["drafting"] });
      const made = await applyPlain(ctx, source, extraction, { memberId: ctx.member._id });
      // From a trusted Google source, the drafts go live now, as its later changes will.
      await approveTrusted(ctx, source);
      return { ok: true as const, made, charged: 0 };
    }
    const opened = await openExecution(ctx, {
      company: ctx.company,
      key: `knowledge.draft:${extraction._id}:${extraction.updatedAt}`,
      agent: "knowledge",
      task: "knowledge_document_draft",
      units: 1,
      autonomous: false,
      memberId: ctx.member._id,
      source: { table: "knowledgeSources", id: source._id },
      origin: "member",
      link: { label: source.label, path: SOURCE_PAGE(source._id) },
    });
    if (!opened.ok) return { ok: false as const, message: opened.message };
    await settleGoAhead(ctx, source, { resolution: "Go-ahead given.", by: ctx.member._id, needs: ["drafting"] });
    await ctx.db.patch(extraction._id, { drafting: true, draftExecutionId: opened.executionId, draftError: undefined, requestedBy: ctx.member._id, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.knowledgeSources.organizeRun, { extractionId: extraction._id });
    return { ok: true as const, made: 0, charged: opened.credits };
  },
});

/**
 * The entries already made from a source, by title, so a source that changed updates its own entries (a new
 * version waiting for review) instead of adding a second copy. Archived and kept-as-own entries are left alone.
 */
async function fromSourceByTitle(ctx: MutationCtx, source: Doc<"knowledgeSources">): Promise<Map<string, Doc<"knowledgeEntries">>> {
  const rows = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(500);
  return new Map(rows.filter((e) => e.status !== "archived" && e.detachedAt === undefined).map((e) => [e.title.trim().toLowerCase(), e]));
}

/**
 * Puts one drafted section into the Library: a new version of the entry with the same title from this source,
 * or a new entry. An approved entry keeps serving its approved words until the new version is approved.
 */
async function placeDraft(
  ctx: MutationCtx,
  source: Doc<"knowledgeSources">,
  existing: Map<string, Doc<"knowledgeEntries">>,
  draft: { title: string; summary?: string; body: string; kind?: Doc<"knowledgeEntries">["kind"]; collectionId: Id<"knowledgeCollections">; author: Doc<"knowledgeVersions">["author"]; provenance: NonNullable<Doc<"knowledgeVersions">["provenance"]>; notes?: Doc<"knowledgeVersions">["notes"]; createdBy?: Id<"members">; submit: boolean },
): Promise<"new" | "revised" | "same"> {
  const match = existing.get(draft.title.trim().toLowerCase());
  if (match) {
    const current = await versionOf(ctx, match, match.latestVersion);
    if (current && current.body.trim() === draft.body.trim() && (draft.summary === undefined || current.summary === draft.summary)) return "same";
    await saveDraft(ctx, match, { title: draft.title, summary: draft.summary, body: draft.body, author: match.liveVersion ? { kind: "source", sourceId: source._id } : draft.author, provenance: draft.provenance, notes: draft.notes });
    const fresh = (await ctx.db.get(match._id))!;
    if (fresh.liveVersion || draft.submit) await submitDraft(ctx, fresh, { memberId: draft.createdBy, fromSource: true });
    return "revised";
  }
  const entryId = await createEntry(ctx, {
    companyId: source.companyId,
    collectionId: draft.collectionId,
    title: draft.title.slice(0, LIMITS.title),
    summary: draft.summary,
    body: draft.body.slice(0, LIMITS.body),
    kind: draft.kind,
    origin: source.kind === "drive" ? "drive" : source.kind === "web" ? "web" : source.kind === "call" ? "call" : "upload",
    sourceId: source._id,
    author: draft.author,
    provenance: draft.provenance,
    notes: draft.notes,
    createdBy: draft.createdBy,
    submit: draft.submit,
  });
  existing.set(draft.title.trim().toLowerCase(), (await ctx.db.get(entryId))!);
  return "new";
}

/**
 * What a reading splits into, without Selestial: one section per top heading (per sheet, for a spreadsheet). A sheet
 * becomes a reference entry, and one too long for an entry is split between rows into numbered parts.
 */
export function plainSections(text: string, label: string): { title: string; body: string; kind?: Doc<"knowledgeEntries">["kind"] }[] {
  return splitSections(text, label.replace(/\.[a-z0-9]{1,6}$/i, "")).flatMap((section) => (isTable(section.body) ? splitTable(section).map((part) => ({ ...part, kind: "reference" as const })) : [section]));
}

/** Splits what was read at its headings into drafts, free. Sections that match an entry from this source update it. */
export async function applyPlain(ctx: MutationCtx, source: Doc<"knowledgeSources">, extraction: Doc<"knowledgeExtractions">, by: { memberId?: Id<"members"> }): Promise<number> {
  await ensureWorkspace(ctx, source.companyId);
  const collection = source.collectionId ? await ctx.db.get(source.collectionId) : null;
  const target = collection && collection.archivedAt === undefined ? collection : await firstCollection(ctx, source.companyId);
  const sections = plainSections(extraction.text ?? "", source.label);
  const existing = await fromSourceByTitle(ctx, source);
  let made = 0;
  for (const section of sections) {
    const outcome = await placeDraft(ctx, source, existing, {
      title: section.title,
      body: section.body,
      kind: section.kind,
      collectionId: target._id,
      author: by.memberId ? { kind: "member", memberId: by.memberId } : { kind: "source", sourceId: source._id },
      provenance: { sourceId: source._id, extractionId: extraction._id, revision: extraction.revision },
      notes: extraction.warnings.length ? { missing: extraction.warnings.slice(0, 6), conflicts: [] } : undefined,
      createdBy: by.memberId,
      submit: false,
    });
    if (outcome !== "same") made += 1;
  }
  await ctx.db.patch(extraction._id, { drafted: "plain", updatedAt: Date.now() });
  return made;
}

async function firstCollection(ctx: MutationCtx, companyId: Id<"companies">): Promise<Doc<"knowledgeCollections">> {
  const rows = await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", companyId)).take(LIMITS.collections);
  const live = rows.filter((c) => c.archivedAt === undefined).sort((a, b) => a.order - b.order);
  const policies = live.find((c) => c.starter === "policies");
  return policies ?? live[0];
}

export const toOrganize = internalQuery({
  args: { extractionId: v.id("knowledgeExtractions") },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || !extraction.drafting || !extraction.draftExecutionId || !extraction.text) return null;
    const source = await ctx.db.get(extraction.sourceId);
    if (!source || source.status !== "ready") return null;
    const collections = (await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", extraction.companyId)).take(LIMITS.collections)).filter((c) => c.archivedAt === undefined);
    const titles = (await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", extraction.companyId).eq("status", "approved")).take(300)).map((e) => e.title);
    return {
      executionId: extraction.draftExecutionId,
      text: extraction.text,
      sourceLabel: source.label,
      preferred: source.collectionId ?? null,
      collections: collections.map((c) => ({ key: c.starter ?? c._id, name: c.name, description: c.description ?? "" })),
      existingTitles: titles,
    };
  },
});

export const organizeRun = internalAction({
  args: { extractionId: v.id("knowledgeExtractions") },
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runQuery(internal.knowledgeSources.toOrganize, args);
    if (!job) return null;
    const reserved = await reserveExecution(ctx, job.executionId);
    if (!reserved.ok) {
      await ctx.runMutation(internal.knowledgeSources.organizeEnded, { extractionId: args.extractionId, note: reserved.message });
      return null;
    }
    const parts: string[] = [];
    for (let i = 0; i < job.text.length && parts.length < ORGANIZE_MAX_PARTS; i += ORGANIZE_PART_CHARS) parts.push(job.text.slice(i, i + ORGANIZE_PART_CHARS));
    const entries: DraftEntry[] = [];
    const leftOut: { what: string; why: string }[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    let model: { provider: string; model: string } | null = null;
    for (const [index, part] of parts.entries()) {
      const outcome = await organize(paidAi(ctx, { payer: { executionId: job.executionId }, agent: "knowledge", what: "knowledge.document_draft" }), { text: part, sourceLabel: parts.length > 1 ? `${job.sourceLabel} (part ${index + 1} of ${parts.length})` : job.sourceLabel, collections: job.collections, existingTitles: [...job.existingTitles, ...entries.map((e) => e.title)] });
      if (!outcome.ok) {
        await ctx.runMutation(internal.knowledgeSources.organizeEnded, { extractionId: args.extractionId, note: outcome.note, model: outcome.model ? { provider: outcome.model.provider, model: outcome.model.model } : undefined, usage });
        return null;
      }
      entries.push(...outcome.organized.entries);
      leftOut.push(...outcome.organized.leftOut);
      usage.inputTokens += outcome.usage.inputTokens;
      usage.outputTokens += outcome.usage.outputTokens;
      model = { provider: outcome.model.provider, model: outcome.model.model };
    }
    const cut = job.text.length > ORGANIZE_PART_CHARS * ORGANIZE_MAX_PARTS;
    await ctx.runMutation(internal.knowledgeSources.organizeDone, { extractionId: args.extractionId, entries: entries.slice(0, 60), leftOut: leftOut.slice(0, 40), cut, model: model ?? undefined, usage });
    return null;
  },
});

export const organizeEnded = internalMutation({
  args: { extractionId: v.id("knowledgeExtractions"), note: v.string(), model: v.optional(v.object({ provider: v.string(), model: v.string() })), usage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number() })) },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || !extraction.drafting) return null;
    if (extraction.draftExecutionId) await finishExecution(ctx, extraction.draftExecutionId, { ended: "failed" });
    await ctx.db.patch(extraction._id, { drafting: false, draftExecutionId: undefined, draftError: args.note.slice(0, 400), updatedAt: Date.now() });
    return null;
  },
});

const draftValidator = v.object({
  title: v.string(),
  kind: v.union(v.literal("policy"), v.literal("procedure"), v.literal("answer"), v.literal("guidance"), v.literal("exception"), v.literal("reference")),
  collection: v.string(),
  summary: v.string(),
  body: v.string(),
  quote: v.string(),
  missing: v.array(v.string()),
  sensitive: v.union(v.literal("none"), v.literal("guarantee"), v.literal("pay"), v.literal("legal"), v.literal("safety"), v.literal("pricing")),
  overlapsWith: v.union(v.string(), v.null()),
});

const SENSITIVE_WORDS: Record<DraftEntry["sensitive"], string | null> = {
  none: null,
  guarantee: "This states a guarantee. Approve only what you actually offer.",
  pay: "This mentions pay or benefits. Recruiter states pay only from the role's approved details.",
  legal: "This states legal terms. Check it with whoever handles your contracts.",
  safety: "This states safety rules. Check it matches your training and insurance.",
  pricing: "This mentions prices. Agents quote prices only from Services.",
};

export const organizeDone = internalMutation({
  args: { extractionId: v.id("knowledgeExtractions"), entries: v.array(draftValidator), leftOut: v.array(v.object({ what: v.string(), why: v.string() })), cut: v.boolean(), model: v.optional(v.object({ provider: v.string(), model: v.string() })), usage: v.object({ inputTokens: v.number(), outputTokens: v.number() }) },
  handler: async (ctx, args) => {
    const extraction = await ctx.db.get(args.extractionId);
    if (!extraction || !extraction.drafting || !extraction.draftExecutionId) return null;
    const source = await ctx.db.get(extraction.sourceId);
    if (args.model) {
      const entry = REGISTRY.chat.primary;
      await recordUsage(ctx, { companyId: extraction.companyId, memberId: extraction.requestedBy, feature: "knowledge_read", capability: "chat", model: { provider: entry.provider, model: args.model.model, rates: entry.rates }, units: args.usage, outcome: "ok" });
    }
    // Removed while drafting, or nothing to draft: nothing is kept and nothing is charged.
    if (!source || source.status !== "ready" || !args.entries.length) {
      await finishExecution(ctx, extraction.draftExecutionId, { ended: "failed" });
      await ctx.db.patch(extraction._id, { drafting: false, draftExecutionId: undefined, draftError: !args.entries.length ? "Selestial found nothing in it to turn into knowledge. Nothing was charged." : "Drafting stopped.", updatedAt: Date.now() });
      return null;
    }
    const collections = (await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", extraction.companyId)).take(LIMITS.collections)).filter((c) => c.archivedAt === undefined);
    const preferred = source.collectionId ? collections.find((c) => c._id === source.collectionId) : undefined;
    const approved = await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", extraction.companyId).eq("status", "approved")).take(300);
    const existing = await fromSourceByTitle(ctx, source);
    for (const draft of args.entries) {
      const collection = preferred ?? collections.find((c) => c.starter === draft.collection || c._id === draft.collection) ?? collections.find((c) => c.starter === "policies") ?? collections[0];
      const caution = SENSITIVE_WORDS[draft.sensitive];
      // An entry from this same source is not an overlap: it is the entry this draft updates.
      const overlap = draft.overlapsWith && !existing.has(draft.overlapsWith.trim().toLowerCase()) ? approved.find((e) => e.title === draft.overlapsWith) : undefined;
      await placeDraft(ctx, source, existing, {
        collectionId: collection._id,
        title: draft.title,
        summary: draft.summary,
        body: draft.body,
        // An exception needs a client or property, which only a person can choose: it starts as guidance.
        kind: draft.kind === "exception" ? "guidance" : draft.kind,
        author: { kind: "selestial" },
        provenance: { sourceId: source._id, extractionId: extraction._id, revision: extraction.revision, quote: draft.quote || undefined },
        notes: {
          missing: [...(caution ? [caution] : []), ...(draft.kind === "exception" ? ["This seems to apply to one client or property. Choose them under Applies to before approving."] : []), ...draft.missing].slice(0, 12),
          conflicts: overlap ? [`May repeat or contradict "${overlap.title}".`] : [],
        },
        createdBy: extraction.requestedBy,
        submit: true,
      });
    }
    await finishExecution(ctx, extraction.draftExecutionId, { completedUnits: 1 });
    const warnings = [...extraction.warnings];
    if (args.cut) warnings.push("The text was long, so only its first part was drafted. Split the file to draft the rest.");
    for (const item of args.leftOut.slice(0, 10)) warnings.push(`Left out: ${item.what.slice(0, 120)} (${item.why.slice(0, 120)})`);
    await ctx.db.patch(extraction._id, { drafting: false, drafted: "selestial", warnings: warnings.slice(0, 40), updatedAt: Date.now() });
    await approveTrusted(ctx, source);
    await recordEvent(ctx, { companyId: extraction.companyId, type: "knowledge.source_synced", actor: { kind: "system" }, subject: { table: "knowledgeSources", id: source._id }, data: { drafts: args.entries.length } });
    return null;
  },
});

// ── Retrying and removing ──────────────────────────────────────────────────────────────────────

/** Reads a file again after a temporary failure. A file that wasn't kept has to be added again. */
export const retry = managerMutation({
  fullPlan: true,
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    const source = await ownedSource(ctx, args.sourceId);
    if (source.status !== "failed" && source.status !== "temporary_error") throw userError("This source doesn't need another try.");
    if (source.kind !== "upload" || !source.storageId) throw userError("The file wasn't kept, so add it again.");
    await ctx.db.patch(source._id, { status: "queued", statusNote: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.knowledgeSources.extract, { sourceId: source._id });
    return null;
  },
});

/**
 * Removes a source. Its extracted text and file are deleted now; drafts from it are archived; approved entries
 * from it are paused and wait in Needs review for a person to keep or archive them.
 */
export const remove = managerMutation({
  fullPlan: true,
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    const source = await ownedSource(ctx, args.sourceId);
    if (source.status === "removed") return null;
    await stopSource(ctx, source, "removed", "source_removed");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.source_removed", actor: byMember(ctx), subject: { table: "knowledgeSources", id: source._id } });
    return null;
  },
});

/**
 * Stops a source: deletes its extracted text and stored file, and holds or archives everything made from it.
 * Used when a person removes it and, for Drive, when the file is deleted, access is lost or Drive is disconnected.
 */
export async function stopSource(ctx: MutationCtx, source: Doc<"knowledgeSources">, status: Extract<SourceStatus, "removed" | "deleted" | "access_lost" | "disconnected">, reason: HoldReason): Promise<void> {
  const now = Date.now();
  const extractions = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(100);
  for (const row of extractions) {
    if (row.executionId && row.status === "extracting") await finishExecution(ctx, row.executionId, { ended: "canceled" });
    if (row.draftExecutionId && row.drafting) await finishExecution(ctx, row.draftExecutionId, { ended: "canceled" });
    await ctx.db.patch(row._id, { text: undefined, sections: undefined, heldTranscript: undefined, status: "purged", drafting: false, updatedAt: now });
  }
  if (source.storageId) await ctx.storage.delete(source.storageId);
  await ctx.db.patch(source._id, { status, statusNote: undefined, storageId: undefined, updatedAt: now });
  const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(500);
  for (const entry of entries) if (entry.detachedAt === undefined) await holdEntry(ctx, entry, reason);
  // Playbook proposals from this source no longer stand on anything.
  const reviews = await ctx.db.query("knowledgeReviews").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(100);
  await settleGoAhead(ctx, source, { resolution: "Its source went away.", dismissed: true });
  for (const row of reviews) if (row.status === "open" && row.kind === "policy_proposal") await ctx.db.patch(row._id, { status: "dismissed", resolution: "Its source was removed.", resolvedAt: now, updatedAt: now });
}

/**
 * A source that went away and came back (Drive reconnected, the file shared again or picked again) and was read
 * again: entries paused because of it are used again, and their "source is gone" items close. Entries a person
 * already archived stay archived.
 */
export async function releaseHolds(ctx: MutationCtx, source: Doc<"knowledgeSources">): Promise<number> {
  const entries = await ctx.db.query("knowledgeEntries").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(500);
  let released = 0;
  for (const entry of entries) {
    if (!entry.hold || entry.status !== "approved" || entry.detachedAt !== undefined) continue;
    await ctx.db.patch(entry._id, { hold: undefined, updatedAt: Date.now() });
    await rebuildPassages(ctx, (await ctx.db.get(entry._id))!);
    await closeReviews(ctx, entry._id, ["source_lost"], { resolution: "Its source is available again." });
    released += 1;
  }
  return released;
}
