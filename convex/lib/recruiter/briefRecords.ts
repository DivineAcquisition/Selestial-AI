/**
 * Applicant Brief records in the database: which files feed which applicant, document versions, rebuilding
 * a brief after a file is read or removed, its history, and removing all of it with the applicant's details.
 * The brief's rules themselves are in brief.ts.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { deleteStored } from "../uploads";
import { mergeBrief, type BriefChange, type Piece } from "./brief";
import type { DocumentStatus } from "./briefSchema";

/** Files whose reading may feed a brief. */
export const READ_STATUSES: readonly DocumentStatus[] = ["read", "needs_attention"];

export async function linksOf(ctx: QueryCtx | MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">) {
  return ctx.db
    .query("applicantDocumentLinks")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .take(300);
}

export async function readingOf(ctx: QueryCtx | MutationCtx, documentId: Id<"applicantDocuments">) {
  return ctx.db
    .query("applicantDocumentReadings")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .first();
}

/** The current files' facts about this applicant, and every document that may still be a source. */
export async function piecesFor(ctx: QueryCtx | MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">): Promise<{ pieces: Piece[]; active: Set<string>; documents: Doc<"applicantDocuments">[] }> {
  const pieces: Piece[] = [];
  const active = new Set<string>();
  const documents: Doc<"applicantDocuments">[] = [];
  for (const link of await linksOf(ctx, application)) {
    const doc = await ctx.db.get(link.documentId);
    if (!doc || doc.companyId !== application.companyId) continue;
    if (!documents.some((row) => row._id === doc._id)) documents.push(doc);
    if (doc.status === "removed") continue;
    active.add(doc._id);
    if (!doc.current || link.person === undefined || !READ_STATUSES.includes(doc.status)) continue;
    const reading = await readingOf(ctx, doc._id);
    const person = reading?.people[link.person];
    if (!reading || !person) continue;
    pieces.push({ documentId: doc._id, version: doc.version, fileName: doc.fileName, readBy: reading.method, facts: person.facts });
  }
  return { pieces, active, documents };
}

export async function briefOf(ctx: QueryCtx | MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">) {
  return ctx.db
    .query("applicantBriefs")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .first();
}

export async function writeChanges(ctx: MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">, changes: (Omit<BriefChange, "kind"> & { kind: Doc<"applicantBriefChanges">["kind"] })[], via: Doc<"applicantBriefChanges">["via"], by?: Id<"members">) {
  const at = Date.now();
  for (const change of changes.slice(0, 200)) {
    await ctx.db.insert("applicantBriefChanges", {
      companyId: application.companyId,
      applicationId: application._id,
      itemKey: change.itemKey,
      label: change.label.slice(0, 200),
      before: change.before?.slice(0, 500),
      after: change.after?.slice(0, 500),
      kind: change.kind,
      via,
      by,
      fileName: change.fileName,
      at,
    });
  }
}

/** Re-reads the current files into the brief. People's corrections and confirmations stay as they are. */
export async function rebuildBrief(ctx: MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">, via: "upload" | "screen" | "chat", by?: Id<"members">): Promise<void> {
  const { pieces, active } = await piecesFor(ctx, application);
  const existing = await briefOf(ctx, application);
  if (!existing && pieces.length === 0) return;
  const now = Date.now();
  const merged = mergeBrief({ items: existing?.items ?? [], proposals: existing?.proposals ?? [], pieces, active, now });
  if (existing) await ctx.db.patch(existing._id, { items: merged.items, proposals: merged.proposals, revision: existing.revision + 1, builtAt: now, updatedAt: now });
  else await ctx.db.insert("applicantBriefs", { companyId: application.companyId, applicationId: application._id, items: merged.items, proposals: merged.proposals, revision: 1, builtAt: now, updatedAt: now });
  await writeChanges(ctx, application, merged.changes, via, by);
}

const stem = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, "")
    .replace(/[\s_-]*(\(\d+\)|copy|final|updated|new|v\d+)$/g, "")
    .replace(/[^a-z0-9]+/g, "");

/**
 * Files one applicant's brief reads. A file that names the same document as a current one (same name, or
 * the one a person chose to replace) becomes its next version; the older one stays, marked not current.
 * Returns nothing new when the link is already there.
 */
export async function linkDocument(ctx: MutationCtx, input: { doc: Doc<"applicantDocuments">; application: Pick<Doc<"applications">, "_id" | "companyId">; person: number | undefined; by: Id<"members">; singlePerson: boolean }): Promise<boolean> {
  const links = await linksOf(ctx, input.application);
  if (links.some((link) => link.documentId === input.doc._id && link.person === input.person)) return false;
  if (input.singlePerson && input.doc.version === 1 && !input.doc.sameAs) {
    let older: Doc<"applicantDocuments"> | null = input.doc.replaces ? await ctx.db.get(input.doc.replaces) : null;
    if (!older || older.companyId !== input.doc.companyId) {
      older = null;
      for (const link of links) {
        const doc = await ctx.db.get(link.documentId);
        if (doc && doc._id !== input.doc._id && doc.current && doc.status !== "removed" && stem(doc.fileName) && stem(doc.fileName) === stem(input.doc.fileName)) {
          older = doc;
          break;
        }
      }
    }
    if (older && older._id !== input.doc._id && links.some((link) => link.documentId === older._id)) {
      await ctx.db.patch(older._id, { current: false });
      await ctx.db.patch(input.doc._id, { version: older.version + 1, replaces: older._id, current: true });
    }
  }
  await ctx.db.insert("applicantDocumentLinks", { companyId: input.application.companyId, applicationId: input.application._id, documentId: input.doc._id, person: input.person, linkedBy: input.by, createdAt: Date.now() });
  return true;
}

/** Whether the stored file belongs to this record and is deleted with it (Chat and applicant uploads belong to their own records). */
export function ownsStorage(doc: Doc<"applicantDocuments">): boolean {
  return doc.origin.kind === "upload" || doc.origin.kind === "drive";
}

/** Deletes a file's stored bytes and its reading. The row stays, so the brief can say a source was removed. */
export async function forgetFile(ctx: MutationCtx, doc: Doc<"applicantDocuments">): Promise<void> {
  if (doc.storageId && ownsStorage(doc)) {
    const others = await ctx.db
      .query("applicantDocuments")
      .withIndex("by_storage", (q) => q.eq("storageId", doc.storageId))
      .take(5);
    if (others.every((row) => row._id === doc._id)) await deleteStored(ctx, doc.storageId);
  }
  const reading = await readingOf(ctx, doc._id);
  if (reading) await ctx.db.delete(reading._id);
  // A sensitive file's name was only ever shown to the Owner. Once the file is gone, its row is seen by
  // Managers too (removed, in the history), so the name and kind of document go with the bytes.
  await ctx.db.patch(doc._id, doc.status === "sensitive" ? { storageId: undefined, fileName: RESTRICTED_NAME, docType: undefined } : { storageId: undefined });
}

export const RESTRICTED_NAME = "Restricted file";

/**
 * Removes everything Applicant Brief holds about one application: its brief, the brief's history, and every
 * file and reading that is only about this applicant. A file that also describes other applicants (a job
 * board export) keeps their parts; this applicant's part of the reading is emptied.
 */
export async function removeBriefRecords(ctx: MutationCtx, application: Doc<"applications">): Promise<void> {
  const brief = await briefOf(ctx, application);
  if (brief) await ctx.db.delete(brief._id);
  for (const row of await ctx.db.query("applicantBriefChanges").withIndex("by_company_application_at", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id)).take(1000)) await ctx.db.delete(row._id);
  const docs = new Map<string, Doc<"applicantDocuments">>();
  for (const link of await linksOf(ctx, application)) {
    const doc = await ctx.db.get(link.documentId);
    await ctx.db.delete(link._id);
    if (!doc) continue;
    docs.set(doc._id, doc);
    const rest = await ctx.db.query("applicantDocumentLinks").withIndex("by_document", (q) => q.eq("documentId", doc._id)).take(50);
    if (rest.length && link.person !== undefined) {
      const reading = await readingOf(ctx, doc._id);
      if (reading?.people[link.person]) await ctx.db.patch(reading._id, { people: reading.people.map((person, i) => (i === link.person ? { facts: [] } : person)) });
      docs.delete(doc._id);
    } else if (rest.length) docs.delete(doc._id);
  }
  // Files added on this applicant's profile and not yet read belong to them too.
  for (const doc of await ctx.db.query("applicantDocuments").withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id)).take(300)) docs.set(doc._id, doc);
  for (const doc of docs.values()) {
    const rest = await ctx.db.query("applicantDocumentLinks").withIndex("by_document", (q) => q.eq("documentId", doc._id)).take(5);
    if (rest.length) continue;
    await forgetFile(ctx, doc);
    await ctx.db.delete(doc._id);
  }
  for (const row of await ctx.db.query("applicantImports").withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id)).take(100)) {
    const left = await ctx.db.query("applicantDocuments").withIndex("by_import", (q) => q.eq("importId", row._id)).first();
    if (!left) await ctx.db.delete(row._id);
  }
}
