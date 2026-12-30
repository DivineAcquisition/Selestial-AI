/**
 * The AI layer's record: what every model call used, the platform's model settings, Creative Studio's
 * assets and generation jobs, generation allowances, and the company knowledge search index.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { CAPABILITIES, PROVIDERS } from "./registry";

export const capabilityValidator = literals(CAPABILITIES);
export const providerValidator = literals(PROVIDERS);

export const FEATURES = ["chat", "recruiter_mail", "photo_review", "video_review", "image_generate", "image_edit", "video_generate", "embed", "document_search", "receipt_read", "agent_work", "setup_read", "knowledge_read", "speech_generate", "ad_render"] as const;
export type Feature = (typeof FEATURES)[number];
export const featureValidator = literals(FEATURES);

export const EVALUATIONS = ["not_evaluated", "evaluating", "approved", "rejected"] as const;
export const evaluationValidator = literals(EVALUATIONS);

/** "waiting": part of an approved creative set whose credits aren't all held yet, or that needs another part first. Nothing has been sent. */
export const JOB_STATES = ["waiting", "queued", "running", "completed", "failed", "uncertain", "cancel_requested", "cancelled"] as const;
export type JobState = (typeof JOB_STATES)[number];
export const jobStateValidator = literals(JOB_STATES);

export const ASSET_ORIGINS = ["original", "composed", "generated"] as const;
export const assetOriginValidator = literals(ASSET_ORIGINS);

export const JOB_KINDS = ["image_generate", "image_edit", "video_generate", "speech_generate", "ad_render"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/**
 * What a job may have cost Selestial, kept apart from what the customer was charged.
 *   none        nothing was sent, or it is confirmed that nothing is billed
 *   unresolved  sent, and whether it billed isn't known yet. Never read as zero.
 *   estimated   finished: billed at the estimate or the published price
 *   measured    read from the provider's own record
 *   refunded    the provider confirmed it failed, was refused or was canceled in the queue
 */
export const COST_STATES = ["none", "unresolved", "estimated", "measured", "refunded"] as const;
export type CostState = (typeof COST_STATES)[number];
export const jobCostValidator = v.object({
  state: literals(COST_STATES),
  /** What it was expected to cost when approved, and at the regular price without any promotion. Null: not known. */
  estimateMicros: v.union(v.number(), v.null()),
  regularMicros: v.union(v.number(), v.null()),
  /** What it did cost, once known. */
  micros: v.optional(v.union(v.number(), v.null())),
  at: v.number(),
  /** The adapter's version, and a fingerprint of the exact request the estimate was for. */
  config: v.optional(v.string()),
  fingerprint: v.optional(v.string()),
  note: v.optional(v.string()),
});
export type JobCost = typeof jobCostValidator.type;

export const aiTables = {
  /** One row per model call (or per media job), with the provider's own usage kept as it came. */
  aiUsage: defineTable({
    companyId: v.id("companies"),
    memberId: v.optional(v.id("members")),
    feature: featureValidator,
    capability: capabilityValidator,
    provider: v.string(),
    model: v.string(),
    runId: v.optional(v.id("chatRuns")),
    jobId: v.optional(v.id("mediaJobs")),
    units: v.object({
      inputTokens: v.optional(v.number()),
      outputTokens: v.optional(v.number()),
      cacheReadTokens: v.optional(v.number()),
      /** Tokens written to the prompt cache, priced above plain input. Absent on rows recorded before December 16, 2026. */
      cacheWriteTokens: v.optional(v.number()),
      images: v.optional(v.number()),
      videoSeconds: v.optional(v.number()),
      audioSeconds: v.optional(v.number()),
      characters: v.optional(v.number()),
      renderSeconds: v.optional(v.number()),
      resolution: v.optional(v.string()),
    }),
    /** From published rates; null when a rate is unknown. Never invented. */
    estimatedMicros: v.union(v.number(), v.null()),
    /** From the provider's own report of cost, when it gives one. */
    reconciledMicros: v.optional(v.number()),
    /** The provider's usage object, trimmed, for reconciliation. */
    raw: v.optional(v.string()),
    outcome: v.union(v.literal("ok"), v.literal("error"), v.literal("uncertain")),
    errorKind: v.optional(v.string()),
    /** For an agent's own model calls (lib/ai/meter.ts): which agent, which piece of work, and the credit charge it belongs to. */
    agent: v.optional(v.string()),
    task: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    /** Live or sandbox billing, when the work was billed: costs are never compared across the two. */
    env: v.optional(v.union(v.literal("sandbox"), v.literal("production"))),
    /** The provider's request id, so a cost can be matched to the provider's own records. */
    requestId: v.optional(v.string()),
    /** Which published rates estimatedMicros used (lib/ai/registry.ts), so a later rate change never rewrites it. */
    rateVersion: v.optional(v.string()),
    /** The routing rule and the tiers taken (lib/ai/routing.ts), so a first pass and its escalation read as one task. */
    route: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_feature_at", ["companyId", "feature", "at"]),

  /** Platform administrators' settings per capability. No row means the registry's default. */
  aiSettings: defineTable({
    capability: capabilityValidator,
    enabled: v.boolean(),
    evaluation: evaluationValidator,
    note: v.optional(v.string()),
    updatedBy: v.id("staff"),
    updatedAt: v.number(),
  }).index("by_capability", ["capability"]),

  /** Staff's switch for one model a person may choose in chat (lib/ai/chatModels.ts). No row: on. */
  chatModelSettings: defineTable({
    key: v.string(),
    enabled: v.boolean(),
    updatedBy: v.id("staff"),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /**
   * One file in Creative Studio. The bytes behind `storageId` are never changed: a composition or a
   * generation is a new asset that points at its sources.
   */
  mediaAssets: defineTable({
    companyId: v.id("companies"),
    kind: v.union(v.literal("image"), v.literal("video"), v.literal("logo"), v.literal("audio")),
    origin: assetOriginValidator,
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
    label: v.string(),
    /** For a real job photo: the evidence it came from. The photo is the evidence's own bytes. */
    evidenceId: v.optional(v.id("evidence")),
    jobId: v.optional(v.id("jobs")),
    /** Assets this one was made from. */
    sources: v.optional(v.array(v.id("mediaAssets"))),
    /** A composition's layout, as data, so it can be checked and made again. */
    layout: v.optional(v.string()),
    /** A generation's job, provider, model and prompt. */
    generation: v.optional(v.object({ jobId: v.id("mediaJobs"), provider: v.string(), model: v.string(), prompt: v.string(), revisedPrompt: v.optional(v.string()), provenance: v.string() })),
    /** Made with AI in another tool and brought in: which tool, and the rights the person says they have. Never real work. */
    imported: v.optional(v.object({ tool: v.string(), rights: v.string(), by: v.id("members"), at: v.number() })),
    /** A file made for one ad of a creative set (convex/marketingCreativeSets.ts): exactly which revision, size and card. */
    creative: v.optional(v.object({ setId: v.id("marketingCreativeSets"), itemId: v.id("marketingCreativeItems"), revisionId: v.id("marketingCreativeRevisions"), size: v.string(), card: v.optional(v.number()) })),
    /** Permission to use a real job photo or footage in marketing. Required before it can be composed. */
    marketingPermission: v.optional(v.object({ by: v.id("members"), at: v.number(), note: v.string() })),
    /** Chosen for a campaign draft. Selecting is explicit and recorded. */
    selectedFor: v.optional(v.array(v.object({ artifactId: v.id("chatArtifacts"), by: v.id("members"), at: v.number() }))),
    /** A piece made for an ad in a creative set (a shot, a voice), not something to use on its own: left out of the library. */
    component: v.optional(v.boolean()),
    /** A finished ad from a creative set: which one, which version of it and which shape. `code` names it in links and ad names. */
    ad: v.optional(v.object({ setId: v.id("creativeSets"), itemId: v.id("creativeItems"), version: v.number(), ratio: v.string(), code: v.string(), slide: v.optional(v.number()), width: v.number(), height: v.number(), durationMs: v.number() })),
    /** Captions for a video, as WebVTT. */
    captions: v.optional(v.string()),
    /** Words with their timing, for a voice. */
    timing: v.optional(v.object({ durationMs: v.number(), captions: v.array(v.object({ startMs: v.number(), endMs: v.number(), text: v.string() })) })),
    /** Someone who appears in it agreed in writing to be in ads. Required before their video is a presenter ad. */
    appearance: v.optional(v.object({ by: v.id("members"), at: v.number(), note: v.string() })),
    createdBy: v.optional(v.id("members")),
    archivedAt: v.optional(v.number()),
    /** An Owner's or Manager's decision that it may be used in ads and posts (Marketing). Generated media stays labelled generated. */
    adApproval: v.optional(v.object({ state: v.union(v.literal("approved"), v.literal("not_for_ads")), by: v.id("members"), at: v.number(), note: v.optional(v.string()) })),
    createdAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_evidence", ["companyId", "evidenceId"])
    .index("by_company_item", ["companyId", "ad.itemId"])
    .index("by_company_code", ["companyId", "ad.code"])
    .index("by_storage", ["storageId"]),

  /** A generation that runs on a provider. Durable: it survives refreshes, restarts and closed tabs. */
  mediaJobs: defineTable({
    companyId: v.id("companies"),
    requestedBy: v.id("members"),
    /** The credits held for this generation (convex/lib/billing). */
    executionId: v.optional(v.id("aiExecutions")),
    kind: literals(JOB_KINDS),
    capability: capabilityValidator,
    provider: v.string(),
    model: v.string(),
    prompt: v.string(),
    promptVersion: v.number(),
    /** One per press, so a double press or a repeated request finds this job. */
    requestKey: v.optional(v.string()),
    sources: v.array(v.id("mediaAssets")),
    params: v.string(),
    state: jobStateValidator,
    /** The provider's id for the request, saved before polling, so a job is reconciled and never sent twice. */
    providerRef: v.optional(v.string()),
    attempts: v.number(),
    /** What was set aside from the month's allowance, and whether it has been settled. */
    reserved: v.object({ images: v.number(), videos: v.number() }),
    settled: v.boolean(),
    outputs: v.array(v.id("mediaAssets")),
    /** Plain words for a person; never a provider's raw response. */
    error: v.optional(v.string()),
    errorKind: v.optional(v.string()),
    /** Set when a person asks to stop. The provider may still finish and bill; the job says so. */
    cancelRequestedAt: v.optional(v.number()),
    /** The month its allowance was set aside in. Older rows: the month the job was made. */
    allowanceMonth: v.optional(v.string()),
    /** Part of an approved creative set: the quote it was approved in, and the ads it is for. Its ads' charges stand for it; it has none of its own. */
    set: v.optional(v.object({ setId: v.id("creativeSets"), quoteId: v.id("creativeQuotes"), itemIds: v.array(v.id("creativeItems")), step: v.string(), after: v.array(v.id("mediaJobs")) })),
    /**
     * The exact request to a premium provider and the key it is always sent under, both saved before anything is sent, so
     * a lost answer is asked about again with the same words and never paid for twice.
     */
    request: v.optional(
      v.object({
        endpoint: v.string(),
        body: v.string(),
        key: v.string(),
        webhook: v.union(v.string(), v.null()),
        attempts: v.number(),
        /** "unknown": sent at least once with no readable answer. */
        sent: v.union(v.literal("no"), v.literal("unknown"), v.literal("accepted"), v.literal("refused")),
        correlationId: v.optional(v.string()),
        acceptedAt: v.optional(v.number()),
        expiresAt: v.optional(v.number()),
        polls: v.number(),
        imports: v.number(),
      }),
    ),
    /** The most this request may cost at the provider for the quote it was approved in, in millionths of a dollar. */
    ceilingMicros: v.optional(v.number()),
    cost: v.optional(jobCostValidator),
    /** What the monthly AI ceiling set aside for this request (lib/aiBudget/ledger.ts). A repeat under the same key uses it again. */
    spendId: v.optional(v.id("aiSpendAttempts")),
    /** Taken up by code that asks the monthly AI ceiling before it sends, so the ledger knows its cost and the count of earlier work leaves it out. */
    underCeiling: v.optional(v.boolean()),
    usageId: v.optional(v.id("aiUsage")),
    heartbeatAt: v.number(),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_request", ["companyId", "requestKey"])
    .index("by_state_heartbeat", ["state", "heartbeatAt"])
    .index("by_quote", ["set.quoteId"])
    .index("by_provider_ref", ["providerRef"])
    .index("by_cost_state", ["cost.state", "createdAt"]),

  /** Generations used and set aside per company per month. Changed only in mutations, so it is never oversold. */
  mediaAllowances: defineTable({
    companyId: v.id("companies"),
    month: v.string(),
    imagesUsed: v.number(),
    imagesReserved: v.number(),
    videosUsed: v.number(),
    videosReserved: v.number(),
  }).index("by_company_month", ["companyId", "month"]),

  /**
   * Passages for company knowledge search. `audience` is who may find it: "company:<company id>" for
   * confirmed company knowledge, "member:<member id>" for a member's own drafts (a member belongs to one
   * company). Search filters on it before anything is read, and the source is read again before a
   * passage is shown.
   */
  knowledgeChunks: defineTable({
    companyId: v.id("companies"),
    audience: v.string(),
    source: v.union(v.object({ kind: v.literal("knowledge"), id: v.id("companyKnowledge") }), v.object({ kind: v.literal("artifact"), id: v.id("chatArtifacts"), version: v.number() })),
    sourceKey: v.string(),
    position: v.number(),
    text: v.string(),
    embedding: v.array(v.float64()),
    model: v.string(),
    createdAt: v.number(),
  })
    .index("by_company_source", ["companyId", "sourceKey"])
    .vectorIndex("by_embedding", { vectorField: "embedding", dimensions: 1536, filterFields: ["companyId", "audience"] }),
};
