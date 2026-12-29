/**
 * Learning from operations (docs/learning/00-architecture.md): history imported for measurement only, decision cases
 * and their separately kept outcome evaluations, owner corrections, side-effect-free replays, evaluation runs,
 * industry guidance and offline experiment manifests.
 *
 * Nothing here is a live record. A history row never becomes a customer, a quote, a visit, a payment or a message,
 * never enters a queue, and is never counted in the business's current totals: these tables are read only by the
 * learning screens and by measurement. Company tables are listed in lib/trust/companyDeletion.ts and
 * lib/trust/exportTables.ts like every other company table.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { HISTORY_ENTITIES } from "./history";

export const IMPORT_STATUSES = ["staged", "committing", "committed", "rolling_back", "rolled_back", "withdrawn"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const CASE_ORIGINS = ["live", "history", "synthetic"] as const;
export const CORRECTION_SCOPES = ["this_customer", "company"] as const;
export const GUIDANCE_STATUSES = ["draft", "in_review", "published", "superseded", "withdrawn"] as const;
export const EVAL_RUN_STATUSES = ["recorded", "proposed", "approved", "rejected", "rolled_back"] as const;

const valueValidator = v.union(v.string(), v.number(), v.null());
const moneyValidator = v.object({ minor: v.number(), currency: v.string() });
const refValidator = v.object({ kind: v.string(), ref: v.string(), version: v.optional(v.number()) });

/** A normalized history record as stored (lib/learning/history.ts NormalizedRecord). */
const normalizedFields = {
  entity: literals(HISTORY_ENTITIES),
  source: v.string(),
  externalId: v.string(),
  /** Company-scoped identity: source, entity, external id (and the quote's revision). Unique per company. */
  key: v.string(),
  /** When it happened in the other system, and how precisely that system recorded it. */
  eventAt: v.number(),
  precision: v.union(v.literal("date"), v.literal("minute"), v.literal("second")),
  localDate: v.string(),
  money: v.optional(moneyValidator),
  fields: v.record(v.string(), valueValidator),
  refs: v.record(v.string(), v.string()),
};

export const learningTables = {
  /**
   * One history file, mapped column by column for one kind of record. It carries where it came from, why it may be
   * used, who authorized it, how long it is kept, and its withdrawal.
   */
  historyImports: defineTable({
    companyId: v.id("companies"),
    source: v.string(),
    entity: literals(HISTORY_ENTITIES),
    fileName: v.string(),
    /** The file's header, and the column each field is read from. Chosen by a person; Selestial only suggests. */
    header: v.array(v.string()),
    mapping: v.record(v.string(), v.number()),
    timezone: v.string(),
    currency: v.string(),
    dateOrder: v.union(v.literal("mdy"), v.literal("dmy"), v.null()),
    status: literals(IMPORT_STATUSES),
    /** Always review_decision: measuring this company's own decisions for this company. Never model fitting. */
    purpose: v.literal("review_decision"),
    /** The owner's statement of the company's right to use this file, as typed. */
    authority: v.string(),
    authorizedBy: v.id("members"),
    retainUntil: v.number(),
    rows: v.number(),
    /** The next staged row a batch reads; a restarted run continues here. */
    cursor: v.number(),
    written: v.number(),
    unchanged: v.number(),
    corrected: v.number(),
    skipped: v.number(),
    batches: v.number(),
    lastError: v.optional(v.string()),
    /** No `by`: the time it was to be kept ended (learning.expireImports). */
    withdrawal: v.optional(v.object({ at: v.number(), by: v.optional(v.id("members")), reason: v.string(), steps: v.array(v.object({ step: v.string(), target: v.string(), done: v.boolean(), note: v.optional(v.string()) })) })),
    createdAt: v.number(),
    updatedAt: v.number(),
    committedAt: v.optional(v.number()),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_status", ["companyId", "status"])
    .index("by_status_retain", ["status", "retainUntil"]),

  /** The mapped cells of one staged row. Columns that were not mapped are never stored. */
  historyRows: defineTable({
    companyId: v.id("companies"),
    importId: v.id("historyImports"),
    index: v.number(),
    cells: v.array(v.string()),
  }).index("by_company_import_index", ["companyId", "importId", "index"]),

  /** A history record, kept apart from every live table. A later file with the same key corrects it. */
  historyRecords: defineTable({
    companyId: v.id("companies"),
    ...normalizedFields,
    importId: v.id("historyImports"),
    revision: v.number(),
    /** What this record was before the import that last changed it, so that import can be rolled back. */
    prior: v.optional(v.object({ importId: v.id("historyImports"), revision: v.number(), ...normalizedFields })),
    priorImportId: v.optional(v.id("historyImports")),
    /** When Selestial received it (eventAt is when it happened). */
    ingestedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_import", ["companyId", "importId"])
    .index("by_company_prior", ["companyId", "priorImportId"])
    .index("by_company_entity_event", ["companyId", "entity", "eventAt"]),

  /**
   * One decision as it stood at its as-of time: what was known, which versions, what was allowed and what the
   * production rules chose. Outcomes are never written here: they are in learningEvaluations.
   */
  learningCases: defineTable({
    companyId: v.id("companies"),
    workflow: v.string(),
    origin: literals(CASE_ORIGINS),
    /** Names the case, so capturing twice keeps one. */
    key: v.string(),
    asOf: v.number(),
    label: v.string(),
    subjects: v.array(v.object({ table: v.string(), id: v.string() })),
    sourceVersions: v.array(refValidator),
    /** The frozen input a policy reads (lib/learning/quoteFollowUp.ts QuoteSnapshot). Holds no address or phone. */
    snapshot: v.any(),
    allowedActions: v.array(v.string()),
    proposed: v.object({ policy: v.string(), action: v.string(), reasonCodes: v.array(v.string()), draft: v.optional(v.string()), evidence: v.array(refValidator) }),
    /** Where the reconstruction could not be exact (for example permissions read today, not at the time). */
    flags: v.array(v.string()),
    historyImportId: v.optional(v.id("historyImports")),
    capturedBy: v.optional(v.id("members")),
    createdAt: v.number(),
  })
    .index("by_company_workflow_asof", ["companyId", "workflow", "asOf"])
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_import", ["companyId", "historyImportId"]),

  /** What a case's decision came to, evaluated after its window. Kept apart so a policy can never read it. */
  learningEvaluations: defineTable({
    companyId: v.id("companies"),
    caseId: v.id("learningCases"),
    windowEndsAt: v.number(),
    category: v.string(),
    finalEvidence: v.array(refValidator),
    attribution: v.union(v.literal("direct"), v.literal("associated"), v.literal("none")),
    costMicros: v.number(),
    flags: v.array(v.string()),
    evaluatedAt: v.number(),
  }).index("by_company_case", ["companyId", "caseId"]),

  /**
   * An owner's correction of one decision: the change, its scope and its evidence. It becomes an entry in Company
   * Knowledge › Needs review; approving it there is what changes anything.
   */
  learningCorrections: defineTable({
    companyId: v.id("companies"),
    caseId: v.id("learningCases"),
    scope: literals(CORRECTION_SCOPES),
    expectedAction: v.string(),
    change: v.string(),
    evidence: v.array(refValidator),
    entryId: v.optional(v.id("knowledgeEntries")),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_case", ["companyId", "caseId"])
    .index("by_company_created", ["companyId", "createdAt"]),

  /** A replay of one case through the baseline and the candidate. Nothing was sent, queued or charged. */
  learningReplays: defineTable({
    companyId: v.id("companies"),
    caseId: v.id("learningCases"),
    results: v.array(v.object({ policy: v.string(), version: v.string(), action: v.string(), reasonCodes: v.array(v.string()), draft: v.optional(v.string()), evidence: v.array(refValidator), routed: v.string() })),
    sideEffects: v.object({ sent: v.number(), queued: v.number(), charged: v.number() }),
    by: v.id("members"),
    at: v.number(),
  }).index("by_company_case", ["companyId", "caseId"]),

  // ── Platform records: no company's rows ──────────────────────────────────────────────────────────

  /** One run of the evaluation harness on the synthetic suite, and the decision staff made on it. */
  learningEvalRuns: defineTable({
    workflow: v.string(),
    harnessVersion: v.string(),
    fixtureVersion: v.string(),
    baseline: v.string(),
    candidate: v.string(),
    split: v.string(),
    /** lib/learning/harness.ts Comparison, as computed. Synthetic records only. */
    report: v.any(),
    status: literals(EVAL_RUN_STATUSES),
    note: v.optional(v.string()),
    ranBy: v.id("staff"),
    decidedBy: v.optional(v.id("staff")),
    decidedAt: v.optional(v.number()),
    /** Offline work is Selestial's own cost; it is never billed to a company. */
    offlineCostMicros: v.number(),
    createdAt: v.number(),
  })
    .index("by_workflow_created", ["workflow", "createdAt"])
    .index("by_workflow_status", ["workflow", "status"]),

  /**
   * Selestial's industry guidance: versioned, attributable, wording only. It never grants a price, a discount, an
   * authority or availability, and a company's own approved knowledge always wins over it.
   */
  industryGuidance: defineTable({
    key: v.string(),
    version: v.number(),
    title: v.string(),
    text: v.string(),
    topic: v.string(),
    status: literals(GUIDANCE_STATUSES),
    /** Who wrote it and on what basis: original Selestial writing, licensed text, or independently cleared. */
    attribution: v.object({ origin: v.union(v.literal("original_guidance"), v.literal("licensed_guidance"), v.literal("independently_cleared")), note: v.string() }),
    synthetic: v.boolean(),
    author: v.id("staff"),
    reviewer: v.optional(v.id("staff")),
    publishedAt: v.optional(v.number()),
    supersededBy: v.optional(v.number()),
    withdrawnAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key_version", ["key", "version"])
    .index("by_status", ["status"]),

  /** An offline experiment's manifest: dataset, eligibility, features, window, code, model, metrics. Synthetic only. */
  learningDatasets: defineTable({
    key: v.string(),
    kind: v.union(v.literal("labor_estimate"), v.literal("reply_classifier_validation")),
    manifest: v.any(),
    /** Production inference is off for every experiment; promotion needs an authorized holdout and a release decision. */
    status: v.union(v.literal("experiment"), v.literal("retired")),
    sourceKeys: v.array(v.string()),
    createdBy: v.id("staff"),
    createdAt: v.number(),
    retiredAt: v.optional(v.number()),
  }).index("by_key", ["key"]),
};
