/**
 * Applicant Brief (docs/recruiter/12-applicant-brief.md): the files an owner adds about applicants, what
 * Selestial read from each, and the brief kept for each application.
 *
 * Restricted applicant records. Nothing here is company knowledge: no table here is indexed for search,
 * offered to Sales, Marketing or customer-facing answers, or readable by anyone below a Manager.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const DOCUMENT_TYPES = ["resume", "application", "interview_notes", "certificate", "recruiting_email", "job_board_export", "reference_letter", "other"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const SENSITIVE_KINDS = ["tax", "identity", "medical", "background_check", "financial", "other"] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

/** The only formats read. Each has its own path in convex/applicantReading.ts and is tested. */
export const FORMATS = ["pdf", "docx", "txt", "jpg", "png"] as const;
export type Format = (typeof FORMATS)[number];

/**
 * uploaded: stored, nothing read yet. queued: waiting to be read. reading: being read now.
 * read: read, every kept detail matched to the text. needs_attention: read in part (poor scan, details
 * left out) or a step failed that can be tried again. unreadable: nothing could be read (empty, encrypted,
 * corrupted). unsupported: not a format Selestial reads. sensitive: kept for the Owner, not analyzed.
 * cancelled: removed before it was read. removed: taken off the applicant by a person; findings that
 * relied on it are marked.
 */
export const DOCUMENT_STATUSES = ["uploaded", "queued", "reading", "read", "needs_attention", "unreadable", "unsupported", "sensitive", "cancelled", "removed"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const SETTLED_STATUSES: readonly DocumentStatus[] = ["read", "needs_attention", "unreadable", "unsupported", "sensitive", "cancelled", "removed"];

export const SECTIONS = ["contact", "experience", "cleaning", "skills", "availability", "service_area"] as const;
export type Section = (typeof SECTIONS)[number];

/** The fields a reading may produce, per section. Anything else is refused, including every protected characteristic. */
export const FIELDS: Record<Section, readonly string[]> = {
  contact: ["name", "email", "phone", "location"],
  experience: ["role"],
  cleaning: ["residential", "commercial", "office", "short_term_rental", "move_out", "post_construction", "other"],
  skills: ["equipment", "training", "certificate", "skill", "language"],
  availability: ["statement"],
  service_area: ["area", "travel"],
};

export const BASES = ["applicant_stated", "interview_recorded", "owner_confirmed", "owner_entered"] as const;
export type Basis = (typeof BASES)[number];

export const OTHER_ROLES = ["reference", "employer", "recruiter", "emergency_contact", "other"] as const;

const experienceDetail = v.object({ employer: v.optional(v.string()), title: v.optional(v.string()), start: v.optional(v.string()), end: v.optional(v.string()) });

/** One fact as read and checked: the quote is in the stored text, and start/end/page were found by Selestial. */
export const readFactValidator = v.object({
  section: literals(SECTIONS),
  field: v.string(),
  value: v.string(),
  quote: v.string(),
  page: v.optional(v.number()),
  start: v.optional(v.number()),
  end: v.optional(v.number()),
  segment: v.optional(v.number()),
  basis: v.union(v.literal("applicant_stated"), v.literal("interview_recorded")),
  detail: v.optional(experienceDetail),
});

export const sourceValidator = v.object({
  documentId: v.id("applicantDocuments"),
  version: v.number(),
  fileName: v.string(),
  quote: v.string(),
  page: v.optional(v.number()),
  start: v.optional(v.number()),
  end: v.optional(v.number()),
  segment: v.optional(v.number()),
  /** text: matched against the file's own text. transcription: matched against Selestial's reading of a PDF or photo. */
  readBy: v.union(v.literal("text"), v.literal("transcription")),
  /** The document was removed or redacted after this was found. */
  gone: v.optional(v.boolean()),
});

const valueWithSources = v.object({ value: v.string(), sources: v.array(sourceValidator), basis: v.optional(literals(BASES)) });

export const briefItemValidator = v.object({
  key: v.string(),
  section: literals(SECTIONS),
  field: v.string(),
  value: v.string(),
  basis: literals(BASES),
  sources: v.array(sourceValidator),
  detail: v.optional(experienceDetail),
  /** current, or conflict (sources disagree; `alternatives` keeps each), or dismissed (a person said it is wrong; kept so it isn't found again). */
  state: v.union(v.literal("current"), v.literal("conflict"), v.literal("dismissed")),
  alternatives: v.optional(v.array(valueWithSources)),
  /** What was first read, before a person changed it. */
  original: v.optional(v.string()),
  /** Values from newer files a person already kept this item over; not proposed again. */
  declined: v.optional(v.array(v.string())),
  by: v.optional(v.id("members")),
  at: v.number(),
  note: v.optional(v.string()),
});

export const proposalValidator = v.object({
  key: v.string(),
  itemKey: v.string(),
  section: literals(SECTIONS),
  field: v.string(),
  value: v.string(),
  sources: v.array(sourceValidator),
  /** The confirmed value it would replace. */
  replaces: v.string(),
  at: v.number(),
});

const identityValidator = v.object({ name: v.optional(v.string()), email: v.optional(v.string()), phone: v.optional(v.string()) });

export const groupValidator = v.object({
  key: v.string(),
  /** Each piece is one person in one document. */
  units: v.array(v.object({ documentId: v.id("applicantDocuments"), person: v.number() })),
  identity: identityValidator,
  match: v.object({
    kind: v.union(v.literal("existing"), v.literal("new"), v.literal("possible")),
    applicantId: v.optional(v.id("applicants")),
    applicationId: v.optional(v.id("applications")),
    evidence: v.array(v.string()),
  }),
  /** create: a new applicant. attach: add to this application. hold: leave unresolved in the import. */
  decision: v.union(v.literal("create"), v.literal("attach"), v.literal("hold")),
  attachTo: v.optional(v.id("applications")),
  /** Another group that names the same person by name alone. Never joined without a person. */
  sameNameAs: v.optional(v.array(v.string())),
  /** The applicant's details in it disagree with the profile it was uploaded to. */
  mismatch: v.optional(v.string()),
  appliedTo: v.optional(v.id("applications")),
});

export const applicantBriefTables = {
  /** One batch of files a person added: from the Applicants directory, an applicant's profile, Chat or Drive. */
  applicantImports: defineTable({
    companyId: v.id("companies"),
    createdBy: v.id("members"),
    origin: v.union(v.literal("directory"), v.literal("profile"), v.literal("chat")),
    /** The profile the files were added to. */
    applicationId: v.optional(v.id("applications")),
    /** The role the files are reviewed against, for new applicants. */
    needId: v.optional(v.id("hiringNeeds")),
    /** open: adding files. reading: being read. review: waiting for a person. applied: done. discarded: dropped. */
    status: v.union(v.literal("open"), v.literal("reading"), v.literal("review"), v.literal("applied"), v.literal("discarded")),
    groups: v.array(groupValidator),
    problem: v.optional(v.string()),
    /** Files picked in Google Drive that are still being fetched, each by its Google job. Gone from here once it is a document. */
    driveFiles: v.optional(v.array(v.object({ fileId: v.string(), name: v.string(), jobId: v.id("googleJobs"), by: v.id("members") }))),
    clientKey: v.string(),
    conversationId: v.optional(v.id("conversations")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_application", ["companyId", "applicationId", "updatedAt"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /** One file. Stored privately; having it says nothing about whether it is genuine. */
  applicantDocuments: defineTable({
    companyId: v.id("companies"),
    importId: v.id("applicantImports"),
    applicationId: v.optional(v.id("applications")),
    origin: v.union(
      v.object({ kind: v.literal("upload") }),
      v.object({ kind: v.literal("applicant"), attachmentId: v.id("applicantAttachments") }),
      v.object({ kind: v.literal("drive"), fileId: v.string(), modifiedTime: v.optional(v.string()), webViewLink: v.optional(v.string()) }),
      v.object({ kind: v.literal("chat"), conversationId: v.optional(v.id("conversations")) }),
    ),
    /** Absent once the file was deleted (removed, or the applicant's details were removed). */
    storageId: v.optional(v.id("_storage")),
    fileName: v.string(),
    /** From the file's own bytes. Absent: not one Selestial reads. */
    format: v.optional(literals(FORMATS)),
    size: v.number(),
    sha256: v.string(),
    clientKey: v.string(),
    status: literals(DOCUMENT_STATUSES),
    /** Plain words for the state: what went wrong, what was left out. */
    note: v.optional(v.string()),
    docType: v.optional(literals(DOCUMENT_TYPES)),
    sensitive: v.optional(literals(SENSITIVE_KINDS)),
    legibility: v.optional(v.union(v.literal("clear"), v.literal("partial"), v.literal("poor"))),
    /** For one applicant's file with the same name as an earlier one: its version number, and the one it replaces. */
    version: v.number(),
    replaces: v.optional(v.id("applicantDocuments")),
    current: v.boolean(),
    /** Read from an identical file already read; nothing was sent or charged. */
    sameAs: v.optional(v.id("applicantDocuments")),
    /** The malware check's verdict (lib/recruiter/fileScan.ts). Absent: not checked, because no scanner is set up. */
    scan: v.optional(v.object({ state: v.union(v.literal("clean"), v.literal("infected")), engine: v.optional(v.string()), threats: v.optional(v.array(v.string())), at: v.number() })),
    attempts: v.number(),
    executionId: v.optional(v.id("aiExecutions")),
    readingSince: v.optional(v.number()),
    uploadedBy: v.id("members"),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id("members")),
  })
    .index("by_import", ["importId", "createdAt"])
    .index("by_company_application", ["companyId", "applicationId", "createdAt"])
    .index("by_company_sha", ["companyId", "sha256"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_status_since", ["status", "readingSince"])
    // So a file kept here is never deleted through another link (lib/uploads.ts).
    .index("by_storage", ["storageId"]),

  /** What was read from one file: its text (by page where it has pages) and the checked facts about each person in it. */
  applicantDocumentReadings: defineTable({
    companyId: v.id("companies"),
    documentId: v.id("applicantDocuments"),
    method: v.union(v.literal("text"), v.literal("transcription")),
    segments: v.array(v.object({ page: v.optional(v.number()), text: v.string() })),
    people: v.array(v.object({ facts: v.array(readFactValidator) })),
    /** Other people the file names (references, employers, recruiters, emergency contacts). Names and roles only; never the applicant. */
    others: v.array(v.object({ role: literals(OTHER_ROLES), name: v.string() })),
    unclear: v.array(v.string()),
    dropped: v.number(),
    readAt: v.number(),
  })
    .index("by_document", ["documentId"])
    .index("by_company", ["companyId", "readAt"]),

  /**
   * Which file feeds which applicant's brief, and which person in it is them. A file can describe several
   * applicants (a job board export) and an applicant can have many files. `person` absent: the file is kept
   * with the applicant but nothing in it feeds the brief (sensitive, unreadable, unsupported).
   */
  applicantDocumentLinks: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    documentId: v.id("applicantDocuments"),
    person: v.optional(v.number()),
    linkedBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_application", ["companyId", "applicationId"])
    .index("by_document", ["documentId"]),

  /** One application's brief. Both the screen and Chat change this record and nothing else. */
  applicantBriefs: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    items: v.array(briefItemValidator),
    /** Updates from newer files that disagree with what a person confirmed. Applied only when a person accepts. */
    proposals: v.array(proposalValidator),
    revision: v.number(),
    builtAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_application", ["companyId", "applicationId"]),

  /** Every change to a brief: what it was, what it became, who or what changed it, and when. */
  applicantBriefChanges: defineTable({
    companyId: v.id("companies"),
    applicationId: v.id("applications"),
    itemKey: v.string(),
    label: v.string(),
    before: v.optional(v.string()),
    after: v.optional(v.string()),
    kind: v.union(v.literal("read"), v.literal("corrected"), v.literal("confirmed"), v.literal("added"), v.literal("dismissed"), v.literal("conflict"), v.literal("accepted_update"), v.literal("kept_value"), v.literal("source_removed")),
    via: v.union(v.literal("screen"), v.literal("chat"), v.literal("upload")),
    by: v.optional(v.id("members")),
    fileName: v.optional(v.string()),
    at: v.number(),
  }).index("by_company_application_at", ["companyId", "applicationId", "at"]),
};
