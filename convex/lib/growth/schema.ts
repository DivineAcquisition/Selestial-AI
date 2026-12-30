/**
 * Growth: Selestial's OWN customer acquisition and growth records (docs/growth/00-architecture.md).
 *
 * Kept apart from every tenant table. Nothing here belongs to a cleaning company's customers, applicants or
 * cleaners, and nothing here is charged to a company's messaging balance. A prospect (convex/lib/prospects/schema.ts)
 * is the commercial opportunity with its primary contact; `growthContacts` are the other people at that company; a
 * customer account is a `companies` row, reached only through a verified association (prospects.accountCompanyId).
 *
 *   growthContacts          stakeholders at a prospect company (the primary contact stays on the prospect row)
 *   growthConsentEvents     evidence for every consent change: source, channel, who, when
 *   growthSuppressions      addresses that must never be messaged again on a channel, whatever record holds them
 *   growthConversations     one thread per prospect: owner, unread, takeover, email reply key
 *   growthMessages          SMS, email and internal notes on a thread, with delivery state, cost and references
 *   growthKnowledge         approved product facts, offers, answers and links: the only things AI may state
 *   growthSettings          singleton: sender identity, windows, limits, budgets, global stop, automation mode
 *   growthJourneys          editable journeys (draft definition) with a published version pointer
 *   growthJourneyVersions   immutable published definitions
 *   growthEnrollments       one per prospect per journey per mode, with a lease for the worker
 *   growthStepRuns          one per enrollment step, with a stable idempotency key and visible outcome
 *   growthAiRuns            what the AI decided, the rules it was checked against, references, usage and cost
 *   growthImports           a reviewed CSV import: mapping, counts, state
 *   growthImportRows        each imported row: values, validation, duplicate match, outcome
 *   growthScopes            the Setup & Migration Plan attached to an opportunity, versioned, with review history
 *   growthCampaigns         campaigns across Meta, Loom, Facebook groups, referrals and manual sources
 *   growthSpend             acquisition spend entered by staff or read from a connected source
 *   growthMrrChanges        each change in a company's recurring monthly price, classified (new, expansion, …)
 *   growthEvents            durable lifecycle events with stable keys and links to authoritative records
 *   growthAudit             meaningful staff actions (merges, exports, sender changes, publication, overrides)
 *   growthDataRights        one person's Growth and Partner data exported or erased at their request
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const CHANNELS = ["sms", "email"] as const;
export const channelValidator = v.union(v.literal("sms"), v.literal("email"));
export const consentStateValidator = v.union(v.literal("unknown"), v.literal("granted"), v.literal("revoked"));

export const SOURCE_CHANNELS = ["meta", "loom", "facebook_group", "referral", "direct_outreach", "website", "booking", "import", "other"] as const;
export type SourceChannel = (typeof SOURCE_CHANNELS)[number];
export const sourceValidator = v.object({
  channel: literals(SOURCE_CHANNELS),
  detail: v.optional(v.string()),
  campaignId: v.optional(v.id("growthCampaigns")),
  referrer: v.optional(v.string()),
  at: v.number(),
});

export const CONSENT_SOURCES = ["form_opt_in", "verbal", "written", "inbound_message", "reply_stop", "staff", "import_claim", "provider_block", "unsubscribe_link", "bounce"] as const;

export const LEVELS = ["high", "medium", "low", "unknown"] as const;
const dimension = v.object({ level: literals(LEVELS), reasons: v.array(v.string()) });
export const triageValidator = v.object({ fit: dimension, need: dimension, complexity: dimension, readiness: dimension, focus: v.union(v.string(), v.null()), missing: v.array(v.string()), version: v.string(), at: v.number() });

export const profileValidator = v.object({
  currentSoftware: v.optional(v.string()),
  teamSize: v.optional(v.number()),
  services: v.optional(v.array(v.string())),
  bottleneck: v.optional(v.string()),
  decisionMaker: v.optional(v.union(v.literal("yes"), v.literal("shared"), v.literal("no"))),
  timeline: v.optional(v.union(v.literal("now"), v.literal("30_days"), v.literal("quarter"), v.literal("later"))),
  integrations: v.optional(v.array(v.string())),
  migrationNeeds: v.optional(v.string()),
  priorities: v.optional(v.array(v.string())),
});

export const IMPLEMENTATION_STATUSES = ["none", "scoping", "scope_review", "scope_agreed", "onboarding", "migrating", "activating", "active", "blocked"] as const;

export const MESSAGE_STATUSES = ["draft", "queued", "sending", "sent", "delivered", "failed", "unconfirmed", "cancelled", "blocked", "dry_run", "received", "note"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const authorValidator = v.union(
  v.object({ kind: v.literal("staff"), staffId: v.id("staff") }),
  v.object({ kind: v.literal("ai"), aiRunId: v.optional(v.id("growthAiRuns")) }),
  v.object({ kind: v.literal("journey"), stepRunId: v.id("growthStepRuns") }),
  v.object({ kind: v.literal("contact") }),
  v.object({ kind: v.literal("system") }),
);

export const attachmentValidator = v.object({
  name: v.string(),
  contentType: v.string(),
  size: v.number(),
  /** Kept only for supported, size-limited types; everything else is listed by name and never stored. */
  storageId: v.optional(v.id("_storage")),
  state: v.union(v.literal("stored"), v.literal("refused")),
  reason: v.optional(v.string()),
});

export const ruleOutcomeValidator = v.object({ rule: v.string(), ok: v.boolean(), why: v.string() });

/** A journey step's definition. Every field is data, checked by convex/lib/growth/journeys.ts before it is saved. */
export const stepValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("message"), v.literal("wait"), v.literal("task"), v.literal("end")),
  title: v.string(),
  /** Minutes after the previous step (or the trigger) before this step is due. */
  delayMinutes: v.number(),
  channel: v.optional(channelValidator),
  subject: v.optional(v.string()),
  body: v.optional(v.string()),
  /** "template": the body as written, merge fields filled. "ai": personalised within the approved knowledge, falling back to the template. */
  compose: v.optional(v.union(v.literal("template"), v.literal("ai"))),
  /** Stages the prospect must still be in when the step runs. Empty: any stage that allows sales sequences. */
  stages: v.array(v.string()),
  /** Extra conditions, by key (convex/lib/growth/journeys.ts CONDITIONS). */
  conditions: v.array(v.string()),
});

export const triggerValidator = v.object({
  kind: v.union(
    v.literal("captured"),
    v.literal("booked"),
    v.literal("cancelled"),
    v.literal("no_show"),
    v.literal("call_completed"),
    v.literal("checkout_sent"),
    v.literal("paid"),
    v.literal("activation_stalled"),
    v.literal("retention_check"),
    v.literal("expansion_signal"),
  ),
});

export const growthTables = {
  growthContacts: defineTable({
    prospectId: v.id("prospects"),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    role: v.optional(v.string()),
    decisionMaker: v.optional(v.boolean()),
    consent: v.object({ email: consentStateValidator, sms: consentStateValidator }),
    createdBy: v.optional(v.id("staff")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_prospect", ["prospectId"])
    .index("by_email", ["email"])
    .index("by_phone", ["phone"]),

  growthConsentEvents: defineTable({
    prospectId: v.id("prospects"),
    contactId: v.optional(v.id("growthContacts")),
    channel: channelValidator,
    state: consentStateValidator,
    source: literals(CONSENT_SOURCES),
    note: v.optional(v.string()),
    staffId: v.optional(v.id("staff")),
    messageId: v.optional(v.id("growthMessages")),
    at: v.number(),
  }).index("by_prospect", ["prospectId", "at"]),

  growthSuppressions: defineTable({
    /** Normalized: lower-case email, or +E.164 phone. */
    address: v.string(),
    channel: channelValidator,
    reason: v.string(),
    prospectId: v.optional(v.id("prospects")),
    at: v.number(),
  }).index("by_address", ["address", "channel"]),

  growthConversations: defineTable({
    prospectId: v.id("prospects"),
    ownerStaffId: v.optional(v.id("staff")),
    unread: v.number(),
    lastMessageAt: v.number(),
    lastInboundAt: v.optional(v.number()),
    lastOutboundAt: v.optional(v.number()),
    /** A short plain preview of the last message, for the list. Never a whole email. */
    preview: v.optional(v.string()),
    lastDirection: v.optional(v.union(v.literal("inbound"), v.literal("outbound"), v.literal("note"))),
    status: v.union(v.literal("open"), v.literal("waiting"), v.literal("closed")),
    /** A person took the conversation over: no automated reply or journey message goes until released. */
    takeover: v.optional(v.object({ staffId: v.id("staff"), at: v.number() })),
    /** 128 random bits: the email reply address g-<key>@GROWTH_REPLY_DOMAIN names this thread and nothing else. */
    replyKey: v.optional(v.string()),
    needsReply: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_prospect", ["prospectId"])
    .index("by_last", ["lastMessageAt"])
    .index("by_needs_reply", ["needsReply", "lastMessageAt"])
    .index("by_owner", ["ownerStaffId", "lastMessageAt"])
    .index("by_replyKey", ["replyKey"]),

  growthMessages: defineTable({
    conversationId: v.id("growthConversations"),
    prospectId: v.id("prospects"),
    contactId: v.optional(v.id("growthContacts")),
    direction: v.union(v.literal("inbound"), v.literal("outbound"), v.literal("note")),
    channel: v.union(v.literal("sms"), v.literal("email"), v.literal("internal")),
    author: authorValidator,
    subject: v.optional(v.string()),
    body: v.string(),
    status: literals(MESSAGE_STATUSES),
    to: v.optional(v.string()),
    from: v.optional(v.string()),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    /** Fixed when the row is made and sent with every try, so a retry can never send twice. */
    idempotencyKey: v.optional(v.string()),
    attempts: v.number(),
    /** When a queued message may go: a reply waits for the sending window. */
    dueAt: v.optional(v.number()),
    /** When the current try was handed to the provider. A send still "sending" long after this is unconfirmed. */
    sendingAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    /** Selestial's own provider cost, in units of $0.0001, as the provider reported it. Never a company's balance. */
    providerCost: v.optional(v.number()),
    segments: v.optional(v.number()),
    attachments: v.optional(v.array(attachmentValidator)),
    /** The checks made at the moment of sending. */
    checks: v.optional(v.array(ruleOutcomeValidator)),
    stepRunId: v.optional(v.id("growthStepRuns")),
    aiRunId: v.optional(v.id("growthAiRuns")),
    /** Inbound only: the provider's own id for the delivery, so the same message is filed once. */
    providerKey: v.optional(v.string()),
    /** Inbound email: did not pass the sender checks, or isn't from an address on this record. */
    unverifiedSender: v.optional(v.boolean()),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
  })
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_prospect", ["prospectId", "createdAt"])
    .index("by_status_due", ["status", "dueAt"])
    .index("by_provider_message", ["provider", "providerMessageId"])
    .index("by_providerKey", ["providerKey"])
    .index("by_created", ["createdAt"])
    /** The daily automated cap reads only sent AI and journey rows by this, never the day's other messages. */
    .index("by_author_status_created", ["author.kind", "status", "createdAt"]),

  growthKnowledge: defineTable({
    kind: v.union(v.literal("fact"), v.literal("offer"), v.literal("answer"), v.literal("link")),
    title: v.string(),
    body: v.string(),
    /** For links: the approved URL. Only an approved link may be shared by AI. */
    url: v.optional(v.string()),
    approved: v.boolean(),
    approvedBy: v.optional(v.id("staff")),
    approvedAt: v.optional(v.number()),
    version: v.number(),
    updatedBy: v.id("staff"),
    updatedAt: v.number(),
    archived: v.optional(v.boolean()),
  }).index("by_kind", ["kind", "updatedAt"]),

  growthSettings: defineTable({
    key: v.literal("main"),
    /** The name shown on Growth email and in the signature. The address and number come from deployment settings only. */
    senderName: v.string(),
    signature: v.string(),
    tone: v.string(),
    defaultTimeZone: v.string(),
    window: v.object({ startHour: v.number(), endHour: v.number(), days: v.array(v.number()) }),
    limits: v.object({ maxAutomatedPerContact: v.number(), minSpacingMinutes: v.number(), dailyAutomatedCap: v.number(), dailyAiBudgetCents: v.number() }),
    channels: v.object({ sms: v.boolean(), email: v.boolean() }),
    /** off: nothing automated runs. dry_run: everything is checked and recorded, nothing is sent. live: sends. */
    automation: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")),
    /** The emergency stop for every Growth outbound message, manual sends included. */
    stopped: v.optional(v.object({ by: v.id("staff"), at: v.number(), reason: v.string() })),
    /** AI may answer replies within its authority (otherwise every reply becomes a task). */
    aiReplies: v.boolean(),
    escalation: v.object({ pricing: v.boolean(), contract: v.boolean(), unsupported: v.boolean(), migration: v.boolean(), dates: v.boolean(), complaints: v.boolean() }),
    bookingUrl: v.optional(v.string()),
    /** GoHighLevel's role in Selestial's own acquisition: "sync" (legacy outbox runs) or "retired" (nothing is sent to GHL). */
    ghl: v.union(v.literal("sync"), v.literal("retired")),
    ghlRetiredAt: v.optional(v.number()),
    updatedBy: v.optional(v.id("staff")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  growthJourneys: defineTable({
    key: v.string(),
    name: v.string(),
    description: v.string(),
    trigger: triggerValidator,
    /** The working copy. Editing never changes what enrolled prospects receive until it is published. */
    draft: v.array(stepValidator),
    draftChangedAt: v.number(),
    publishedVersion: v.optional(v.number()),
    /** Whether new enrollments are made, and in which mode. Published journeys only. */
    mode: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")),
    /** What happens to enrolled prospects when a new version is published. */
    onPublish: v.union(v.literal("finish_on_old"), v.literal("move_to_new"), v.literal("exit")),
    updatedBy: v.optional(v.id("staff")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_trigger", ["trigger.kind"]),

  growthJourneyVersions: defineTable({
    journeyId: v.id("growthJourneys"),
    version: v.number(),
    steps: v.array(stepValidator),
    publishedBy: v.id("staff"),
    publishedAt: v.number(),
    note: v.optional(v.string()),
  }).index("by_journey", ["journeyId", "version"]),

  growthEnrollments: defineTable({
    journeyId: v.id("growthJourneys"),
    version: v.number(),
    prospectId: v.id("prospects"),
    mode: v.union(v.literal("dry_run"), v.literal("live")),
    /** The trigger occurrence, e.g. "booked:<appointmentId>". One enrollment per journey, prospect, mode and occurrence. */
    occurrence: v.string(),
    state: v.union(v.literal("active"), v.literal("paused"), v.literal("completed"), v.literal("exited"), v.literal("failed")),
    stepIndex: v.number(),
    nextRunAt: v.optional(v.number()),
    anchorAt: v.number(),
    exitReason: v.optional(v.string()),
    /** The worker's lease: another worker may take the enrollment only after it passes. */
    lease: v.optional(v.object({ token: v.string(), until: v.number() })),
    enrolledAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_prospect", ["prospectId", "state"])
    .index("by_due", ["state", "nextRunAt"])
    .index("by_journey", ["journeyId", "state"])
    .index("by_occurrence", ["journeyId", "prospectId", "mode", "occurrence"]),

  growthStepRuns: defineTable({
    enrollmentId: v.id("growthEnrollments"),
    journeyId: v.id("growthJourneys"),
    prospectId: v.id("prospects"),
    stepId: v.string(),
    stepIndex: v.number(),
    mode: v.union(v.literal("dry_run"), v.literal("live")),
    /** enrollment:step. Never changes between tries. */
    key: v.string(),
    state: v.union(v.literal("claimed"), v.literal("sent"), v.literal("dry_run"), v.literal("skipped"), v.literal("waiting"), v.literal("failed"), v.literal("uncertain"), v.literal("escalated"), v.literal("done")),
    attempts: v.number(),
    checks: v.array(ruleOutcomeValidator),
    messageId: v.optional(v.id("growthMessages")),
    preview: v.optional(v.string()),
    detail: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_enrollment", ["enrollmentId", "stepIndex"])
    .index("by_state", ["state", "updatedAt"])
    .index("by_prospect", ["prospectId", "createdAt"]),

  growthAiRuns: defineTable({
    prospectId: v.id("prospects"),
    conversationId: v.optional(v.id("growthConversations")),
    trigger: v.union(v.literal("reply"), v.literal("journey"), v.literal("staff_draft")),
    state: v.union(v.literal("queued"), v.literal("working"), v.literal("done"), v.literal("failed")),
    decision: v.optional(v.union(v.literal("reply"), v.literal("escalate"), v.literal("no_action"), v.literal("draft"))),
    draft: v.optional(v.string()),
    /** What the reply is about, for the person who reads it. Never hidden reasoning. */
    summary: v.optional(v.string()),
    escalation: v.optional(v.string()),
    rules: v.array(ruleOutcomeValidator),
    /** Supporting records: knowledge items and messages the decision rests on. */
    references: v.array(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    model: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    /** Estimated from the model registry's published rates, in units of $0.0001. Null when the rate is unknown. */
    costMicros: v.optional(v.number()),
    messageId: v.optional(v.id("growthMessages")),
    sourceMessageId: v.optional(v.id("growthMessages")),
    error: v.optional(v.string()),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_prospect", ["prospectId", "createdAt"])
    .index("by_state", ["state", "createdAt"])
    .index("by_created", ["createdAt"]),

  growthImports: defineTable({
    name: v.string(),
    state: v.union(v.literal("mapping"), v.literal("previewed"), v.literal("committed"), v.literal("discarded")),
    headers: v.array(v.string()),
    mapping: v.record(v.string(), v.string()),
    source: sourceValidator,
    counts: v.object({ rows: v.number(), valid: v.number(), invalid: v.number(), duplicates: v.number(), created: v.number(), updated: v.number(), skipped: v.number() }),
    duplicatePolicy: v.union(v.literal("skip"), v.literal("update_empty")),
    createdBy: v.id("staff"),
    createdAt: v.number(),
    committedAt: v.optional(v.number()),
  }).index("by_created", ["createdAt"]),

  growthImportRows: defineTable({
    importId: v.id("growthImports"),
    index: v.number(),
    values: v.record(v.string(), v.string()),
    status: v.union(v.literal("valid"), v.literal("invalid"), v.literal("duplicate"), v.literal("created"), v.literal("updated"), v.literal("skipped")),
    issues: v.array(v.string()),
    matchProspectId: v.optional(v.id("prospects")),
    prospectId: v.optional(v.id("prospects")),
  })
    .index("by_import", ["importId", "index"])
    /** A person's import rows, for their data export and erasure (convex/growthDataRights.ts). */
    .index("by_prospect", ["prospectId"])
    .index("by_match", ["matchProspectId"]),

  growthScopes: defineTable({
    prospectId: v.id("prospects"),
    version: v.number(),
    state: v.union(v.literal("draft"), v.literal("in_review"), v.literal("agreed"), v.literal("superseded")),
    currentPlatform: v.string(),
    records: v.array(v.string()),
    workflows: v.array(v.string()),
    exports: v.array(v.string()),
    access: v.array(v.string()),
    priorityAgents: v.array(v.string()),
    configuration: v.array(v.string()),
    exclusions: v.array(v.string()),
    ownerResponsibilities: v.array(v.string()),
    milestones: v.array(v.object({ title: v.string(), weeksAfterStart: v.optional(v.number()) })),
    completionCriteria: v.array(v.string()),
    draftedBy: v.union(v.literal("ai"), v.literal("staff")),
    history: v.array(v.object({ at: v.number(), staffId: v.optional(v.id("staff")), action: v.string(), note: v.optional(v.string()) })),
    agreedBy: v.optional(v.id("staff")),
    agreedAt: v.optional(v.number()),
    /** Set once the agreed scope reached the new customer's onboarding (companyIntakes.scopeId). */
    handedOffAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_prospect", ["prospectId", "version"]),

  growthCampaigns: defineTable({
    name: v.string(),
    channel: v.union(v.literal("meta"), v.literal("loom"), v.literal("facebook_group"), v.literal("referral"), v.literal("direct_outreach"), v.literal("other")),
    status: v.union(v.literal("planned"), v.literal("active"), v.literal("paused"), v.literal("ended")),
    offer: v.optional(v.string()),
    destination: v.optional(v.string()),
    audienceNotes: v.optional(v.string()),
    creativeRefs: v.array(v.string()),
    /** Identifiers that tie a capture to this campaign: utm_campaign values, Meta campaign ids, a referral code. */
    utmCampaigns: v.array(v.string()),
    metaCampaignIds: v.array(v.string()),
    createdBy: v.id("staff"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_updated", ["updatedAt"]),

  growthSpend: defineTable({
    campaignId: v.optional(v.id("growthCampaigns")),
    channel: v.string(),
    periodStart: v.number(),
    periodEnd: v.number(),
    amountCents: v.number(),
    currency: v.string(),
    source: v.union(v.literal("manual"), v.literal("meta_api")),
    note: v.optional(v.string()),
    enteredBy: v.optional(v.id("staff")),
    createdAt: v.number(),
  })
    .index("by_period", ["periodStart"])
    .index("by_campaign", ["campaignId", "periodStart"]),

  growthEvents: defineTable({
    /** Stable: the same fact reported twice is one event, e.g. "payment_verified:<revenueEventId>". */
    key: v.string(),
    kind: v.string(),
    /** preparation (a draft, a scope), execution (a message delivered, a call booked) or outcome (paid, activated, useful result). */
    phase: v.union(v.literal("preparation"), v.literal("execution"), v.literal("outcome")),
    prospectId: v.optional(v.id("prospects")),
    companyId: v.optional(v.id("companies")),
    /** The authoritative record the event points to. */
    ref: v.object({ table: v.string(), id: v.string() }),
    words: v.string(),
    at: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_prospect", ["prospectId", "at"])
    .index("by_kind", ["kind", "at"])
    .index("by_company", ["companyId", "at"])
    .index("by_at", ["at"]),

  /** One row per change in a company's recurring monthly price (convex/lib/growth/revenue.ts). Never edited. */
  growthMrrChanges: defineTable({
    env: v.union(v.literal("sandbox"), v.literal("production")),
    companyId: v.id("companies"),
    fromCents: v.number(),
    toCents: v.number(),
    kind: v.union(v.literal("baseline"), v.literal("new"), v.literal("expansion"), v.literal("contraction"), v.literal("churn"), v.literal("reactivation")),
    autumnPlanId: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_env_at", ["env", "at"])
    .index("by_company", ["companyId", "at"]),

  growthAudit: defineTable({
    kind: v.string(),
    staffId: v.id("staff"),
    prospectId: v.optional(v.id("prospects")),
    detail: v.string(),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_prospect", ["prospectId", "at"]),

  /**
   * One person's Growth and Partner data exported or erased at their request (convex/growthDataRights.ts,
   * docs/growth/00-architecture.md "Data rights"). The address itself is never kept here: only a hash, to find
   * earlier requests for the same person, and a masked hint for the list. An erasure runs in batches and keeps
   * the words it takes out of other people's records (`scrub`) only until it finishes.
   */
  growthDataRights: defineTable({
    kind: v.union(v.literal("export"), v.literal("erasure")),
    keyKind: v.union(v.literal("email"), v.literal("phone")),
    /** SHA-256 of the normalized address. */
    keyHash: v.string(),
    /** Masked, e.g. "j•••@e•••.com" or "•••• 0141". */
    keyHint: v.string(),
    /** The records found for the person when the request was made (or resumed). */
    subjects: v.object({
      prospects: v.array(v.id("prospects")),
      contacts: v.array(v.object({ id: v.id("growthContacts"), prospectId: v.id("prospects") })),
      partners: v.array(v.id("partners")),
    }),
    state: v.union(v.literal("running"), v.literal("completed")),
    /** Erasure only: the person's names, addresses and numbers, cleared when it finishes. */
    scrub: v.optional(v.array(v.string())),
    /** Erasure progress: the unit of work (lib/growth/dataRights.ts) and the cursor within it. */
    unit: v.number(),
    cursor: v.optional(v.string()),
    batchSize: v.number(),
    /** The batch chain that may continue it; resuming issues a new one, so an old chain stops. */
    token: v.optional(v.string()),
    /** Rows changed or deleted, by table. */
    counts: v.record(v.string(), v.number()),
    reason: v.optional(v.string()),
    staffId: v.id("staff"),
    createdAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_key", ["keyHash", "createdAt"])
    .index("by_created", ["createdAt"]),
};
