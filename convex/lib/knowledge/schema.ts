/**
 * Company Knowledge (docs/knowledge/00-architecture.md). Four ideas stay apart on every entry:
 *  - collection: how the owner organizes it;
 *  - applicability: which services, clients, properties or areas it concerns;
 *  - access: which people and agents may retrieve it, and whether it may shape words sent outside;
 *  - publication state: draft, in review, approved, archived (and each version's own state).
 *
 * Agents use only the live approved version of an approved entry that is not held. The search index
 * (knowledgePassages) holds those versions only, and is rebuilt in the same write that changes them.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

export const ENTRY_STATUSES = ["draft", "in_review", "approved", "archived"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export const VERSION_STATES = ["draft", "in_review", "approved", "superseded", "rejected"] as const;
export type VersionState = (typeof VERSION_STATES)[number];

/** A wording preference, a client exception and an operating policy stay distinguishable. */
export const ENTRY_KINDS = ["policy", "procedure", "answer", "guidance", "exception", "reference"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Who in the company may read it. Agents never read Owner-only entries. */
export const ACCESS_LEVELS = ["everyone", "managers", "owner"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** Who may retrieve it: Company Chat and the seven agents. */
export const KNOWLEDGE_READERS = ["chat", "sales", "recruiter", "dispatch", "retention", "quality", "customer-care", "marketing"] as const;
export type KnowledgeReader = (typeof KNOWLEDGE_READERS)[number];

export const ORIGINS = ["manual", "chat", "upload", "drive", "web", "template", "legacy", "correction", "gap", "field", "suggestion", "call"] as const;
export type Origin = (typeof ORIGINS)[number];

/** Why an approved entry is paused. Set at once when its source goes away; cleared only by a person. */
export const HOLD_REASONS = ["source_deleted", "source_access_lost", "source_disconnected", "source_removed"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/**
 * After this many restarts an erasure from Company Knowledge is logged on every pass and the operations check opens
 * an incident for staff (lib/operations/detectors.ts). It keeps being retried: an erasure is never given up.
 */
export const ERASURE_REPORT_AFTER = 3;

export const SOURCE_KINDS = ["upload", "drive", "web", "call"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/**
 * Where a source stands. Each failure says something different to the owner:
 * temporary_error (try again), auth_expired (reconnect Google), deleted (the file is gone),
 * access_lost (Selestial may no longer read it), disconnected (the owner disconnected Drive),
 * removed (a person removed the source).
 */
export const SOURCE_STATUSES = ["queued", "processing", "awaiting_confirmation", "ready", "failed", "unsupported", "temporary_error", "auth_expired", "deleted", "access_lost", "disconnected", "removed"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];
/** A source in one of these has given up its extracted text. */
export const SOURCE_GONE: readonly SourceStatus[] = ["deleted", "access_lost", "disconnected", "removed"];

export const EXTRACTION_METHODS = ["text", "markdown", "csv", "docx", "xlsx", "google_doc", "google_sheet", "google_slides", "pdf_model", "image_model", "html", "transcript"] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

export const EXTRACTION_STATUSES = ["queued", "awaiting_confirmation", "extracting", "ready", "failed", "cancelled", "purged"] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const REVIEW_KINDS = ["proposal", "revision", "source_lost", "conflict", "duplicate", "gap", "policy_proposal", "correction", "suggestion", "review_due", "source_changed"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export const REVIEW_STATUSES = ["open", "resolved", "dismissed"] as const;

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────────

/** What it concerns. Every list that is set must match the work; empty lists and no lists: the whole company. */
export const appliesToValidator = v.object({
  serviceIds: v.optional(v.array(v.id("services"))),
  customerIds: v.optional(v.array(v.id("customers"))),
  propertyIds: v.optional(v.array(v.id("properties"))),
  /** Service area labels, as in Settings › Service area. */
  areas: v.optional(v.array(v.string())),
});
export type AppliesTo = typeof appliesToValidator.type;

export const authorValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("selestial") }),
  v.object({ kind: v.literal("source"), sourceId: v.id("knowledgeSources") }),
  v.object({ kind: v.literal("cleaner"), cleanerId: v.id("cleaners") }),
);

/** What a version was made from, so any answer can be traced to the words behind it. */
export const provenanceValidator = v.object({
  sourceId: v.optional(v.id("knowledgeSources")),
  extractionId: v.optional(v.id("knowledgeExtractions")),
  /** The source revision it was read from (Drive modifiedTime/version, or a content hash). */
  revision: v.optional(v.string()),
  /** For a correction or suggestion: the record it came from. */
  record: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })),
  /** The words that prompted it (an owner's correction, a cleaner's suggestion, an unanswered question). */
  quote: v.optional(v.string()),
});

export const reviewDetailValidator = v.union(
  /** A new entry waiting for approval. */
  v.object({ kind: v.literal("proposal") }),
  /** A new version of an approved entry, prepared from a changed source or an edit. */
  v.object({ kind: v.literal("revision"), version: v.number(), from: v.optional(v.literal("source")) }),
  /** The entry's source went away; keep it as Selestial-owned knowledge or archive it. */
  v.object({ kind: v.literal("source_lost"), reason: literals(HOLD_REASONS) }),
  /** Two approved entries that answer the same question differently. Never decided by date. */
  v.object({ kind: v.literal("conflict"), otherEntryId: v.id("knowledgeEntries"), note: v.string() }),
  v.object({ kind: v.literal("duplicate"), otherEntryId: v.id("knowledgeEntries") }),
  /** A question an agent could not answer reliably. */
  v.object({ kind: v.literal("gap"), question: v.string(), agents: v.array(v.string()), affects: v.array(v.object({ table: v.string(), id: v.string(), label: v.string() })), blocking: v.boolean(), occurrences: v.number(), lastAt: v.number() }),
  /** A document describes a setting that differs from the Playbook. Applied only through the Playbook's own action. */
  v.object({ kind: v.literal("policy_proposal"), target: v.string(), label: v.string(), current: v.string(), proposed: v.string(), proposedValue: v.union(v.number(), v.string()), quote: v.string(), affects: v.string() }),
  /** An owner's correction, saved as a reviewable change with its original context. */
  v.object({ kind: v.literal("correction"), original: v.string(), corrected: v.string(), context: v.string() }),
  /** A suggestion from a cleaner, Quality, Dispatch or a conversation. */
  v.object({ kind: v.literal("suggestion"), from: v.string(), text: v.string(), evidence: v.array(v.object({ table: v.string(), id: v.string(), label: v.string() })), uncertainty: v.string() }),
  /** Its review date passed, or (`expired`) its "effective until" date did and it left the index. */
  v.object({ kind: v.literal("review_due"), dueAt: v.number(), expired: v.optional(v.boolean()) }),
  /**
   * A source changed (often found by the daily re-read) and catching up needs paid work: reading a PDF or image
   * with AI, transcribing a recording, or drafting again with Selestial. Nothing paid runs until a person says go.
   */
  v.object({ kind: v.literal("source_changed"), needs: v.union(v.literal("reading"), v.literal("drafting"), v.literal("transcribing")), credits: v.number(), revision: v.string() }),
);
export type ReviewDetail = typeof reviewDetailValidator.type;

export const sectionValidator = v.object({ heading: v.string(), text: v.string() });

// ── Tables ───────────────────────────────────────────────────────────────────────────────────────

export const knowledgeTables = {
  knowledgeCollections: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    description: v.optional(v.string()),
    /** The starting collection it began as, so defaults still apply after a rename. */
    starter: v.optional(v.string()),
    order: v.number(),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_company_order", ["companyId", "order"]),

  knowledgeEntries: defineTable({
    companyId: v.id("companies"),
    collectionId: v.id("knowledgeCollections"),
    title: v.string(),
    kind: literals(ENTRY_KINDS),
    status: literals(ENTRY_STATUSES),
    access: literals(ACCESS_LEVELS),
    agents: v.array(literals(KNOWLEDGE_READERS)),
    /** May shape words sent to clients, applicants or cleaners. Never adds links or internal titles. */
    external: v.boolean(),
    appliesTo: appliesToValidator,
    effectiveFrom: v.optional(v.number()),
    effectiveUntil: v.optional(v.number()),
    /** Days between reviews; reviewDueAt follows from the last approval. */
    reviewEveryDays: v.optional(v.number()),
    reviewDueAt: v.optional(v.number()),
    /** The approved version agents use. */
    liveVersion: v.optional(v.number()),
    latestVersion: v.number(),
    /** A newer version waiting for review while the live one keeps serving. */
    pendingVersion: v.optional(v.number()),
    hold: v.optional(v.object({ reason: literals(HOLD_REASONS), at: v.number() })),
    origin: literals(ORIGINS),
    sourceId: v.optional(v.id("knowledgeSources")),
    /** Kept as Selestial-owned knowledge after its source went away. */
    detachedAt: v.optional(v.number()),
    /** "Starting point" from an industry template, until a person approves it. */
    template: v.optional(v.string()),
    /** Lowercased title and summary, for duplicate checks. */
    fingerprint: v.string(),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_collection", ["companyId", "collectionId", "updatedAt"])
    .index("by_company_source", ["companyId", "sourceId"])
    .index("by_company_fingerprint", ["companyId", "fingerprint"])
    .index("by_company_review_due", ["companyId", "reviewDueAt"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["companyId", "status"] }),

  knowledgeVersions: defineTable({
    companyId: v.id("companies"),
    entryId: v.id("knowledgeEntries"),
    version: v.number(),
    title: v.string(),
    summary: v.string(),
    /** Markdown. */
    body: v.string(),
    state: literals(VERSION_STATES),
    author: authorValidator,
    provenance: v.optional(provenanceValidator),
    /** What Selestial noticed while drafting: missing information, possible conflicts. */
    notes: v.optional(v.object({ missing: v.array(v.string()), conflicts: v.array(v.string()) })),
    note: v.optional(v.string()),
    /** Bumped on each save of a draft version, so a late chat edit never overwrites newer typing. */
    revision: v.number(),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_entry_version", ["companyId", "entryId", "version"]),

  /** Live approved versions only, cut into passages. Rebuilt in the write that changes what is live. */
  knowledgePassages: defineTable({
    companyId: v.id("companies"),
    entryId: v.id("knowledgeEntries"),
    version: v.number(),
    position: v.number(),
    text: v.string(),
    access: literals(ACCESS_LEVELS),
  })
    .index("by_company_entry", ["companyId", "entryId"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["companyId", "access"] }),

  knowledgeSources: defineTable({
    companyId: v.id("companies"),
    kind: literals(SOURCE_KINDS),
    label: v.string(),
    status: literals(SOURCE_STATUSES),
    statusNote: v.optional(v.string()),
    /** For deduplication: the Drive file id, the URL, or the uploaded content's hash. */
    key: v.string(),
    contentType: v.optional(v.string()),
    size: v.optional(v.number()),
    /** A recording's length in seconds, as the person's browser read it, for the estimate shown before the go-ahead. */
    mediaSeconds: v.optional(v.number()),
    /** The uploaded file: held while it is read, then kept only when the person chose to keep the original. */
    storageId: v.optional(v.id("_storage")),
    keepOriginal: v.boolean(),
    drive: v.optional(v.object({ fileId: v.string(), mimeType: v.string(), link: v.optional(v.string()), connectionId: v.id("googleConnections"), resourceId: v.optional(v.id("googleResources")) })),
    url: v.optional(v.string()),
    /**
     * A call whose transcript HighLevel or Quo already made, as Selestial holds it. Read from that record, never
     * copied from the provider again; the clients it involves are kept so erasing one stops the source.
     */
    call: v.optional(v.object({ table: v.union(v.literal("highlevelMessages"), v.literal("qualityComms")), id: v.string(), provider: v.union(v.literal("highlevel"), v.literal("quo")), customerIds: v.array(v.id("customers")), occurredAt: v.number() })),
    /** The last revision read: Drive version/modifiedTime/md5, or the content hash. */
    revision: v.optional(v.string()),
    modifiedAt: v.optional(v.number()),
    collectionId: v.optional(v.id("knowledgeCollections")),
    addedBy: v.id("members"),
    syncedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_status", ["companyId", "status"])
    .index("by_status_kind_updated", ["status", "kind", "updatedAt"])
    .index("by_storage", ["storageId"])
    /** Web pages and calls due a daily re-read, oldest read first; every call source, for erasing a client. */
    .index("by_company_kind_status_synced", ["companyId", "kind", "status", "syncedAt"])
    /** Every source a Drive choice or connection brought in, however old, for stopping them all. */
    .index("by_drive_resource", ["drive.resourceId"])
    .index("by_drive_connection", ["drive.connectionId"]),

  /**
   * Erasing a client or cleaner from Company Knowledge, while it runs (lib/knowledge/erase.ts). The scheduled steps
   * carry only this row's id, so the name never sits in the scheduler's arguments; the row is deleted when the last
   * page is done. A step that failed leaves the row as it was, and an hourly pass resumes it.
   */
  knowledgeErasures: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    replacement: v.string(),
    records: v.array(v.string()),
    ownWords: v.boolean(),
    phase: v.union(v.literal("calls"), v.literal("gaps"), v.literal("replies"), v.literal("uses"), v.literal("versions"), v.literal("previews")),
    cursor: v.union(v.string(), v.null()),
    /** Gap ids blanked in the gaps phase, to find the reply suggestions made from them. */
    erasedGaps: v.array(v.string()),
    /** How many times the hourly pass had to resume it. */
    resumed: v.number(),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_updated", ["updatedAt"]),

  knowledgeExtractions: defineTable({
    companyId: v.id("companies"),
    sourceId: v.id("knowledgeSources"),
    revision: v.string(),
    method: literals(EXTRACTION_METHODS),
    status: literals(EXTRACTION_STATUSES),
    /** The extracted text, kept while the source is reachable. Deleted when it goes away. */
    text: v.optional(v.string()),
    sections: v.optional(v.array(sectionValidator)),
    pages: v.optional(v.number()),
    /** A recording's length in seconds: estimated before the go-ahead, then as measured when transcribed. */
    seconds: v.optional(v.number()),
    /**
     * A transcript that came back longer than the go-ahead covered. It is never shown, searched or drafted from:
     * it waits for a go-ahead at the measured length, so ElevenLabs isn't paid twice, and is purged with the text.
     */
    heldTranscript: v.optional(v.object({ text: v.string(), seconds: v.number(), speakers: v.number(), language: v.optional(v.string()) })),
    /** Failed paid attempts. After three, Selestial stops offering to try again. */
    attempts: v.optional(v.number()),
    chars: v.optional(v.number()),
    /** Read by a model (PDF, image): shown as such, never as exact. */
    byModel: v.boolean(),
    uncertain: v.boolean(),
    warnings: v.array(v.string()),
    error: v.optional(v.string()),
    /** Credits this extraction will use once confirmed (pages read by AI). */
    credits: v.optional(v.number()),
    executionId: v.optional(v.id("aiExecutions")),
    /** Drafting entries from it: by Selestial (1 credit) or as one plain draft (free). */
    drafted: v.optional(v.union(v.literal("selestial"), v.literal("plain"))),
    draftExecutionId: v.optional(v.id("aiExecutions")),
    draftError: v.optional(v.string()),
    drafting: v.optional(v.boolean()),
    requestedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_source", ["companyId", "sourceId", "createdAt"])
    .index("by_drafting", ["drafting", "updatedAt"])
    .index("by_company_status", ["companyId", "status"]),

  knowledgeReviews: defineTable({
    companyId: v.id("companies"),
    kind: literals(REVIEW_KINDS),
    status: literals(REVIEW_STATUSES),
    /** One open item per key: a repeated gap or a repeated conflict adds to the item that is there. */
    key: v.string(),
    entryId: v.optional(v.id("knowledgeEntries")),
    sourceId: v.optional(v.id("knowledgeSources")),
    detail: reviewDetailValidator,
    /** Blocks agent work until answered (a gap that stops a reply), or improves answers. */
    priority: v.union(v.literal("blocking"), v.literal("normal"), v.literal("low")),
    /** Who may see it: an item about an Owner-only entry is the Owner's. */
    access: literals(ACCESS_LEVELS),
    createdBy: v.optional(v.id("members")),
    resolvedBy: v.optional(v.id("members")),
    resolvedAt: v.optional(v.number()),
    resolution: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status_updated", ["companyId", "status", "updatedAt"])
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_entry", ["companyId", "entryId"])
    .index("by_company_source", ["companyId", "sourceId"])
    // Continuous improvement counts gaps by agent across companies (intelligence/improvementJobs.ts); counts only.
    .index("by_kind_created", ["kind", "createdAt"]),

  /** Which approved versions supported which work. Ids and labels, never the words sent. */
  knowledgeUses: defineTable({
    companyId: v.id("companies"),
    reader: literals(KNOWLEDGE_READERS),
    /** "preview" for Test what Selestial knows; otherwise the work it supported. */
    purpose: v.string(),
    cited: v.array(v.object({ entryId: v.id("knowledgeEntries"), version: v.number() })),
    outcome: v.union(v.literal("supported"), v.literal("missing"), v.literal("conflict")),
    record: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    memberId: v.optional(v.id("members")),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_reader_at", ["companyId", "reader", "at"]),

  /**
   * Test what Selestial knows: one question and the answer a chosen reader would give. The answer is shown only
   * while every entry it rests on is still live and readable by the person looking, and is deleted after 30 days.
   */
  knowledgePreviews: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    reader: literals(KNOWLEDGE_READERS),
    question: v.string(),
    status: v.union(v.literal("answering"), v.literal("answered"), v.literal("nothing"), v.literal("failed")),
    answer: v.optional(v.string()),
    unsure: v.optional(v.boolean()),
    cited: v.array(v.object({ entryId: v.id("knowledgeEntries"), version: v.number(), title: v.string() })),
    /** Entries retrieval found, whether or not the answer used them. */
    found: v.array(v.id("knowledgeEntries")),
    playbook: v.array(v.string()),
    conflicts: v.array(v.string()),
    note: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    charged: v.number(),
    createdAt: v.number(),
  })
    .index("by_company_member_created", ["companyId", "memberId", "createdAt"])
    .index("by_created", ["createdAt"])
    /** Questions that have said "answering" too long (convex/stuckWork.ts). */
    .index("by_status", ["status", "createdAt"]),

  /** Representative questions, re-run after a source changes to catch regressions. */
  knowledgeEvalQuestions: defineTable({
    companyId: v.id("companies"),
    reader: literals(KNOWLEDGE_READERS),
    question: v.string(),
    /** Entries a good answer is expected to rest on. */
    expected: v.array(v.id("knowledgeEntries")),
    last: v.optional(v.object({ at: v.number(), cited: v.array(v.id("knowledgeEntries")), ok: v.boolean() })),
    createdBy: v.id("members"),
    createdAt: v.number(),
  }).index("by_company_reader", ["companyId", "reader"]),
};
