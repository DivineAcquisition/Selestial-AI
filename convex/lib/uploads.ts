/**
 * Throwing away an upload a link page handed in but that is not being kept (a duplicate, the wrong type, too big).
 *
 * The storage id comes from the person holding the link, so it proves nothing about who uploaded the file. A
 * cleaner or applicant could hand in the id of a photo or file that is already someone's record and have it
 * deleted. So an upload is discarded only when it is recent and nothing has kept it: evidence on any job,
 * files on any application, applicant files kept for a brief and files on any Quality request are left exactly as they are.
 */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** Longer than any upload-then-attach takes, shorter than a record anyone relies on. */
const FRESH_MS = 2 * 60 * 60 * 1000;

export async function discardUpload(ctx: MutationCtx, storageId: Id<"_storage">): Promise<boolean> {
  // A duplicate or rejected upload can arrive through any link. Use the
  // same ownership check as intake, including agreements and private files.
  if (!(await freshUpload(ctx, storageId))) return false;
  await ctx.storage.delete(storageId);
  return true;
}

/**
 * Deletes a stored file a record still names. One that is already gone is fine: intake deletes the contents of a file it
 * quarantined after 30 days (convex/fileChecks.ts) and the record keeps the id. Asking storage for it again throws, which
 * undid the whole step around it: one such file stopped a scheduled removal for every company.
 */
export async function deleteStored(ctx: MutationCtx, storageId: Id<"_storage">): Promise<void> {
  if (await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId);
}

/**
 * Whether any record keeps this stored file: a photo, an attachment, an image, an agreement or its signed copy,
 * a receipt, a Chat or migration upload, texting evidence, a data export, a tax form, a support attachment or a
 * file an owner gave Marketing.
 */
export async function keptByARecord(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<boolean> {
  const checks = [
    () => ctx.db.query("evidence").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("applicantAttachments").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("applicantDocuments").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("qualityFiles").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("bookingImages").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("mediaAssets").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("agreementFiles").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("expenseReceipts").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("chatUploads").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("agentChatFiles").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("migrationFiles").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("textingEvidence").withIndex("by_storage", (q) => q.eq("file.storageId", storageId)).first(),
    () => ctx.db.query("agreementSignatureRequests").withIndex("by_signed_file", (q) => q.eq("signedFileId", storageId)).first(),
    () => ctx.db.query("dataExports").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("taxDocuments").withIndex("by_document", (q) => q.eq("documentId", storageId)).first(),
    () => ctx.db.query("supportAttachments").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("marketingResearch").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("knowledgeSources").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
    () => ctx.db.query("walkthroughReadings").withIndex("by_recording", (q) => q.eq("recording", storageId)).first(),
    () => ctx.db.query("inboxMedia").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first(),
  ];
  for (const check of checks) if (await check()) return true;
  return false;
}

/**
 * A file a member says they just uploaded. A stored file has no owner of its own, so its id is taken only when it
 * was uploaded recently and no record keeps it (platform review P3-022, P4-034: another company's signed contract
 * or image was registered by its id, read, and left to be deleted with the unfiled uploads). Null otherwise.
 */
export type StoredFile = { _id: Id<"_storage">; _creationTime: number; contentType?: string; size: number; sha256: string };

export async function freshUpload(ctx: MutationCtx, storageId: Id<"_storage">): Promise<StoredFile | null> {
  const file = await ctx.db.system.get(storageId);
  if (!file || Date.now() - file._creationTime > FRESH_MS) return null;
  // Some attachments live inline (walkthrough photos, floor plans, cleaner profiles, requirement files).
  // Their intake record reserves the bytes even without a separate attachment row.
  // Keep this separate from keptByARecord so the owning feature can still remove its own file.
  const admitted = await ctx.db.query("fileChecks").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first();
  if (admitted || await keptByARecord(ctx, storageId)) return null;
  return file;
}
