/**
 * What a person sees of one applicant's brief, built the same way for the screen and for Chat. Callers have
 * already checked the person is an Owner or Manager of the company; a sensitive file's name and kind are
 * shown to the Owner only.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { pricing } from "../billing/access";
import { BASIS_LABELS, experienceTotal, fieldLabel, followUpDraft, interviewQuestions, labelOf, monthsWords, nextActions, openQuestions, REVIEW_LABELS, roleReview, SECTION_LABELS, summaryOf, type BriefItem, type RoleNeed } from "./brief";
import { briefOf, linksOf, readingOf, RESTRICTED_NAME } from "./briefRecords";
import { SECTIONS, type DocumentStatus } from "./briefSchema";
import { SUPPORTED_WORDS } from "./documentFiles";
import { USABLE_CONTACT } from "./schema";

export const STATUS_WORDS: Record<DocumentStatus, string> = {
  uploaded: "Ready to read",
  queued: "Waiting to read",
  reading: "Reading document",
  read: "Read",
  needs_attention: "Needs attention",
  unreadable: "Couldn't read this file",
  unsupported: "Couldn't read this file",
  sensitive: "Kept for the Owner · not read",
  cancelled: "Removed",
  removed: "Removed",
};

const DOC_TYPE_WORDS: Record<string, string> = {
  resume: "Resume",
  application: "Application",
  interview_notes: "Interview notes",
  certificate: "Certificate",
  recruiting_email: "Recruiting email",
  job_board_export: "Job board export",
  reference_letter: "Reference letter",
  other: "Other",
};

export const RETRYABLE: readonly DocumentStatus[] = ["needs_attention"];

export function documentRow(doc: Doc<"applicantDocuments">, isOwner: boolean, extra: { people?: number; dropped?: number; unclear?: string[] } = {}) {
  const hidden = doc.status === "sensitive" && !isOwner;
  return {
    _id: doc._id,
    importId: doc.importId,
    fileName: hidden ? RESTRICTED_NAME : doc.fileName,
    size: doc.size,
    status: doc.status,
    statusWords: STATUS_WORDS[doc.status],
    note: hidden ? "Kept for the Owner. Only the Owner can open it." : doc.note,
    docType: doc.docType ? DOC_TYPE_WORDS[doc.docType] : null,
    format: doc.format ?? null,
    sensitive: doc.status === "sensitive" ? (isOwner ? (doc.sensitive ?? "other") : "restricted") : null,
    legibility: doc.legibility ?? null,
    version: doc.version,
    current: doc.current,
    replaces: doc.replaces ?? null,
    duplicate: Boolean(doc.sameAs),
    origin: doc.origin.kind,
    canOpen: Boolean(doc.storageId) && !hidden && doc.status !== "removed" && doc.status !== "cancelled" && doc.scan?.state !== "infected",
    canRetry: RETRYABLE.includes(doc.status) && Boolean(doc.storageId) && doc.scan?.state !== "infected",
    /** Only what a malware check actually found; nothing when no check ran. */
    scanWords: doc.scan?.state === "clean" ? "Checked for malware" : doc.scan?.state === "infected" ? "Malware found" : null,
    canRemove: doc.status !== "removed" && doc.status !== "cancelled" && (doc.status !== "sensitive" || isOwner),
    people: extra.people ?? null,
    dropped: extra.dropped ?? 0,
    unclear: hidden ? [] : (extra.unclear ?? []),
    createdAt: doc.createdAt,
    readAt: doc.readAt ?? null,
  };
}

export type DocumentRow = ReturnType<typeof documentRow>;

/** The price of reading files, from the active rate card. No price is invented: without one, reading can't run. */
export function readingPrice(files: number): { ok: true; perFile: number; credits: number; words: string } | { ok: false; words: string } {
  const price = pricing("applicant_document_reading", Math.max(1, files));
  if (!price.ok) return { ok: false, words: price.message };
  return { ok: true, perFile: price.rate, credits: files * price.rate, words: `${price.rate} credit${price.rate === 1 ? "" : "s"} per file read. Files that can't be read, sensitive files and duplicates are not charged.` };
}

export function itemView(item: BriefItem) {
  return {
    key: item.key,
    section: item.section,
    field: item.field,
    label: labelOf(item),
    fieldLabel: fieldLabel(item.field),
    value: item.value,
    detail: item.detail ?? null,
    basis: item.basis,
    basisWords: item.state === "conflict" ? "Needs clarification" : BASIS_LABELS[item.basis],
    state: item.state,
    alternatives: (item.alternatives ?? []).map((alt) => ({ value: alt.value, sources: alt.sources.map(sourceView) })),
    original: item.original ?? null,
    sources: item.sources.map(sourceView),
    at: item.at,
    note: item.note ?? null,
  };
}

function sourceView(source: BriefItem["sources"][number]) {
  return { documentId: source.documentId, version: source.version, fileName: source.fileName, quote: source.quote, page: source.page ?? null, start: source.start ?? null, end: source.end ?? null, segment: source.segment ?? null, readBy: source.readBy, gone: Boolean(source.gone) };
}

export async function briefView(ctx: QueryCtx, input: { application: Doc<"applications">; isOwner: boolean; now: number }) {
  const { application, isOwner, now } = input;
  const applicant = await ctx.db.get(application.applicantId);
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  const company = await ctx.db.get(application.companyId);
  const brief = await briefOf(ctx, application);

  // Files: everything linked to this application, and files added on the profile still being read.
  const docs = new Map<string, Doc<"applicantDocuments">>();
  const people = new Map<string, number>();
  for (const link of await linksOf(ctx, application)) {
    const doc = await ctx.db.get(link.documentId);
    if (doc && doc.companyId === application.companyId) {
      docs.set(doc._id, doc);
      if (link.person !== undefined) people.set(doc._id, link.person);
    }
  }
  for (const doc of await ctx.db.query("applicantDocuments").withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id)).take(200)) docs.set(doc._id, doc);
  const documents = [];
  const others: { role: string; name: string; fileName: string }[] = [];
  for (const doc of [...docs.values()].sort((a, b) => b.createdAt - a.createdAt)) {
    const reading = doc.status === "read" || doc.status === "needs_attention" ? await readingOf(ctx, doc._id) : null;
    if (reading && people.has(doc._id)) for (const other of reading.others) others.push({ ...other, fileName: doc.fileName });
    if (doc.status === "cancelled") continue;
    documents.push(documentRow(doc, isOwner, { people: reading?.people.length, dropped: reading?.dropped, unclear: reading?.unclear }));
  }

  const items = brief?.items ?? [];
  const roleNeed: RoleNeed | null = need ? { title: need.title, requiredAvailability: need.requiredAvailability, coverageAreas: need.coverageAreas, requiredSkills: need.requiredSkills, experience: need.experience, equipment: need.equipment } : null;
  const review = roleNeed && items.length ? roleReview(items, roleNeed) : [];
  const questions = items.length ? openQuestions(items, review, now) : [];
  const contactUsable = USABLE_CONTACT.includes(application.contact.status) && !application.contact.bouncedAt;
  const hasSensitive = documents.some((doc) => doc.status === "sensitive");
  const total = experienceTotal(items, now);
  const readCount = documents.filter((doc) => doc.status === "read" || doc.status === "needs_attention").length;
  const pending = documents.filter((doc) => doc.status === "uploaded" || doc.status === "queued" || doc.status === "reading").length;
  const firstName = (applicant?.name ?? "").trim().split(/\s+/)[0] || undefined;
  const live = items.filter((item) => item.state !== "dismissed");
  const foundEmails = [...new Set(live.filter((item) => item.section === "contact" && item.field === "email").flatMap((item) => [item.value, ...(item.alternatives ?? []).map((alt) => alt.value)]))].filter((address) => /@/.test(address));

  return {
    application: { _id: application._id, stage: application.stage, contactStatus: application.contact.status, contactUsable, contactAddress: application.contact.address ?? null, role: need ? { _id: need._id, title: need.title } : null, redacted: Boolean(application.redactedAt) },
    applicant: applicant && !applicant.redactedAt ? { name: applicant.name ?? null } : null,
    isOwner,
    documents,
    pending,
    brief: brief
      ? {
          revision: brief.revision,
          updatedAt: brief.updatedAt,
          sections: SECTIONS.map((section) => ({ section, label: SECTION_LABELS[section], items: live.filter((item) => item.section === section).map(itemView) })),
          dismissed: items.filter((item) => item.state === "dismissed").map(itemView),
          proposals: brief.proposals.map((proposal) => ({ key: proposal.key, itemKey: proposal.itemKey, label: fieldLabel(proposal.field), value: proposal.value, replaces: proposal.replaces, sources: proposal.sources.map(sourceView), at: proposal.at })),
        }
      : null,
    summary: items.length ? summaryOf(items, { files: readCount, now, questions: questions.length }) : null,
    experience: total.calculated ? { calculated: true as const, words: `${monthsWords(total.months)} across ${total.roles} listed role${total.roles === 1 ? "" : "s"} (overlaps counted once; listed, not verified)` } : { calculated: false as const, words: total.why },
    review: review.map((row) => ({ ...row, stateWords: REVIEW_LABELS[row.state] })),
    questions,
    nextActions: nextActions({ items, questions, stage: application.stage, contactUsable, hasSensitive, isOwner, hasRole: Boolean(need) }),
    followUp: questions.length ? followUpDraft({ firstName, roleTitle: need?.title, companyName: company?.name ?? "our team", questions }) : null,
    interviewQuestions: items.length ? interviewQuestions(items, review, roleNeed) : [],
    foundEmails,
    others: others.slice(0, 20),
    price: readingPrice(1),
    supported: SUPPORTED_WORDS,
  };
}

export type BriefView = Awaited<ReturnType<typeof briefView>>;
