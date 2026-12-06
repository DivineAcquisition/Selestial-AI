/**
 * Applicant Brief steps shared by the screen's functions (convex/applicantBriefs.ts) and Chat's tools
 * (lib/chat/tools.ts): queueing reads, reusing an identical file's reading, a person's change to a brief,
 * and the batch for files attached in Chat. Callers have checked the person is an Owner or Manager.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { owned } from "../access";
import type { MemberAccess } from "../builders";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { optionalText, text } from "../text";
import { applyPersonChange, type PersonChange } from "./brief";
import { briefOf, readingOf, writeChanges } from "./briefRecords";
import { FIELDS, type Section } from "./briefSchema";
import { MAX_FILE_BYTES, safeFileName } from "./documentFiles";

type Ctx = MutationCtx & MemberAccess;
export const MAX_FILES_PER_IMPORT = 50;

/** An identical file this company already had read, whose reading can be reused. */
export async function readBefore(ctx: MutationCtx, sha256: string, companyId: Id<"companies">): Promise<Id<"applicantDocuments"> | null> {
  const rows = await ctx.db.query("applicantDocuments").withIndex("by_company_sha", (q) => q.eq("companyId", companyId).eq("sha256", sha256)).take(20);
  for (const row of rows) if ((row.status === "read" || row.status === "needs_attention" || row.status === "sensitive") && !row.sameAs && (row.status === "sensitive" || (await readingOf(ctx, row._id)))) return row._id;
  return null;
}

export async function queueReads(ctx: MutationCtx, importId: Id<"applicantImports">): Promise<number> {
  const docs = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", importId)).take(MAX_FILES_PER_IMPORT + 5);
  let n = 0;
  for (const doc of docs) {
    if (doc.status !== "uploaded") continue;
    const attempt = doc.attempts + 1;
    await ctx.db.patch(doc._id, { status: "queued", attempts: attempt, note: undefined, readingSince: Date.now() });
    // A few seconds apart, so a large batch doesn't read every file at once.
    await ctx.scheduler.runAfter(n * 1500, internal.applicantReading.read, { documentId: doc._id, attempt });
    n += 1;
  }
  if (n) await ctx.db.patch(importId, { status: "reading", updatedAt: Date.now() });
  return n;
}

/** One change to the brief, from the screen or from Chat. The value before, after, who and when are kept. */
export async function changeBriefFor(ctx: Ctx, applicationId: Id<"applications">, change: PersonChange, via: "screen" | "chat", expectedRevision?: number) {
  const application = await owned(ctx, applicationId);
  if (application.redactedAt) throw userError("This applicant's details were removed.");
  let brief = await briefOf(ctx, application);
  if (expectedRevision !== undefined && brief && brief.revision !== expectedRevision) throw userError("The brief changed since you opened it. Check it again, then make your change.");
  if (change.kind === "correct" || change.kind === "add") {
    text(change.value, "The value", 300);
    if (change.kind === "add" && !FIELDS[change.section as Section].includes(change.field)) throw userError("That kind of detail isn't kept in a brief.");
  }
  if (change.kind === "dismiss") optionalText(change.note, "The note", 300);
  if (!brief) {
    if (change.kind !== "add") throw userError("There's no brief yet. Add a file, or add the detail by hand.");
    const now = Date.now();
    await ctx.db.insert("applicantBriefs", { companyId: ctx.companyId, applicationId: application._id, items: [], proposals: [], revision: 0, builtAt: now, updatedAt: now });
    brief = (await briefOf(ctx, application))!;
  }
  let result;
  try {
    result = applyPersonChange(brief, change, ctx.member._id, Date.now());
  } catch (error) {
    throw userError(error instanceof Error ? error.message : "That change couldn't be made.");
  }
  await ctx.db.patch(brief._id, { items: result.items, proposals: result.proposals, revision: brief.revision + 1, updatedAt: Date.now() });
  await writeChanges(ctx, application, [result.change], via, ctx.member._id);
  await recordEvent(ctx, { companyId: ctx.companyId, type: `applicant_brief.${result.change.kind}`, actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { via } });
  return { revision: brief.revision + 1, change: result.change };
}

/** Chat: the batch for files attached in a conversation, started by Chat's tool. */
export async function chatImport(ctx: Ctx, input: { conversationId: Id<"conversations">; applicationId?: Id<"applications">; storageIds: { storageId: Id<"_storage">; fileName: string }[]; key: string }) {
  const existing = await ctx.db.query("applicantImports").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", input.key)).first();
  if (existing) return existing._id;
  const application = input.applicationId ? await owned(ctx, input.applicationId) : null;
  const now = Date.now();
  const importId = await ctx.db.insert("applicantImports", { companyId: ctx.companyId, createdBy: ctx.member._id, origin: application ? "profile" : "chat", applicationId: application?._id, needId: application?.needId, status: "open", groups: [], clientKey: input.key, conversationId: input.conversationId, createdAt: now, updatedAt: now });
  let n = 0;
  for (const file of input.storageIds.slice(0, 10)) {
    const stored = await ctx.db.system.get(file.storageId);
    if (!stored) continue;
    await ctx.db.insert("applicantDocuments", {
      companyId: ctx.companyId,
      importId,
      applicationId: application?._id,
      origin: { kind: "chat", conversationId: input.conversationId },
      storageId: file.storageId,
      fileName: safeFileName(file.fileName),
      size: stored.size,
      sha256: stored.sha256,
      clientKey: `${input.key}:${n}`,
      status: stored.size > MAX_FILE_BYTES ? "unreadable" : "uploaded",
      note: stored.size > MAX_FILE_BYTES ? "This file is larger than 10 MB." : undefined,
      version: 1,
      current: true,
      sameAs: (await readBefore(ctx, stored.sha256, ctx.companyId)) ?? undefined,
      attempts: 0,
      uploadedBy: ctx.member._id,
      createdAt: now,
    });
    n += 1;
  }
  await queueReads(ctx, importId);
  return importId;
}

