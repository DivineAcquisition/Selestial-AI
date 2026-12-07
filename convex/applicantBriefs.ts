/**
 * Applicant Brief (docs/recruiter/12-applicant-brief.md): files an Owner or Manager adds about applicants,
 * read in the background into a source-backed brief kept on the existing application.
 *
 * Every public function here is for Owners and Managers (they open applicant files today); Office staff are
 * refused. A sensitive file is the Owner's only. Nothing here sends a message: sending stays with the
 * existing application workflow (applications.askApplicant, .move, .decide, .resolveContact).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { memberMayUse } from "./lib/areas";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { activeConnection, requireFeature } from "./lib/google/connection";
import { enabledFeatures } from "./lib/google/features";
import { enqueue } from "./lib/google/jobs";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileStatus, QUARANTINED, servable, STATUS_WORDS as INTAKE_WORDS } from "./lib/files/intake";
import { isManager, isOwner, roleOf } from "./lib/roles";
import { liveTaskByKey, openTask } from "./lib/taskState";
import { setPermission } from "./lib/compliance/permissions";
import { text } from "./lib/text";
import { freshUpload } from "./lib/uploads";
import { isActive } from "./lib/recruiter/applications";
import { compareVersions, identityOf, joinUnits, mismatchWith, nameKey, type Identity } from "./lib/recruiter/brief";
import { changeBriefFor, MAX_FILES_PER_IMPORT, queueReads, readBefore } from "./lib/recruiter/briefActions";
import { forgetFile, linkDocument, linksOf, readingOf, rebuildBrief, RESTRICTED_NAME, writeChanges } from "./lib/recruiter/briefRecords";
import { DOCUMENT_TYPES, FORMATS, groupValidator, OTHER_ROLES, readFactValidator, SECTIONS, SENSITIVE_KINDS } from "./lib/recruiter/briefSchema";
import { briefView, documentRow, readingPrice } from "./lib/recruiter/briefView";
import { driveFileKind, MAX_FILE_BYTES, safeFileName } from "./lib/recruiter/documentFiles";
import { signedApplicantFileUrl } from "./lib/recruiter/fileLinks";
import { resolveContactTo } from "./lib/recruiter/contactResolve";
import { routeApplication } from "./lib/recruiter/invitations";
import { normalizeEmail, normalizePhone } from "./lib/recruiter/mail";
import { literals } from "./lib/statuses";

/** Recruiting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { managerMutation, managerQuery, ownerMutation } = areaBuilders("recruiting");

type Ctx = MutationCtx & MemberAccess;
type Group = typeof groupValidator.type;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A read still running after this stopped (the action died): it is marked to try again. */
const STUCK_MS = 15 * MINUTE;
const PENDING: readonly Doc<"applicantDocuments">["status"][] = ["uploaded", "queued", "reading"];

const clientKey = (value: string) => text(value, "The upload key", 80);

/**
 * Why file intake keeps this file from being read or opened, or null. An applicant's upload is checked by intake
 * (docs/operations/09-file-intake.md): one it quarantined, because the virus check flagged it or it isn't the type it
 * says, is never served, so it is never read into a brief or opened from one either.
 */
async function intakeRefusal(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<string | null> {
  const status = await fileStatus(ctx, storageId);
  return status && QUARANTINED.includes(status) ? INTAKE_WORDS[status] : null;
}

const notReadWords = (refusal: string) => `${refusal}. It wasn't read, and it can't be opened.`;

// ── Imports and uploads ────────────────────────────────────────────────────────────────────────────

/**
 * Starts a batch of files: from the Applicants directory (new or existing applicants, reviewed before
 * anything is created), from one applicant's profile (added to them), or from Chat. Repeating the same
 * clientKey returns the same batch.
 */
export const startImport = managerMutation({
  // Chat's batches start only from Chat's own tool (chatImport), whose files belong to the conversation.
  args: { origin: v.union(v.literal("directory"), v.literal("profile")), applicationId: v.optional(v.id("applications")), needId: v.optional(v.id("hiringNeeds")), clientKey: v.string() },
  handler: async (ctx, args) => {
    const key = clientKey(args.clientKey);
    const existing = await ctx.db.query("applicantImports").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", key)).first();
    if (existing) return existing._id;
    if (args.origin === "profile" && !args.applicationId) throw userError("Choose the applicant to add files to.");
    const application = args.applicationId ? await owned(ctx, args.applicationId) : null;
    if (application?.redactedAt) throw userError("This applicant's details were removed. Files can't be added.");
    if (args.needId) await owned(ctx, args.needId);
    const now = Date.now();
    return ctx.db.insert("applicantImports", { companyId: ctx.companyId, createdBy: ctx.member._id, origin: args.origin, applicationId: application?._id, needId: args.needId ?? application?.needId, status: "open", groups: [], clientKey: key, createdAt: now, updatedAt: now });
  },
});

/** A one-time address the browser uploads one file to. The file is private storage; nothing is public. */
export const uploadUrl = managerMutation({
  args: {},
  handler: async (ctx) => ctx.storage.generateUploadUrl(),
});

/**
 * Records one uploaded file in a batch. Uploading is not reading: the file is "Ready to read" until the person
 * chooses Prepare applicant brief. The same clientKey records it once; the identical file twice in one batch is
 * kept once; an identical file read before is read from that reading, with nothing sent or charged.
 */
export const registerUpload = managerMutation({
  args: { importId: v.id("applicantImports"), storageId: v.id("_storage"), fileName: v.string(), clientKey: v.string(), replaces: v.optional(v.id("applicantDocuments")) },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    const key = clientKey(args.clientKey);
    const again = await ctx.db.query("applicantDocuments").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", key)).first();
    if (again) return { documentId: again._id, duplicate: false };
    if (batch.status === "applied" || batch.status === "discarded") throw userError("This batch is finished. Start a new one to add more files.");
    const file = await freshUpload(ctx, args.storageId);
    if (!file) throw userError("That upload can't be used. Add the file again.");
    if (args.replaces) {
      const older = await owned(ctx, args.replaces);
      if (!batch.applicationId || !(await linksOf(ctx, { _id: batch.applicationId, companyId: ctx.companyId })).some((link) => link.documentId === older._id)) {
        await ctx.storage.delete(file._id);
        throw userError("Replace a file on this applicant's profile.");
      }
    }
    const out = await recordFile(ctx, { batch, file, fileName: args.fileName, clientKey: key, origin: batch.origin === "chat" ? { kind: "chat", conversationId: batch.conversationId } : { kind: "upload" }, by: ctx.member._id, replaces: args.replaces });
    if ("refused" in out) throw userError(out.refused);
    return out;
  },
});

type StoredFile = NonNullable<Awaited<ReturnType<typeof freshUpload>>>;

/**
 * Adds one stored file to a batch, the same way whichever way it arrived (uploaded, picked in Google Drive).
 * The identical file twice in one batch is kept once; an identical file read before is read from that reading,
 * with nothing sent or charged. A refused file's bytes are deleted.
 */
async function recordFile(ctx: MutationCtx, input: { batch: Doc<"applicantImports">; file: StoredFile; fileName: string; clientKey: string; origin: Doc<"applicantDocuments">["origin"]; by: Id<"members">; replaces?: Id<"applicantDocuments"> }): Promise<{ documentId: Id<"applicantDocuments">; duplicate: boolean } | { refused: string }> {
  const { batch, file } = input;
  if (file.size > MAX_FILE_BYTES) {
    await ctx.storage.delete(file._id);
    return { refused: "This file is larger than 10 MB. Save a smaller copy and add it again." };
  }
  const inBatch = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 1);
  const live = inBatch.filter((doc) => doc.status !== "cancelled" && doc.status !== "removed");
  const same = live.find((doc) => doc.sha256 === file.sha256);
  if (same) {
    await ctx.storage.delete(file._id);
    return { documentId: same._id, duplicate: true };
  }
  if (live.length >= MAX_FILES_PER_IMPORT) {
    await ctx.storage.delete(file._id);
    return { refused: `Add at most ${MAX_FILES_PER_IMPORT} files at a time.` };
  }
  const sameAs = await readBefore(ctx, file.sha256, batch.companyId);
  const now = Date.now();
  const documentId = await ctx.db.insert("applicantDocuments", {
    companyId: batch.companyId,
    importId: batch._id,
    applicationId: batch.applicationId,
    origin: input.origin,
    storageId: file._id,
    fileName: safeFileName(input.fileName),
    size: file.size,
    sha256: file.sha256,
    clientKey: input.clientKey,
    status: "uploaded",
    version: 1,
    replaces: input.replaces,
    current: true,
    sameAs: sameAs ?? undefined,
    attempts: 0,
    uploadedBy: input.by,
    createdAt: now,
  });
  await ctx.db.patch(batch._id, { status: batch.status === "review" ? "open" : batch.status, updatedAt: now });
  return { documentId, duplicate: false };
}

// ── Google Drive ──────────────────────────────────────────────────────────────────────────────────

/**
 * Files the Owner picked in Google's own chooser (the company's Drive connection, drive.file: Selestial sees
 * only what was picked). Each is fetched by a Google job and then added to the batch like an upload; nothing
 * is read or charged until Prepare. A file Selestial can't read is refused here, by name, before any fetch.
 */
export const addFromDrive = ownerMutation({
  args: { importId: v.id("applicantImports"), files: v.array(v.object({ id: v.string(), name: v.string(), mimeType: v.string() })) },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    if (batch.status === "applied" || batch.status === "discarded") throw userError("This batch is finished. Start a new one to add more files.");
    const connection = await requireFeature(ctx, ctx.companyId, "drive");
    const inBatch = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 1);
    const pending = [...(batch.driveFiles ?? [])];
    let room = MAX_FILES_PER_IMPORT - inBatch.filter((doc) => doc.status !== "cancelled" && doc.status !== "removed").length - pending.length;
    const refused: { name: string; why: string }[] = [];
    let queued = 0;
    for (const file of args.files.slice(0, MAX_FILES_PER_IMPORT)) {
      const name = safeFileName(file.name);
      if (!/^[\w-]{10,200}$/.test(file.id)) {
        refused.push({ name, why: "Not a Google Drive file." });
        continue;
      }
      const kind = driveFileKind(file.mimeType, file.name);
      if (!kind.ok) {
        refused.push({ name, why: kind.why });
        continue;
      }
      if (pending.some((p) => p.fileId === file.id) || inBatch.some((doc) => doc.origin.kind === "drive" && doc.origin.fileId === file.id && doc.status !== "cancelled" && doc.status !== "removed")) continue;
      if (room <= 0) {
        refused.push({ name, why: `Add at most ${MAX_FILES_PER_IMPORT} files at a time.` });
        continue;
      }
      const job = await enqueue(ctx, { companyId: ctx.companyId, connectionId: connection._id, kind: "applicant_file", key: driveKey(batch._id, file.id), payload: { importId: batch._id, fileId: file.id, email: connection.email }, requestedBy: ctx.member._id, again: true });
      pending.push({ fileId: file.id, name: kind.fileName, jobId: job.jobId, by: ctx.member._id });
      room -= 1;
      queued += 1;
    }
    await ctx.db.patch(batch._id, { driveFiles: pending, status: batch.status === "review" && queued ? "open" : batch.status, updatedAt: Date.now() });
    return { queued, refused };
  },
});

/**
 * Whether this person can pick applicant files from Google Drive now, and the Google account to sign in to in
 * Google's chooser. Owners only: with drive.file Selestial can open only files picked while signed in to the
 * company's connected Google account, which is the Owner's to use.
 */
export const driveChooser = managerQuery({
  args: {},
  handler: async (ctx): Promise<{ email: string } | null> => {
    if (!isOwner(ctx.role)) return null;
    const connection = await activeConnection(ctx, ctx.companyId, "drive");
    if (!connection || connection.status !== "connected" || !enabledFeatures(connection.grantedScopes).includes("drive")) return null;
    return { email: connection.email };
  },
});

const driveKey = (importId: Id<"applicantImports">, fileId: string) => `applicant_file:${importId}:${fileId}`;

/** Fetches a Drive file again after it could not be fetched. */
export const retryDriveFile = ownerMutation({
  args: { importId: v.id("applicantImports"), fileId: v.string() },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    const entry = batch.driveFiles?.find((p) => p.fileId === args.fileId);
    if (!entry || batch.status === "applied" || batch.status === "discarded") throw userError("That file is no longer waiting in this batch.");
    const connection = await requireFeature(ctx, ctx.companyId, "drive");
    const job = await enqueue(ctx, { companyId: ctx.companyId, connectionId: connection._id, kind: "applicant_file", key: driveKey(batch._id, args.fileId), payload: { importId: batch._id, fileId: args.fileId, email: connection.email }, requestedBy: ctx.member._id, again: true });
    await ctx.db.patch(batch._id, { driveFiles: (batch.driveFiles ?? []).map((p) => (p.fileId === args.fileId ? { ...p, jobId: job.jobId } : p)), updatedAt: Date.now() });
    return null;
  },
});

/** Takes a Drive file off the batch before it was fetched. A fetch already running finds it gone and stops. */
export const dropDriveFile = managerMutation({
  args: { importId: v.id("applicantImports"), fileId: v.string() },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    const entry = batch.driveFiles?.find((p) => p.fileId === args.fileId);
    if (!entry) return null;
    const job = await ctx.db.get(entry.jobId);
    if (job && (job.status === "queued" || job.status === "uncertain")) await ctx.db.patch(job._id, { status: "cancelled", lastError: "Taken off the batch.", updatedAt: Date.now() });
    await ctx.db.patch(batch._id, { driveFiles: (batch.driveFiles ?? []).filter((p) => p.fileId !== args.fileId), updatedAt: Date.now() });
    return null;
  },
});

/** Whether a Drive file is still wanted: its batch is open and the file is still waiting in it. */
export const driveFileWanted = internalQuery({
  args: { importId: v.id("applicantImports"), fileId: v.string() },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.importId);
    return !!batch && batch.status !== "applied" && batch.status !== "discarded" && !!batch.driveFiles?.some((p) => p.fileId === args.fileId);
  },
});

/** The Google job fetched a picked file: it joins the batch as a document, as an upload does. */
export const registerDriveFile = internalMutation({
  args: { importId: v.id("applicantImports"), fileId: v.string(), storageId: v.id("_storage"), fileName: v.string(), modifiedTime: v.optional(v.string()), webViewLink: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.importId);
    const entry = batch?.driveFiles?.find((p) => p.fileId === args.fileId);
    const file = await ctx.db.system.get(args.storageId);
    if (!batch || !entry || !file || batch.status === "applied" || batch.status === "discarded") {
      if (file) await ctx.storage.delete(args.storageId);
      return { added: false };
    }
    const key = `drive:${batch._id}:${args.fileId}`;
    const again = await ctx.db.query("applicantDocuments").withIndex("by_company_clientKey", (q) => q.eq("companyId", batch.companyId).eq("clientKey", key)).first();
    let out: Awaited<ReturnType<typeof recordFile>>;
    if (again) {
      await ctx.storage.delete(args.storageId);
      out = { documentId: again._id, duplicate: false };
    } else out = await recordFile(ctx, { batch, file, fileName: args.fileName, clientKey: key, origin: { kind: "drive", fileId: args.fileId, modifiedTime: args.modifiedTime, webViewLink: args.webViewLink }, by: entry.by });
    // A refusal after the fetch (too many files) stays on the batch as the job's failure, with its reason.
    if ("refused" in out) return out;
    const fresh = (await ctx.db.get(batch._id))!;
    await ctx.db.patch(batch._id, { driveFiles: (fresh.driveFiles ?? []).filter((p) => p.fileId !== args.fileId), updatedAt: Date.now() });
    return { added: !out.duplicate, duplicate: out.duplicate };
  },
});

/** Reads a file the applicant sent through their application into this applicant's brief. */
export const addApplicantAttachment = managerMutation({
  args: { applicationId: v.id("applications"), attachmentId: v.id("applicantAttachments"), clientKey: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const attachment = await owned(ctx, args.attachmentId);
    if (attachment.applicationId !== application._id) throw userError("That file isn't on this application.");
    const key = clientKey(args.clientKey);
    const again = await ctx.db.query("applicantDocuments").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", key)).first();
    if (again) return again.importId;
    const already = await ctx.db.query("applicantDocuments").withIndex("by_storage", (q) => q.eq("storageId", attachment.storageId)).first();
    if (already && already.status !== "removed" && already.status !== "cancelled") throw userError("That file is already in the brief.");
    const file = await ctx.db.system.get(attachment.storageId);
    if (!file) throw userError("That file is no longer stored.");
    // A file intake quarantined is added as a file that wasn't read, saying why: it is never read or opened here.
    const refused = await intakeRefusal(ctx, attachment.storageId);
    const now = Date.now();
    const importId = await ctx.db.insert("applicantImports", { companyId: ctx.companyId, createdBy: ctx.member._id, origin: "profile", applicationId: application._id, needId: application.needId, status: "open", groups: [], clientKey: key, createdAt: now, updatedAt: now });
    await ctx.db.insert("applicantDocuments", {
      companyId: ctx.companyId,
      importId,
      applicationId: application._id,
      origin: { kind: "applicant", attachmentId: attachment._id },
      storageId: attachment.storageId,
      fileName: safeFileName(attachment.fileName),
      size: file.size,
      sha256: file.sha256,
      clientKey: `${key}:file`,
      status: refused ? "unreadable" : "uploaded",
      ...(refused ? { note: notReadWords(refused) } : {}),
      version: 1,
      current: true,
      sameAs: refused ? undefined : ((await readBefore(ctx, file.sha256, ctx.companyId)) ?? undefined),
      attempts: 0,
      uploadedBy: ctx.member._id,
      createdAt: now,
    });
    if (refused) await settleImport(ctx, importId);
    else await queueReads(ctx, importId);
    return importId;
  },
});

/** Prepare applicant brief: every file waiting in the batch is read in the background. Leaving the page doesn't stop it. */
export const prepare = managerMutation({
  args: { importId: v.id("applicantImports") },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    if (batch.status === "applied" || batch.status === "discarded") throw userError("This batch is finished.");
    const queued = await queueReads(ctx, batch._id);
    if (queued === 0) throw userError("Add a file first.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "applicant_brief.prepared", actor: byMember(ctx), subject: batch.applicationId ? { table: "applications", id: batch.applicationId } : { table: "companies", id: ctx.companyId }, data: { files: queued, origin: batch.origin } });
    return { queued };
  },
});

/** Tries one file again after a failed step. Nothing already read is read again, and nothing is charged twice. */
export const retry = managerMutation({
  args: { documentId: v.id("applicantDocuments") },
  handler: async (ctx, args) => {
    const doc = await owned(ctx, args.documentId);
    if (doc.status !== "needs_attention" || !doc.storageId) throw userError("This file can't be tried again. Remove it, or add it again.");
    if (await readingOf(ctx, doc._id)) throw userError("This file was read. Check the details it left out in the brief, or add a clearer copy.");
    const batch = await ctx.db.get(doc.importId);
    if (!batch || batch.status === "discarded") throw userError("This import was discarded. Add the file again.");
    const attempt = doc.attempts + 1;
    await ctx.db.patch(doc._id, { status: "queued", attempts: attempt, note: undefined, readingSince: Date.now() });
    // An applied batch opens again, so the file is placed when its reading arrives; a discarded one never does.
    await ctx.db.patch(batch._id, { status: "reading", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.applicantReading.read, { documentId: doc._id, attempt });
    return null;
  },
});

/**
 * Removes a file. Before it is read it is simply dropped. After, the stored file and its reading are deleted;
 * the brief marks what it was the source of, a person's own confirmations stay, and details that came only
 * from it leave the brief, each change in its history.
 */
export const removeDocument = managerMutation({
  args: { documentId: v.id("applicantDocuments") },
  handler: async (ctx, args) => {
    const doc = await owned(ctx, args.documentId);
    if (doc.status === "sensitive" && !isOwner(ctx.role)) throw userError("Only the Owner can remove this file.");
    if (doc.status === "removed" || doc.status === "cancelled") return null;
    const before = doc.status === "uploaded" || doc.status === "queued";
    await forgetFile(ctx, doc);
    await ctx.db.patch(doc._id, { status: before ? "cancelled" : "removed", removedAt: Date.now(), removedBy: ctx.member._id, note: undefined, current: false });
    // An older version becomes current again when its replacement is removed.
    if (doc.replaces && doc.current) {
      const older = await ctx.db.get(doc.replaces);
      if (older && older.status !== "removed") await ctx.db.patch(older._id, { current: true });
    }
    const links = await ctx.db.query("applicantDocumentLinks").withIndex("by_document", (q) => q.eq("documentId", doc._id)).take(50);
    const applications = new Set(links.map((link) => link.applicationId));
    for (const applicationId of applications) {
      const application = await ctx.db.get(applicationId);
      if (!application) continue;
      // Managers read the history, so a sensitive file is never named in it.
      const name = doc.status === "sensitive" ? RESTRICTED_NAME : doc.fileName;
      await writeChanges(ctx, application, [{ itemKey: "file", label: "File removed", before: name, kind: "source_removed", fileName: name }], "screen", ctx.member._id);
      await rebuildBrief(ctx, application, "screen", ctx.member._id);
    }
    await settleImport(ctx, doc.importId);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "applicant_file.removed", actor: byMember(ctx), subject: [...applications][0] ? { table: "applications", id: [...applications][0] } : { table: "companies", id: ctx.companyId }, data: { read: !before } });
    return null;
  },
});

/** Drops a directory batch nobody applied. Its files and readings are deleted; applicants it already created stay. */
export const discardImport = managerMutation({
  args: { importId: v.id("applicantImports") },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    if (batch.status === "applied" || batch.status === "discarded") return null;
    await discard(ctx, batch);
    return null;
  },
});

async function discard(ctx: MutationCtx, batch: Doc<"applicantImports">) {
  for (const doc of await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 5)) {
    const linked = await ctx.db.query("applicantDocumentLinks").withIndex("by_document", (q) => q.eq("documentId", doc._id)).first();
    if (linked) continue;
    await forgetFile(ctx, doc);
    await ctx.db.patch(doc._id, { status: "cancelled", current: false, removedAt: Date.now() });
  }
  await ctx.db.patch(batch._id, { status: "discarded", updatedAt: Date.now() });
}

// ── Reading (internal steps of applicantReading.read) ──────────────────────────────────────────────

export const startReading = internalMutation({
  args: { documentId: v.id("applicantDocuments"), attempt: v.number() },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (!doc || doc.status !== "queued" || doc.attempts !== args.attempt || !doc.storageId) return null;
    // Permissions are checked again now, not only when the file was added: the role and the Recruiting area.
    const member = await ctx.db.get(doc.uploadedBy);
    if (!member || member.status !== "active" || member.companyId !== doc.companyId || !isManager(roleOf(member.role)) || !memberMayUse(member, roleOf(member.role), "recruiting")) {
      await ctx.db.patch(doc._id, { status: "needs_attention", note: "The person who added this file no longer has access. An Owner or Manager can try again.", readingSince: undefined });
      await settleImport(ctx, doc.importId);
      return null;
    }
    // Intake's check of an upload can finish after the file was added: one it quarantined since is never read.
    const refused = await intakeRefusal(ctx, doc.storageId);
    if (refused) {
      await ctx.db.patch(doc._id, { status: "unreadable", note: notReadWords(refused), readingSince: undefined });
      await settleImport(ctx, doc.importId);
      return null;
    }
    const batch = await ctx.db.get(doc.importId);
    if (!batch || batch.status === "discarded") return null;
    const application = batch.applicationId ? await ctx.db.get(batch.applicationId) : null;
    const needId = batch.needId ?? application?.needId;
    const need = needId ? await ctx.db.get(needId) : null;
    await ctx.db.patch(doc._id, { status: "reading", readingSince: Date.now() });
    return { storageId: doc.storageId, fileName: doc.fileName, role: need ? `${need.title}. ${need.responsibilities}`.slice(0, 600) : null, sameAs: doc.sameAs ?? null, executionId: doc.executionId ?? null };
  },
});

export const noteFormat = internalMutation({
  args: { documentId: v.id("applicantDocuments"), attempt: v.number(), format: literals(FORMATS) },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (doc && doc.attempts === args.attempt && doc.status === "reading") await ctx.db.patch(doc._id, { format: args.format });
    return null;
  },
});

/** Holds one credit for this attempt. The key is per attempt, so a retry after a failure never charges the failure. */
export const openReading = internalMutation({
  args: { documentId: v.id("applicantDocuments"), attempt: v.number() },
  handler: async (ctx, args): Promise<{ executionId: Id<"aiExecutions"> | null; why: string }> => {
    const doc = await ctx.db.get(args.documentId);
    const company = doc ? await ctx.db.get(doc.companyId) : null;
    if (!doc || !company || doc.status !== "reading" || doc.attempts !== args.attempt) return { executionId: null, why: "This file is no longer waiting to be read." };
    const batch = await ctx.db.get(doc.importId);
    const opened = await openExecution(ctx, {
      company,
      key: `applicant-file:${doc._id}:${args.attempt}`,
      agent: "recruiter",
      task: "applicant_document_reading",
      units: 1,
      autonomous: false,
      memberId: doc.uploadedBy,
      origin: "member",
      source: batch?.applicationId ? { table: "applications", id: batch.applicationId } : undefined,
      link: { label: "Applicants", path: batch?.applicationId ? `/app/agents/recruiter/applicants?open=${batch.applicationId}` : "/app/agents/recruiter/applicants" },
    });
    if (!opened.ok) return { executionId: null, why: opened.message || "Reading can't be charged right now. The file is kept; try again later." };
    if (opened.repeated) return { executionId: null, why: "This attempt was already started. Try again." };
    await ctx.db.patch(doc._id, { executionId: opened.executionId });
    return { executionId: opened.executionId, why: "" };
  },
});

const checkedFact = v.object({ ...readFactValidator.fields, start: v.number(), end: v.number(), segment: v.number() });

/** The malware check passed for this attempt's bytes. */
export const noteScan = internalMutation({
  args: { documentId: v.id("applicantDocuments"), attempt: v.number(), engine: v.string() },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (!doc || doc.attempts !== args.attempt || doc.status !== "reading") return null;
    await ctx.db.patch(doc._id, { scan: { state: "clean", engine: args.engine, at: Date.now() } });
    return null;
  },
});

export const saveReading = internalMutation({
  args: {
    documentId: v.id("applicantDocuments"),
    attempt: v.number(),
    executionId: v.optional(v.id("aiExecutions")),
    result: v.union(
      v.object({ kind: v.literal("stopped"), status: v.union(v.literal("unreadable"), v.literal("unsupported"), v.literal("needs_attention")), note: v.string(), retryable: v.boolean(), malware: v.optional(v.array(v.string())) }),
      v.object({ kind: v.literal("copied"), from: v.id("applicantDocuments") }),
      v.object({
        kind: v.literal("read"),
        method: v.union(v.literal("text"), v.literal("transcription")),
        docType: literals(DOCUMENT_TYPES),
        sensitive: v.optional(literals(SENSITIVE_KINDS)),
        legibility: v.union(v.literal("clear"), v.literal("partial"), v.literal("poor"), v.literal("unreadable")),
        segments: v.array(v.object({ page: v.optional(v.number()), text: v.string() })),
        people: v.array(v.object({ facts: v.array(checkedFact) })),
        others: v.array(v.object({ role: literals(OTHER_ROLES), name: v.string() })),
        unclear: v.array(v.string()),
        dropped: v.number(),
        cut: v.boolean(),
        byModel: v.boolean(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    const current = doc && doc.attempts === args.attempt && doc.status === "reading";
    const result = args.result;
    const read = result.kind === "read";
    const sensitive = read && Boolean(result.sensitive);
    const empty = read && !sensitive && (result.legibility === "unreadable" || (result.people.length === 0 && result.segments.every((s) => !s.text.trim())));
    // Charged only for a file that was read, by this attempt, into something usable.
    if (args.executionId) await finishExecution(ctx, args.executionId, current && read && !sensitive && !empty && result.byModel ? { completedUnits: 1 } : { ended: "failed" });
    if (!doc || !current) return null;
    const now = Date.now();
    const done = { readingSince: undefined, executionId: args.executionId ?? doc.executionId };

    if (result.kind === "stopped" && result.malware) {
      // Malware: never read, never opened. Bytes only this document holds are deleted; a file that is also the
      // applicant's own attachment or a chat's stays there, and this record can't open it.
      const owns = doc.origin.kind === "upload" || doc.origin.kind === "drive";
      if (owns && doc.storageId) await ctx.storage.delete(doc.storageId);
      await ctx.db.patch(doc._id, { ...done, status: "unreadable", note: `${result.note}${owns ? " It was deleted." : ""}`.slice(0, 300), scan: { state: "infected", threats: result.malware, at: now }, storageId: owns ? undefined : doc.storageId });
      await recordEvent(ctx, { companyId: doc.companyId, type: "applicant_brief.malware_found", actor: { kind: "system" }, subject: doc.applicationId ? { table: "applications", id: doc.applicationId } : { table: "companies", id: doc.companyId }, data: { threats: result.malware.join(", "), deleted: owns } });
    } else if (result.kind === "stopped") {
      await ctx.db.patch(doc._id, { ...done, status: result.status, note: result.note.slice(0, 300) });
    } else if (result.kind === "copied") {
      const from = await ctx.db.get(result.from);
      const reading = from ? await readingOf(ctx, from._id) : null;
      if (from?.status === "sensitive") await ctx.db.patch(doc._id, { ...done, status: "sensitive", sensitive: from.sensitive, docType: from.docType, note: "Kept for the Owner and not read: it looks like a tax, identity, medical, background-check or bank document. Move it to onboarding paperwork, or delete it.", readAt: now });
      else if (!from || !reading) {
        await ctx.db.patch(doc._id, { ...done, status: "uploaded", sameAs: undefined, note: undefined });
        await queueAgain(ctx, doc);
        return null;
      } else {
        await ctx.db.insert("applicantDocumentReadings", { companyId: doc.companyId, documentId: doc._id, method: reading.method, segments: reading.segments, people: reading.people.map((person) => ({ facts: person.facts })), others: reading.others, unclear: reading.unclear, dropped: reading.dropped, readAt: now });
        await ctx.db.patch(doc._id, { ...done, status: from.status === "needs_attention" ? "needs_attention" : "read", docType: from.docType, legibility: from.legibility, format: from.format, note: `The same file as ${from.fileName}, read before. Nothing was charged.`, readAt: now });
      }
    } else if (sensitive) {
      await ctx.db.patch(doc._id, { ...done, status: "sensitive", sensitive: result.sensitive, docType: result.docType, note: "Kept for the Owner and not read: it looks like a tax, identity, medical, background-check or bank document. Move it to onboarding paperwork, or delete it.", readAt: now });
    } else if (empty) {
      await ctx.db.patch(doc._id, { ...done, status: "unreadable", docType: result.docType, legibility: result.legibility === "unreadable" ? "poor" : result.legibility, note: "No readable text was found. If it's a photo, take it again in good light, flat and in focus. Nothing was charged." });
    } else {
      await ctx.db.insert("applicantDocumentReadings", { companyId: doc.companyId, documentId: doc._id, method: result.method, segments: result.segments, people: result.people, others: result.others, unclear: result.unclear, dropped: result.dropped, readAt: now });
      const notes = [
        result.legibility === "poor" || result.legibility === "partial" ? "Parts of this file were hard to read. Check the details against the original." : "",
        result.dropped ? `${result.dropped} detail${result.dropped === 1 ? " was" : "s were"} left out because ${result.dropped === 1 ? "it" : "they"} couldn't be matched to the file's words.` : "",
        result.cut ? "This file is long; only its first part was read." : "",
        result.people.length === 0 ? "No details about an applicant were found in it." : "",
      ].filter(Boolean);
      await ctx.db.patch(doc._id, { ...done, status: notes.length ? "needs_attention" : "read", docType: result.docType, legibility: result.legibility === "unreadable" ? "poor" : result.legibility, note: notes.join(" ").slice(0, 300) || undefined, readAt: now });
    }
    await settleImport(ctx, doc.importId);
    return null;
  },
});

async function queueAgain(ctx: MutationCtx, doc: Doc<"applicantDocuments">) {
  const attempt = doc.attempts + 1;
  await ctx.db.patch(doc._id, { status: "queued", attempts: attempt, readingSince: Date.now() });
  await ctx.scheduler.runAfter(0, internal.applicantReading.read, { documentId: doc._id, attempt });
}

/** Once no file in a batch is still being read: files are organized into people (and, on a profile, added). */
async function settleImport(ctx: MutationCtx, importId: Id<"applicantImports">): Promise<void> {
  const batch = await ctx.db.get(importId);
  if (!batch || batch.status === "applied" || batch.status === "discarded") return;
  const docs = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 5);
  if (docs.some((doc) => doc.status === "queued" || doc.status === "reading")) return;
  if (!docs.some((doc) => doc.status !== "uploaded" && doc.status !== "cancelled")) return;
  const groups = await organize(ctx, batch, docs);
  await ctx.db.patch(batch._id, { groups, status: "review", updatedAt: Date.now() });
  if (batch.origin === "profile") await applyGroups(ctx, (await ctx.db.get(batch._id))!, batch.createdBy, { onlyAttach: true });
  // Everyone already placed: removing the last file nobody was in finishes the batch, with nothing to apply.
  else if (groups.length && groups.every((g) => g.appliedTo)) await applyGroups(ctx, (await ctx.db.get(batch._id))!, batch.createdBy, { onlyAttach: true });
}

// ── Organizing people ──────────────────────────────────────────────────────────────────────────────

type Unit = { documentId: Id<"applicantDocuments">; person: number; identity: Identity };

async function organize(ctx: MutationCtx, batch: Doc<"applicantImports">, docs: Doc<"applicantDocuments">[]): Promise<Group[]> {
  const units: Unit[] = [];
  for (const doc of docs) {
    if (doc.status !== "read" && doc.status !== "needs_attention") continue;
    const reading = await readingOf(ctx, doc._id);
    reading?.people.forEach((person, i) => units.push({ documentId: doc._id, person: i, identity: identityOf(person.facts) }));
  }
  // A person's earlier choices stay: a unit already placed keeps its group's decision.
  const previous = new Map<string, Group>();
  for (const group of batch.groups) for (const unit of group.units) previous.set(`${unit.documentId}:${unit.person}`, group);

  if (batch.origin === "profile" && batch.applicationId) {
    const application = await ctx.db.get(batch.applicationId);
    const applicant = application ? await ctx.db.get(application.applicantId) : null;
    const known = { name: applicant?.name, emails: [applicant?.email, application?.contact.address, ...(application?.contact.evidence ?? []).map((e) => e.address)].filter((x): x is string => Boolean(x)).map(normalizeEmail), phones: [normalizePhone(applicant?.phone)].filter((x): x is string => Boolean(x)) };
    return units.map((unit) => {
      const before = previous.get(`${unit.documentId}:${unit.person}`);
      if (before) return before;
      const mismatch = mismatchWith(unit.identity, known);
      return {
        key: `g-${unit.documentId}-${unit.person}`,
        units: [{ documentId: unit.documentId, person: unit.person }],
        identity: unit.identity,
        match: { kind: "existing" as const, applicantId: applicant?._id, applicationId: application?._id, evidence: mismatch ? [mismatch] : ["Added on this applicant's profile."] },
        decision: mismatch ? ("hold" as const) : ("attach" as const),
        attachTo: application?._id,
        mismatch: mismatch ?? undefined,
      };
    });
  }

  const joined = joinUnits(units.map((unit) => unit.identity));
  const groups: Group[] = [];
  for (const indexes of joined) {
    const members = indexes.map((i) => units[i]);
    const key = `g-${members[0].documentId}-${members[0].person}`;
    const identity: Identity = { name: members.find((m) => m.identity.name)?.identity.name, email: members.find((m) => m.identity.email)?.identity.email, phone: members.find((m) => m.identity.phone)?.identity.phone };
    const before = members.map((m) => previous.get(`${m.documentId}:${m.person}`)).find(Boolean);
    const match = await matchExisting(ctx, batch.companyId, identity);
    const joinedEvidence = members.length > 1 ? [`${members.length} files share ${identity.email ? "the same email" : "the same phone number"}.`] : [];
    const placedUnits = members.map((m) => ({ documentId: m.documentId, person: m.person }));
    // A group already applied stays applied, so organizing again never creates its applicant twice. A file
    // that joined it since is added to that same applicant when a person applies.
    const applied = members.map((m) => previous.get(`${m.documentId}:${m.person}`)?.appliedTo).find(Boolean);
    if (applied) {
      const placed = placedUnits.every((u) => previous.get(`${u.documentId}:${u.person}`)?.appliedTo === applied);
      groups.push({ key: before?.key ?? key, units: placedUnits, identity, match: { ...match, evidence: [...joinedEvidence, ...match.evidence] }, decision: "attach", attachTo: applied, appliedTo: placed ? applied : undefined });
      continue;
    }
    groups.push({
      key: before?.key ?? key,
      units: placedUnits,
      identity,
      match: { ...match, evidence: [...joinedEvidence, ...match.evidence] },
      decision: before && before.decision !== "hold" ? before.decision : match.kind === "existing" ? "attach" : match.kind === "possible" || (!identity.name && !identity.email && !identity.phone) ? "hold" : "create",
      attachTo: before?.attachTo ?? match.applicationId,
    });
  }
  // The same name in two groups is shown, never joined: both wait for a person.
  for (const group of groups) {
    const name = nameKey(group.identity.name);
    if (!name) continue;
    const same = groups.filter((other) => other !== group && nameKey(other.identity.name) === name).map((other) => other.key);
    if (same.length) {
      group.sameNameAs = same;
      if (group.decision === "create") group.decision = "hold";
      group.match.evidence = [...group.match.evidence, `Another file names ${group.identity.name} with ${group.identity.email || group.identity.phone ? "different contact details" : "no contact details"}. The same name alone isn't enough to join them.`];
    }
  }
  return groups;
}

async function matchExisting(ctx: MutationCtx, companyId: Id<"companies">, identity: Identity): Promise<Group["match"]> {
  const byEmail = identity.email ? await ctx.db.query("applicants").withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", identity.email)).first() : null;
  const byPhone = !byEmail && identity.phone ? await ctx.db.query("applicants").withIndex("by_company_phone", (q) => q.eq("companyId", companyId).eq("phone", identity.phone)).first() : null;
  const found = byEmail ?? byPhone;
  if (found && !found.redactedAt) {
    const applications = await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", found._id)).take(20);
    const application = applications.filter(isActive).sort((a, b) => b.createdAt - a.createdAt)[0] ?? applications.sort((a, b) => b.createdAt - a.createdAt)[0];
    return { kind: "existing", applicantId: found._id, applicationId: application?._id, evidence: [byEmail ? `Same email as ${found.name ?? "an existing applicant"}: ${identity.email}.` : `Same phone number as ${found.name ?? "an existing applicant"}.`] };
  }
  const name = nameKey(identity.name);
  if (name) {
    const recent = await ctx.db.query("applicants").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(500);
    const same = recent.find((row) => !row.redactedAt && nameKey(row.name) === name);
    if (same) {
      const application = (await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", same._id)).take(20)).sort((a, b) => b.createdAt - a.createdAt)[0];
      return { kind: "possible", applicantId: same._id, applicationId: application?._id, evidence: [`An existing applicant is also named ${same.name}, with ${identity.email || identity.phone ? "different or no" : "no"} matching email or phone. Choose whether this is them.`] };
    }
  }
  return { kind: "new", evidence: [identity.email || identity.phone ? "No existing applicant has this email or phone number." : "No email or phone number was found to match on."] };
}

// ── A person reviews the groups ────────────────────────────────────────────────────────────────────

async function editableBatch(ctx: Ctx, importId: Id<"applicantImports">) {
  const batch = await owned(ctx, importId);
  if (batch.status !== "review") throw userError(batch.status === "reading" || batch.status === "open" ? "Wait until every file is read." : "This batch is finished.");
  return batch;
}

export const setGroup = managerMutation({
  args: { importId: v.id("applicantImports"), groupKey: v.string(), decision: v.union(v.literal("create"), v.literal("attach"), v.literal("hold")), attachTo: v.optional(v.id("applications")) },
  handler: async (ctx, args) => {
    const batch = await editableBatch(ctx, args.importId);
    if (args.decision === "attach") {
      if (!args.attachTo) throw userError("Choose the applicant to add these files to.");
      const target = await owned(ctx, args.attachTo);
      if (target.redactedAt) throw userError("That applicant's details were removed.");
    }
    const groups = batch.groups.map((group) => (group.key === args.groupKey ? { ...group, decision: args.decision, attachTo: args.decision === "attach" ? args.attachTo : group.attachTo, mismatch: args.decision === "hold" ? group.mismatch : undefined } : group));
    if (!groups.some((group) => group.key === args.groupKey)) throw userError("That group is no longer in this batch.");
    await ctx.db.patch(batch._id, { groups, updatedAt: Date.now() });
    return null;
  },
});

/** A person says two groups are the same applicant. */
export const joinGroups = managerMutation({
  args: { importId: v.id("applicantImports"), keys: v.array(v.string()) },
  handler: async (ctx, args) => {
    const batch = await editableBatch(ctx, args.importId);
    const chosen = batch.groups.filter((group) => args.keys.includes(group.key));
    if (chosen.length < 2) throw userError("Choose two or more people to join.");
    const [first, ...rest] = chosen;
    const identity: Identity = { name: chosen.find((g) => g.identity.name)?.identity.name, email: chosen.find((g) => g.identity.email)?.identity.email, phone: chosen.find((g) => g.identity.phone)?.identity.phone };
    const match = await matchExisting(ctx, ctx.companyId, identity);
    const joined: Group = { key: first.key, units: chosen.flatMap((g) => g.units), identity, match: { ...match, evidence: [`Joined by ${ctx.member.name}.`, ...match.evidence] }, decision: match.kind === "existing" ? "attach" : match.kind === "possible" ? "hold" : "create", attachTo: match.applicationId };
    const groups = batch.groups.filter((group) => !rest.some((r) => r.key === group.key)).map((group) => (group.key === first.key ? joined : { ...group, sameNameAs: group.sameNameAs?.filter((key) => !args.keys.includes(key)) }));
    await ctx.db.patch(batch._id, { groups, updatedAt: Date.now() });
    return null;
  },
});

/** A person says one file in a group is someone else. */
export const splitGroup = managerMutation({
  args: { importId: v.id("applicantImports"), groupKey: v.string(), documentId: v.id("applicantDocuments"), person: v.number() },
  handler: async (ctx, args) => {
    const batch = await editableBatch(ctx, args.importId);
    const group = batch.groups.find((g) => g.key === args.groupKey);
    if (!group || group.units.length < 2) throw userError("There's nothing to separate.");
    const unit = group.units.find((u) => u.documentId === args.documentId && u.person === args.person);
    if (!unit) throw userError("That file isn't in this group.");
    const reading = await readingOf(ctx, unit.documentId);
    const identity = identityOf(reading?.people[unit.person]?.facts ?? []);
    const others = group.units.filter((u) => u !== unit);
    const out: Group = { key: `g-${unit.documentId}-${unit.person}`, units: [unit], identity, match: { kind: "new", evidence: [`Separated by ${ctx.member.name}.`] }, decision: "hold" };
    const groups = [...batch.groups.map((g) => (g.key === group.key ? { ...g, units: others, key: g.key === out.key ? `${g.key}-a` : g.key } : g)), out];
    await ctx.db.patch(batch._id, { groups, updatedAt: Date.now() });
    return null;
  },
});

/**
 * Creates the new applicants and adds files to existing ones, for every group a person decided. Groups left
 * to decide stay in the batch. Applying twice creates nothing twice: each group remembers where it went.
 */
export const apply = managerMutation({
  args: { importId: v.id("applicantImports") },
  handler: async (ctx, args) => {
    const batch = await editableBatch(ctx, args.importId);
    return applyGroups(ctx, batch, ctx.member._id, { onlyAttach: false, actorName: ctx.member.name });
  },
});

async function applyGroups(ctx: MutationCtx, batch: Doc<"applicantImports">, by: Id<"members">, options: { onlyAttach: boolean; actorName?: string }) {
  const results: { key: string; outcome: "created" | "added" | "waiting"; applicationId?: Id<"applications">; why?: string }[] = [];
  const groups = [...batch.groups];
  const touched = new Set<Id<"applications">>();
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    if (group.appliedTo) continue;
    if (group.decision === "hold" || (options.onlyAttach && group.decision !== "attach")) {
      results.push({ key: group.key, outcome: "waiting", why: group.mismatch ?? "Waiting for your decision." });
      continue;
    }
    let application: Doc<"applications"> | null = null;
    if (group.decision === "attach") {
      application = group.attachTo ? await ctx.db.get(group.attachTo) : null;
      if (!application || application.companyId !== batch.companyId || application.redactedAt) {
        results.push({ key: group.key, outcome: "waiting", why: "Choose an applicant to add these files to." });
        continue;
      }
    } else application = await createApplicant(ctx, batch, group, by);
    for (const unit of group.units) {
      const doc = await ctx.db.get(unit.documentId);
      const reading = doc ? await readingOf(ctx, doc._id) : null;
      if (doc) await linkDocument(ctx, { doc, application, person: unit.person, by, singlePerson: (reading?.people.length ?? 0) <= 1 });
    }
    groups[i] = { ...group, appliedTo: application._id };
    touched.add(application._id);
    results.push({ key: group.key, outcome: group.decision === "attach" ? "added" : "created", applicationId: application._id });
  }
  // Files with nobody in them (sensitive, unreadable, unsupported) stay with the applicant when the batch is about one.
  const targets = [...new Set(groups.map((g) => g.appliedTo).filter((id): id is Id<"applications"> => Boolean(id)))];
  const single = batch.applicationId ?? (targets.length === 1 ? targets[0] : undefined);
  const docs = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 5);
  if (single) {
    const application = await ctx.db.get(single);
    for (const doc of docs) {
      if (!application || doc.status === "cancelled" || doc.status === "removed" || doc.status === "uploaded") continue;
      if (groups.some((g) => g.units.some((u) => u.documentId === doc._id))) continue;
      if (await linkDocument(ctx, { doc, application, person: undefined, by, singlePerson: false })) touched.add(application._id);
    }
  }
  for (const applicationId of touched) {
    const application = await ctx.db.get(applicationId);
    if (application) await rebuildBrief(ctx, application, "upload", by);
  }
  const waiting = groups.some((g) => !g.appliedTo);
  // With several applicants, a file nobody is in (sensitive, unreadable, unsupported, not read) belongs to no
  // one. The batch stays to review, with those files listed, until someone removes them or discards the rest;
  // a batch left for 30 days is discarded, its unplaced files with it. Nothing is kept out of reach.
  const loose = !single && (await unplacedFiles(ctx, docs, groups)).length > 0;
  await ctx.db.patch(batch._id, { groups, status: waiting || loose ? "review" : "applied", updatedAt: Date.now() });
  return results;
}

/** Files in a batch that are in no group and on no applicant. */
async function unplacedFiles(ctx: QueryCtx, docs: Doc<"applicantDocuments">[], groups: Group[]): Promise<Doc<"applicantDocuments">[]> {
  const out = [];
  for (const doc of docs) {
    if (doc.status === "cancelled" || doc.status === "removed") continue;
    if (groups.some((g) => g.units.some((u) => u.documentId === doc._id))) continue;
    if (await ctx.db.query("applicantDocumentLinks").withIndex("by_document", (q) => q.eq("documentId", doc._id)).first()) continue;
    out.push(doc);
  }
  return out;
}

async function createApplicant(ctx: MutationCtx, batch: Doc<"applicantImports">, group: Group, by: Id<"members">): Promise<Doc<"applications">> {
  const now = Date.now();
  const files: string[] = [];
  for (const unit of group.units) {
    const doc = await ctx.db.get(unit.documentId);
    if (doc && !files.includes(doc.fileName)) files.push(doc.fileName);
  }
  const where = `found in ${files.slice(0, 3).join(", ")} (not confirmed)`;
  const need = batch.needId ? await ctx.db.get(batch.needId) : null;
  // Found in their own file: it identifies them. It isn't permission to message them (contact stays "missing"
  // until a person confirms the address, and texting needs the applicant's own consent).
  const applicantId = await ctx.db.insert("applicants", { companyId: batch.companyId, name: group.identity.name, email: group.identity.email, phone: group.identity.phone, createdAt: now, possibleDuplicateOf: group.match.kind === "possible" ? group.match.applicantId : undefined });
  const applicationId = await ctx.db.insert("applications", {
    companyId: batch.companyId,
    applicantId,
    needId: need?._id,
    roleSeen: need?.title ?? "Added from files",
    source: "manual",
    appliedAt: now,
    stage: "received",
    contact: { status: "missing", evidence: group.identity.email ? [{ address: group.identity.email, kind: "unknown", where }] : [] },
    facts: [...(group.identity.name ? [{ field: "name", value: group.identity.name, from: "resume" as const, where }] : []), ...(group.identity.phone ? [{ field: "phone", value: group.identity.phone, from: "resume" as const, where }] : [])],
    followUpsSent: 0,
    createdAt: now,
  });
  await recordEvent(ctx, { companyId: batch.companyId, type: "application.received", actor: { kind: "member", memberId: by }, subject: { table: "applications", id: applicationId }, data: { source: "manual", contact: "missing", matchedRole: Boolean(need), fromFiles: files.length } });
  // The existing routing: with no confirmed address it asks a person for one; nothing is sent.
  await routeApplication(ctx, applicationId);
  return (await ctx.db.get(applicationId))!;
}

// ── The brief: a person's changes ──────────────────────────────────────────────────────────────────

export const briefChangeValidator = v.union(
  v.object({ kind: v.literal("correct"), key: v.string(), value: v.string() }),
  v.object({ kind: v.literal("confirm"), key: v.string(), choose: v.optional(v.number()) }),
  v.object({ kind: v.literal("dismiss"), key: v.string(), note: v.optional(v.string()) }),
  v.object({ kind: v.literal("add"), section: literals(SECTIONS), field: v.string(), value: v.string() }),
  v.object({ kind: v.literal("accept"), proposalKey: v.string() }),
  v.object({ kind: v.literal("keep"), proposalKey: v.string() }),
);

export const changeBrief = managerMutation({
  args: { applicationId: v.id("applications"), change: briefChangeValidator, revision: v.optional(v.number()) },
  handler: async (ctx, args) => changeBriefFor(ctx, args.applicationId, args.change, "screen", args.revision),
});

/** A Recruiter task about this applicant with a due date. The clientKey makes a retry open one task, not two. */
export const createFollowUpTask = managerMutation({
  args: { applicationId: v.id("applications"), title: v.string(), dueAt: v.number(), clientKey: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const key = `applicant-brief:${application._id}:${clientKey(args.clientKey)}`;
    const live = await liveTaskByKey(ctx, ctx.companyId, key);
    if (live) return { taskId: live._id, created: false };
    if (args.dueAt < Date.now() - DAY) throw userError("Choose a due date that hasn't passed.");
    const applicant = await ctx.db.get(application.applicantId);
    const taskId = await openTask(ctx, {
      companyId: ctx.companyId,
      agent: "recruiter",
      title: text(args.title, "The task", 200),
      nextAction: `Follow up with ${applicant?.name ?? "the applicant"}.`,
      dueAt: args.dueAt,
      completionCondition: "A person followed up with the applicant.",
      about: { table: "applications", id: application._id },
      key,
      actor: byMember(ctx),
    });
    return { taskId, created: true };
  },
});

// ── Reading the brief ──────────────────────────────────────────────────────────────────────────────

export const forApplication = managerQuery({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => briefView(ctx, { application: await owned(ctx, args.applicationId), isOwner: isOwner(ctx.role), now: Date.now() }),
});

/** Batches still being read or waiting for review, newest first: shown on the Applicants directory. */
export const openImports = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("applicantImports").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(40);
    const out = [];
    for (const row of rows) {
      if (row.origin === "profile" || row.status === "applied" || row.status === "discarded") continue;
      const docs = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", row._id)).take(MAX_FILES_PER_IMPORT + 5);
      const live = docs.filter((doc) => doc.status !== "cancelled");
      if (live.length === 0) continue;
      out.push({ _id: row._id, status: row.status, files: live.length, reading: live.filter((doc) => PENDING.includes(doc.status)).length, people: row.groups.length, waiting: row.groups.filter((g) => !g.appliedTo).length, unplaced: (await unplacedFiles(ctx, docs, row.groups)).length, updatedAt: row.updatedAt });
    }
    return out.slice(0, 10);
  },
});

/** One batch: its files with their states, the people found and how each was matched, and the price of reading. */
export const importDetail = managerQuery({
  args: { importId: v.id("applicantImports") },
  handler: async (ctx, args) => {
    const batch = await owned(ctx, args.importId);
    const docs = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", batch._id)).take(MAX_FILES_PER_IMPORT + 5);
    const owner = isOwner(ctx.role);
    const files = [];
    const readings = new Map<string, Doc<"applicantDocumentReadings">>();
    for (const doc of docs) {
      if (doc.status === "cancelled") continue;
      const reading = doc.status === "read" || doc.status === "needs_attention" ? await readingOf(ctx, doc._id) : null;
      if (reading) readings.set(doc._id, reading);
      files.push(documentRow(doc, owner, { people: reading?.people.length, dropped: reading?.dropped, unclear: reading?.unclear }));
    }
    const groups = [];
    for (const group of batch.groups) {
      const pieces = group.units.map((unit) => {
        const doc = docs.find((d) => d._id === unit.documentId);
        const facts = readings.get(unit.documentId)?.people[unit.person]?.facts ?? [];
        return { documentId: unit.documentId, person: unit.person, fileName: doc?.fileName ?? "File", facts: facts.length, roles: facts.filter((f) => f.section === "experience").map((f) => [f.detail?.title, f.detail?.employer].filter(Boolean).join(" at ") || f.value).slice(0, 3), others: readings.get(unit.documentId)?.people.length ?? 1 };
      });
      const target = group.appliedTo ?? group.attachTo ?? group.match.applicationId;
      const targetApplication = target ? await ctx.db.get(target) : null;
      const targetApplicant = targetApplication ? await ctx.db.get(targetApplication.applicantId) : null;
      groups.push({ ...group, pieces, target: targetApplication ? { applicationId: targetApplication._id, name: targetApplicant?.redactedAt ? null : (targetApplicant?.name ?? null) } : null });
    }
    const unread = docs.filter((doc) => doc.status === "uploaded").length;
    const need = batch.needId ? await ctx.db.get(batch.needId) : null;
    const fromDrive = [];
    for (const entry of batch.driveFiles ?? []) {
      const job = await ctx.db.get(entry.jobId);
      const failed = !job || job.status === "failed" || job.status === "cancelled";
      fromDrive.push({ fileId: entry.fileId, name: entry.name, state: failed ? ("failed" as const) : ("fetching" as const), problem: failed ? (job?.lastError ?? "It could not be fetched.") : null });
    }
    return {
      _id: batch._id,
      origin: batch.origin,
      status: batch.status,
      applicationId: batch.applicationId ?? null,
      role: need ? { _id: need._id, title: need.title } : null,
      files,
      groups,
      unread,
      reading: docs.filter((doc) => doc.status === "queued" || doc.status === "reading").length,
      price: readingPrice(unread),
      fromDrive,
      unplaced: batch.applicationId ? 0 : (await unplacedFiles(ctx, docs, batch.groups)).length,
    };
  },
});

/** The original of one file (a signed, short-lived private address) and the text Selestial read from it, for showing a source. */
export const documentView = managerQuery({
  args: { documentId: v.id("applicantDocuments") },
  handler: async (ctx, args) => {
    const doc = await owned(ctx, args.documentId);
    if (doc.status === "sensitive" && !isOwner(ctx.role)) throw userError("Only the Owner can open this file.");
    const reading = doc.status === "sensitive" ? null : await readingOf(ctx, doc._id);
    const refused = doc.storageId ? await intakeRefusal(ctx, doc.storageId) : null;
    const url = doc.storageId && doc.scan?.state !== "infected" && !refused ? await signedApplicantFileUrl(doc._id, Date.now()) : null;
    const older = doc.replaces ? await ctx.db.get(doc.replaces) : null;
    let changes = null;
    if (older && reading) {
      const olderReading = await readingOf(ctx, older._id);
      if (olderReading) changes = { from: { _id: older._id, fileName: older.fileName, version: older.version }, rows: compareVersions(olderReading.people.flatMap((p) => p.facts), reading.people.flatMap((p) => p.facts)) };
    }
    return {
      document: documentRow(doc, isOwner(ctx.role), { people: reading?.people.length, dropped: reading?.dropped, unclear: reading?.unclear }),
      url,
      urlProblem: doc.scan?.state === "infected" ? "Malware was found in this file, so it can't be opened here." : refused ? `${refused}, so it can't be opened here.` : doc.storageId && !url ? "The original can't be opened here: this deployment can't sign private file addresses (ACTION_LINK_SECRET and CONVEX_SITE_URL)." : null,
      method: reading?.method ?? null,
      segments: reading?.segments ?? [],
      changes,
    };
  },
});

/** Every change to this applicant's brief, newest first. */
export const history = managerQuery({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const rows = await ctx.db.query("applicantBriefChanges").withIndex("by_company_application_at", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).order("desc").take(100);
    const names = new Map<string, string>();
    const out = [];
    for (const row of rows) {
      let who: string | null = null;
      if (row.by) {
        if (!names.has(row.by)) names.set(row.by, (await ctx.db.get(row.by))?.name ?? "A teammate");
        who = names.get(row.by)!;
      }
      out.push({ _id: row._id, label: row.label, before: row.before ?? null, after: row.after ?? null, kind: row.kind, via: row.via, who, fileName: row.fileName ?? null, at: row.at });
    }
    return out;
  },
});

// ── Internal ──────────────────────────────────────────────────────────────────────────────────────

/** For the signed file route: the stored file of a document that still has one, unless file intake quarantined it. */
export const fileForLink = internalQuery({
  args: { documentId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("applicantDocuments", args.documentId);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc?.storageId || doc.status === "removed" || doc.status === "cancelled" || doc.scan?.state === "infected") return null;
    if (!(await servable(ctx, doc.storageId))) return null;
    const mimeType = doc.format === "pdf" ? "application/pdf" : doc.format === "jpg" ? "image/jpeg" : doc.format === "png" ? "image/png" : doc.format === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : doc.format === "txt" ? "text/plain" : "application/octet-stream";
    return { storageId: doc.storageId, mimeType, fileName: doc.fileName };
  },
});

/**
 * Every 5 minutes: a read that stopped (the action died) is marked to try again, with its credit hold
 * released; a file left waiting is scheduled again; a batch nobody finished for 30 days is dropped.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const status of ["reading", "queued"] as const) {
      const rows = await ctx.db.query("applicantDocuments").withIndex("by_status_since", (q) => q.eq("status", status).lt("readingSince", now - STUCK_MS)).take(50);
      for (const doc of rows) {
        if (status === "queued") {
          await queueAgain(ctx, doc);
          continue;
        }
        if (doc.executionId) await finishExecution(ctx, doc.executionId, { ended: "failed" });
        await ctx.db.patch(doc._id, { status: "needs_attention", readingSince: undefined, note: "Reading this file took too long and stopped. Nothing was charged. Try again." });
        await settleImport(ctx, doc.importId);
      }
    }
    for (const status of ["open", "review"] as const) {
      const stale = await ctx.db.query("applicantImports").withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - 30 * DAY)).take(20);
      for (const row of stale) await discard(ctx, row);
    }
    return null;
  },
});


/**
 * Confirm how to reach them: a person chooses an address the applicant wrote in their own file. Finding it is
 * not permission, so the address is recorded the way a typed one is; and only when the person also confirms
 * the applicant applied to the company or asked about work, and gave this address for it, is permission to
 * email them about it recorded, with that evidence. Every send still passes the existing checks.
 */
export const confirmContact = managerMutation({
  args: { applicationId: v.id("applications"), address: v.string(), applied: v.boolean() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    const address = normalizeEmail(args.address);
    const view = await briefView(ctx, { application, isOwner: isOwner(ctx.role), now: Date.now() });
    if (!view.foundEmails.includes(address)) throw userError("Choose an address from the applicant's own file, or enter it on the application.");
    const file = view.brief?.sections.flatMap((section) => section.items).find((item) => item.field === "email" && item.value === address)?.sources[0]?.fileName ?? "their file";
    if (args.applied) {
      await setPermission(ctx, { companyId: ctx.companyId, recipient: { kind: "applicant", id: application.applicantId }, channel: "email", category: "recruiting", status: "granted", source: "staff", evidence: `${ctx.member.name} confirmed the applicant applied or asked about work and gave ${address} for it (written in ${file}).`, recordedBy: { kind: "member", memberId: ctx.member._id }, at: Date.now(), actor: byMember(ctx) });
    }
    await resolveContactTo(ctx, application, address, `written in ${file}; confirmed by ${ctx.member.name}`);
    return { permission: args.applied };
  },
});
