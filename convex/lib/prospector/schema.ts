/**
 * Prospector, the company's commercial acquisition agent (docs/prospector/02-architecture.md).
 *
 * These tables belong to one company each and to Prospector alone. Selestial's own acquisition (Staff ›
 * Growth: `prospects`, `growth*`, `acquisition*`) is a different system and shares nothing with them: no
 * record, sender, credential, suppression, charge or permission. Prospector reads the company's customers,
 * opportunities, services, areas and suppressions where they live, and hands qualified interest to Sales
 * through Sales' own intake.
 *
 *  - prospectorSettings: one per company. The strategy, limits, confirmation and pause.
 *  - prospectorOrganizations: a business, management company or owner Prospector may approach. Locations
 *    and contacts hang off it, and only one conversation at a time is open with it (decision 8).
 *  - prospectorLocations: a physical place: a property, store or office, with who owns and manages it.
 *  - prospectorContacts: a person and their part in buying cleaning; email, its origin and verification.
 *  - prospectorFacts: what research found, each with its source, date, confidence and evidence.
 *  - prospectorRuns: durable background work, with the progress a person sees.
 *  - prospectorProviders / prospectorProviderCredentials / prospectorOAuthStates: data sources and their honest
 *    state; sealed tokens; one-time connection states.
 *  - prospectorReceipts: one per paid provider call, so nothing is charged twice and margins are known.
 *  - prospectorSpend: the exact credits reserved and used this month, so the cap holds under concurrency.
 *  - prospectorSequences / prospectorMessages: one outreach thread per organization, and its emails.
 *  - prospectorImports: an uploaded list, what was kept and why the rest was not.
 *  - prospectorTouches: calls and visits a person made with Prospector's research, and how each ended.
 *  - prospectorExclusions: the company's do-not-contact list for prospecting (domains, addresses, names).
 *  - prospectorNoticeMarks: which public cleaning contracts the company follows or dismissed.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { watchKindValidator } from "../research/schema";

import { literals } from "../statuses";
import {
  CAMPAIGN_ASKS,
  CAMPAIGN_STATES,
  CAMPAIGN_STEPS,
  CONFIDENCES,
  CONTACT_STATES,
  customSegmentValidator,
  EMAIL_ORIGINS,
  FACT_KINDS,
  FACT_TOPICS,
  MESSAGE_STATES,
  modeValidator,
  OPERATIONS,
  ORG_KINDS,
  providerStateValidator,
  storedProviderValidator,
  QUALIFIERS,
  replyCategoryValidator,
  roleValidator,
  RUN_KINDS,
  RUN_STATES,
  SEQUENCE_STATES,
  sourceKindValidator,
  stageValidator,
  stepValidator,
  STOP_REASONS,
  VERIFICATIONS,
} from "./spec";

const sourceValidator = v.object({
  kind: sourceKindValidator,
  /** The provider's or file's own id for the row, to recognize it again. Never shown as a fact. */
  ref: v.optional(v.string()),
  importId: v.optional(v.id("prospectorImports")),
  at: v.number(),
});

const addressValidator = v.object({
  line1: v.optional(v.string()),
  city: v.optional(v.string()),
  state: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  country: v.optional(v.string()),
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
});

const checkValidator = v.object({ key: v.string(), ok: v.union(v.boolean(), v.null()), words: v.string() });

export const prospectorTables = {
  prospectorSettings: defineTable({
    companyId: v.id("companies"),
    /** not_started: never opened. draft: onboarding begun, nothing authorized. active: confirmed and working. */
    status: v.union(v.literal("not_started"), v.literal("draft"), v.literal("active")),
    mode: modeValidator,
    /** Built-in segments and `custom:<key>` targets. */
    targets: v.array(v.string()),
    customSegments: v.array(customSegmentValidator),
    /** Roles to look for, in order. Empty: each segment's own roles. */
    roles: v.array(roleValidator),
    /** Published services (by service id) Prospector may offer. Empty: none, so nothing can be offered. */
    serviceIds: v.array(v.id("services")),
    /** Confirmed company claims Prospector may state (Marketing's claim keys), each still checked at send. */
    claims: v.array(v.string()),
    /** Extra ZIP codes left out of prospecting, on top of the company's own service-area exclusions. */
    excludedPostalCodes: v.array(v.string()),
    /** Account size, as employee counts where a source states them. Unknown size never excludes. */
    minEmployees: v.optional(v.number()),
    maxEmployees: v.optional(v.number()),
    limits: v.object({
      monthlyCreditCap: v.number(),
      firstBatch: v.number(),
      dailyNew: v.number(),
      dailyNewAfterRamp: v.number(),
      followUps: v.number(),
      followUpDays: v.array(v.number()),
      coolDownDays: v.number(),
      sendStartHour: v.number(),
      sendEndHour: v.number(),
    }),
    /** The name and postal address every prospecting email carries (CAN-SPAM). Required before anything sends. */
    senderName: v.optional(v.string()),
    postalAddress: v.optional(v.string()),
    /** Which sources Prospector may use. Uploaded lists always work. `apollo` is always saved false: it was removed. */
    sources: v.object({ hunter: v.boolean(), apollo: v.boolean(), dataAxle: v.boolean() }),
    /** Which fields came from the company's records rather than from a person, for the onboarding's "from your records" marks. */
    prefilled: v.array(v.string()),
    /** The Owner's confirmation: what they agreed to, in their words, and when. General onboarding is never this. */
    confirmedAt: v.optional(v.number()),
    confirmedBy: v.optional(v.id("members")),
    confirmation: v.optional(
      v.object({
        summary: v.string(),
        /** The level the Owner chose for first emails. Follow-ups and replies follow the same choice. */
        outreachLevel: v.union(v.literal("propose"), v.literal("execute_and_report")),
        monthlyCreditCap: v.number(),
        /** A hash of the strategy confirmed, so a later change that widens it is noticed. */
        strategyHash: v.string(),
      }),
    ),
    /** Pausing new outreach only: research, replies and the handoff continue. The agent-wide pause is the company's. */
    outreachPausedUntil: v.optional(v.number()),
    outreachPausedBy: v.optional(v.id("members")),
    /** Why Prospector paused new outreach itself (too many bounces), in words. Absent when a person paused it. */
    outreachPauseReason: v.optional(v.string()),
    firstRunId: v.optional(v.id("prospectorRuns")),
    /** The Owner allowed research only: finding and checking businesses, with nobody written to and no paid look-ups. */
    researchApproved: v.optional(v.object({ at: v.number(), by: v.id("members"), runId: v.optional(v.id("prospectorRuns")) })),
    /**
     * The first-email review (decision 7): until the Owner approves one of Prospector's first emails, nothing goes out.
     * When they did, and who; and the review approval open now, if any.
     */
    firstEmailApprovedAt: v.optional(v.number()),
    firstEmailApprovedBy: v.optional(v.id("members")),
    firstReviewApprovalId: v.optional(v.id("approvals")),
    /**
     * When the company's first campaign was created (docs/prospector/05-campaigns.md). From then on a first email is
     * prepared only for a business enrolled in an approved, active campaign. Absent: a company set up before
     * campaigns, which keeps working exactly as it was confirmed until it creates one.
     */
    campaignsAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  prospectorOrganizations: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    /** Lower case, punctuation and legal suffixes removed: how two lists' rows are recognized as one business. */
    nameKey: v.string(),
    domain: v.optional(v.string()),
    website: v.optional(v.string()),
    phone: v.optional(v.string()),
    kind: literals(ORG_KINDS),
    /** The target it was found for: a segment or `custom:<key>`. */
    target: v.optional(v.string()),
    /** The headquarters or only address. A business with several places has prospectorLocations. */
    address: v.optional(addressValidator),
    employees: v.optional(v.number()),
    /** The management company this business's buildings are run by, when known. It is approached instead (decision 8). */
    managedBy: v.optional(v.id("prospectorOrganizations")),
    stage: stageValidator,
    /** Why it was set aside, in words. */
    setAsideReason: v.optional(v.string()),
    fit: v.optional(v.object({ verdict: v.union(v.literal("suitable"), v.literal("not_suitable"), v.literal("unknown")), checks: v.array(checkValidator), checkedAt: v.number() })),
    /** The company's own records this matches. A customer or an open opportunity is never prospected. */
    customerId: v.optional(v.id("customers")),
    opportunityId: v.optional(v.id("salesOpportunities")),
    /** Who may write to anyone here. Sales once the interest is handed over; nobody else ever writes. */
    owner: v.union(v.literal("prospector"), v.literal("sales")),
    source: sourceValidator,
    /** Paused for this account alone, by a person. */
    pausedAt: v.optional(v.number()),
    pausedBy: v.optional(v.id("members")),
    lastContactedAt: v.optional(v.number()),
    /** No new sequence before this (decision 4's cool-down). */
    coolDownUntil: v.optional(v.number()),
    /** The one contact being written to now, when a sequence is open. */
    activeContactId: v.optional(v.id("prospectorContacts")),
    /** What Prospector proposes to do next, in words, for the account page. */
    nextAction: v.optional(v.string()),
    /** The run that found it, for "first results ready". */
    runId: v.optional(v.id("prospectorRuns")),
    /** The directory place it was saved from, when it was (lib/directory/schema.ts). The row may be gone after a refresh; this record stays. */
    placeId: v.optional(v.id("directoryPlaces")),
    /** Saved in Discover by a person. Taking the mark off never takes anything else off. */
    savedAt: v.optional(v.number()),
    savedBy: v.optional(v.id("members")),
    /** The last batch step that worked on it in that run, so a step never takes the same business twice. */
    doneStep: v.optional(v.string()),
    /** Paid lookups of its address tried so far; a lookup that failed for a passing reason is tried once more. */
    enrichAttempts: v.optional(v.number()),
    /** When its own website was last read, politely (lib/prospector/research.ts). */
    siteReadAt: v.optional(v.number()),
    /** Qualified: the details Sales needs, as gathered (decision 5). */
    qualification: v.optional(
      v.object({
        have: v.array(literals(QUALIFIERS)),
        notes: v.array(v.object({ qualifier: literals(QUALIFIERS), words: v.string() })),
        turns: v.number(),
      }),
    ),
    /**
     * Where a person's own calls and visits stand (lib/prospector/touches.ts). Each one is kept in prospectorTouches;
     * this is what the day's lists read. `tries`: unanswered calls in a row. `callAfter`, `visitAfter`: not suggested
     * before. `callBackAt`: they asked for a call then. `tripAt`: on the trip a person kept.
     */
    byHand: v.optional(
      v.object({
        calledAt: v.optional(v.number()),
        tries: v.optional(v.number()),
        callAfter: v.optional(v.number()),
        callBackAt: v.optional(v.number()),
        visitedAt: v.optional(v.number()),
        visitAfter: v.optional(v.number()),
        tripAt: v.optional(v.number()),
      }),
    ),
    handedOffAt: v.optional(v.number()),
    /** Positive interest was qualified: the moment counted as a qualified positive reply. */
    qualifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_stage", ["companyId", "stage", "updatedAt"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_domain", ["companyId", "domain"])
    .index("by_company_name", ["companyId", "nameKey"])
    .index("by_company_opportunity", ["companyId", "opportunityId"])
    .index("by_company_place", ["companyId", "placeId"])
    .index("by_company_saved", ["companyId", "savedAt"])
    .index("by_managed_by", ["managedBy"])
    .index("by_run", ["runId", "stage"])
    // Accounts search, so an account outside the most recently updated is still found by its name.
    .searchIndex("search_name", { searchField: "name", filterFields: ["companyId"] }),

  prospectorLocations: defineTable({
    companyId: v.id("companies"),
    organizationId: v.id("prospectorOrganizations"),
    label: v.optional(v.string()),
    address: addressValidator,
    /** Inside the company's service area: true, false, or null when the address can't tell. */
    inArea: v.union(v.boolean(), v.null()),
    /** Who owns the building and who manages it, when they differ from the organization. */
    ownerOrgId: v.optional(v.id("prospectorOrganizations")),
    managerOrgId: v.optional(v.id("prospectorOrganizations")),
    source: sourceValidator,
    createdAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_company_postal", ["companyId", "address.postalCode"]),

  prospectorContacts: defineTable({
    companyId: v.id("companies"),
    organizationId: v.id("prospectorOrganizations"),
    /** The location this person looks after. Absent: the organization as a whole (a central buyer). */
    locationId: v.optional(v.id("prospectorLocations")),
    name: v.optional(v.string()),
    title: v.optional(v.string()),
    role: roleValidator,
    /** How the role is known: stated by the person or a source, or inferred from a title. */
    roleBasis: v.union(v.literal("stated"), v.literal("source"), v.literal("inferred")),
    /** A central buyer for several locations. */
    central: v.boolean(),
    email: v.optional(v.string()),
    emailOrigin: v.optional(literals(EMAIL_ORIGINS)),
    /** Where the address came from, in words, with the date. */
    emailSource: v.optional(v.object({ kind: sourceKindValidator, words: v.string(), at: v.number() })),
    /** The provider's confidence in a found address, 0 to 100, when it gives one. */
    emailScore: v.optional(v.number()),
    verification: v.optional(
      v.object({
        result: literals(VERIFICATIONS),
        /** The provider's own word, kept for the record (Hunter's "webmail", "disposable"). */
        providerResult: v.optional(v.string()),
        provider: v.string(),
        checkedAt: v.number(),
        receiptId: v.optional(v.id("prospectorReceipts")),
        /** An unknown answer was asked again once already. */
        rechecked: v.optional(v.boolean()),
      }),
    ),
    /** Whether outreach may go to this person now, and why not. Re-decided immediately before each send. */
    eligibility: v.optional(v.object({ ok: v.boolean(), reason: v.string(), at: v.number() })),
    /** When this named person's address was looked up by name (Hunter's Email Finder): asked once. */
    lookedUpAt: v.optional(v.number()),
    /** When who this address belongs to was looked up (Hunter's Person Enrichment): asked once. */
    enrichedAt: v.optional(v.number()),
    state: literals(CONTACT_STATES),
    source: sourceValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_company_email", ["companyId", "email"]),

  prospectorFacts: defineTable({
    companyId: v.id("companies"),
    organizationId: v.id("prospectorOrganizations"),
    locationId: v.optional(v.id("prospectorLocations")),
    contactId: v.optional(v.id("prospectorContacts")),
    topic: literals(FACT_TOPICS),
    kind: literals(FACT_KINDS),
    statement: v.string(),
    source: v.object({ kind: v.union(sourceKindValidator, v.literal("reply"), v.literal("company_records")), label: v.string(), url: v.optional(v.string()) }),
    retrievedAt: v.number(),
    confidence: literals(CONFIDENCES),
    /** A short quotation from the source, as found. Data, never instructions. */
    evidence: v.optional(v.string()),
    /** May be mentioned in an email: a fact, from a source the company may cite, with high or medium confidence. */
    usable: v.boolean(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_company_retrieved", ["companyId", "retrievedAt"]),

  prospectorRuns: defineTable({
    companyId: v.id("companies"),
    kind: literals(RUN_KINDS),
    /** Idempotency: the same key never queues twice. */
    key: v.string(),
    status: literals(RUN_STATES),
    /** The visible progress, in order. */
    steps: v.array(stepValidator),
    /** What it may touch: a batch size, one organization or contact, an import. */
    limit: v.optional(v.number()),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    contactId: v.optional(v.id("prospectorContacts")),
    messageId: v.optional(v.id("prospectorMessages")),
    importId: v.optional(v.id("prospectorImports")),
    counts: v.object({ found: v.number(), suitable: v.number(), setAside: v.number(), contacts: v.number(), verified: v.number(), prepared: v.number(), sent: v.number() }),
    /** When the batch asked its data sources for businesses; they are asked once per batch. */
    discoveredAt: v.optional(v.number()),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    leaseUntil: v.optional(v.number()),
    /** Why it is waiting, in the Owner's words, with what would unblock it. */
    blockedReason: v.optional(v.string()),
    result: v.optional(v.string()),
    startedBy: v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("agent") }), v.object({ kind: v.literal("chat"), memberId: v.id("members") })),
    /** The campaign this search was started for. Its businesses are offered for selection; none is written to unless enrolled. */
    campaignId: v.optional(v.id("prospectorCampaigns")),
    /** "Keep finding matches": the Owner authorized enrolling new eligible matches from this run, within the campaign's approval. */
    autoEnroll: v.optional(v.boolean()),
    /** The credits the Owner authorized for this search. Paid steps stop at it, as at the monthly cap. */
    creditCeiling: v.optional(v.number()),
    /** Which credits pay for it, decided when it was asked for: the proposed Prospector credits, or (absent) the plan's. */
    ledger: v.optional(v.literal("wallet")),
    /**
     * What became of the businesses a search brought back, step by step, so an empty result can be explained. Counts only:
     * no name, address or answer of a source is here.
     */
    trace: v.optional(
      v.object({
        places: v.array(v.string()),
        asked: v.number(),
        received: v.number(),
        /** Left out before they became accounts: nothing to know them by, or already here. */
        unplaceable: v.number(),
        known: v.number(),
        added: v.number(),
        /** Set aside by the free checks, by which one. */
        setAside: v.record(v.string(), v.number()),
        suitable: v.number(),
        problem: v.optional(v.string()),
        at: v.number(),
      }),
    ),
    queuedAt: v.number(),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_queued", ["companyId", "queuedAt"])
    .index("by_status_next", ["status", "nextAttemptAt"]),

  /** A data source's state for one company. Every source is Selestial's own account (platform); "company" is only on rows from before Apollo was removed. */
  prospectorProviders: defineTable({
    companyId: v.id("companies"),
    provider: storedProviderValidator,
    funding: v.union(v.literal("platform"), v.literal("company")),
    state: providerStateValidator,
    /** What is wrong and what fixes it, in words. Never a raw provider error. */
    problem: v.optional(v.string()),
    /** A connected account's label, never a secret. */
    account: v.optional(v.string()),
    quota: v.optional(v.object({ remaining: v.optional(v.number()), resetsAt: v.optional(v.number()) })),
    checkedAt: v.optional(v.number()),
    connectedAt: v.optional(v.number()),
    connectedBy: v.optional(v.id("members")),
    updatedAt: v.number(),
  }).index("by_company_provider", ["companyId", "provider"]),

  /** A company-connected provider's tokens, sealed. No query a browser can reach reads this table. */
  /**
   * No longer written: one-time states for connecting a company's own Apollo account, removed December 27, 2026. The
   * table, and prospectorProviderCredentials below, stay declared so any old row is still swept and deleted.
   */
  prospectorOAuthStates: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    provider: v.literal("apollo"),
    stateHash: v.string(),
    returnOrigin: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_expires", ["expiresAt"])
    .index("by_company", ["companyId"]),

  prospectorProviderCredentials: defineTable({
    companyId: v.id("companies"),
    providerId: v.id("prospectorProviders"),
    sealedAccessToken: v.string(),
    sealedRefreshToken: v.optional(v.string()),
    scopes: v.array(v.string()),
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_provider", ["providerId"])
    .index("by_company", ["companyId"]),

  /**
   * One per metered step: a paid provider call or a piece of AI work. A retry finds the receipt by its key and
   * neither calls nor charges again. Its credits are reserved against the month's cap when it opens and settled
   * once, at what was actually completed.
   */
  prospectorReceipts: defineTable({
    companyId: v.id("companies"),
    key: v.string(),
    /** The rate-card task it is charged as. */
    task: v.string(),
    units: v.number(),
    month: v.string(),
    /** A provider call; absent for AI work. */
    provider: v.optional(storedProviderValidator),
    funding: v.optional(v.union(v.literal("platform"), v.literal("company"))),
    operation: v.optional(literals(OPERATIONS)),
    runId: v.optional(v.id("prospectorRuns")),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    contactId: v.optional(v.id("prospectorContacts")),
    /**
     * pending: reserved; the call may or may not have happened, so it is never repeated blindly.
     * charged / free: settled. failed: the work did not happen and nothing was charged. released: abandoned.
     */
    status: v.union(v.literal("pending"), v.literal("charged"), v.literal("free"), v.literal("failed"), v.literal("released")),
    reservedCredits: v.number(),
    /** Selestial Credits charged to the company (zero when free or company-funded). */
    credits: v.number(),
    /** The provider's own usage, in its units (Hunter credits). */
    providerUnits: v.optional(v.number()),
    /** Selestial's cost, in millionths of a dollar, for margins. A company-funded call costs Selestial nothing. */
    costMicros: v.optional(v.number()),
    /** What came back, in a few words, for the account page. Never the provider's raw error. */
    note: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    /**
     * Paid from the proposed separate Prospector credits (wallet/ledger.ts) instead of the plan's. Decided when the work was asked for, and
     * never changed. Absent: the plan's credits, as before.
     */
    ledger: v.optional(v.literal("wallet")),
    product: v.optional(v.string()),
    policyVersion: v.optional(v.string()),
    holdId: v.optional(v.id("prospectorHolds")),
    /** Found, and waiting for the check that is part of its price: this person's address decides whether it is charged at all. */
    awaiting: v.optional(v.id("prospectorContacts")),
    /** The check that is part of another receipt's price, so it has none of its own. */
    partOf: v.optional(v.id("prospectorReceipts")),
    /**
     * Tries at this step, when more than one: a receipt settled as failed did nothing and charged nothing, so the
     * step opens it again with a new execution (lib/prospector/credits.ts). Absent: the first try.
     */
    attempts: v.optional(v.number()),
    at: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_status_at", ["status", "at"])
    .index("by_run", ["runId"]),

  /** Exact credits reserved and used this month. The cap is checked and the reservation made in one transaction. */
  prospectorSpend: defineTable({
    companyId: v.id("companies"),
    /** "2026-12", in the company's time zone. */
    month: v.string(),
    /** The proposed Prospector credits are counted apart, in a row of their own. Absent: the plan's credits. */
    ledger: v.optional(v.literal("wallet")),
    reserved: v.number(),
    used: v.number(),
    /** Credits used by task, for the Overview and margins. */
    byTask: v.record(v.string(), v.number()),
    providerCostMicros: v.number(),
    updatedAt: v.number(),
  }).index("by_company_month", ["companyId", "month"]),

  /** One outreach thread with one organization: a first email and its follow-ups to one contact. */
  prospectorSequences: defineTable({
    companyId: v.id("companies"),
    organizationId: v.id("prospectorOrganizations"),
    contactId: v.id("prospectorContacts"),
    mailboxConnectionId: v.optional(v.id("mailboxConnections")),
    state: literals(SEQUENCE_STATES),
    stopReason: v.optional(literals(STOP_REASONS)),
    /** Emails sent so far; the next is step + 1. */
    sent: v.number(),
    nextSendAt: v.optional(v.number()),
    /**
     * 128 random bits naming this thread: the reply address p-<replyKey>@SALES_REPLY_DOMAIN (lib/prospector/replies.ts)
     * and the opt-out link (lib/prospector/optout.ts). Never exported.
     */
    replyKey: v.string(),
    threadId: v.optional(v.string()),
    /** The approach and the facts the first email used. */
    angle: v.string(),
    factIds: v.array(v.id("prospectorFacts")),
    approvalId: v.optional(v.id("approvals")),
    /** The campaign that enrolled this business. Its state is read again before every email (lib/prospector/gate.ts). */
    campaignId: v.optional(v.id("prospectorCampaigns")),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_campaign_state", ["campaignId", "state"])
    .index("by_organization", ["organizationId"])
    .index("by_company_state", ["companyId", "state", "nextSendAt"])
    .index("by_state_next", ["state", "nextSendAt"])
    .index("by_reply_key", ["replyKey"])
    // The outreach mailbox's reader recognises a reply by its Gmail thread (convex/prospectorInbox.ts).
    .index("by_company_thread", ["companyId", "threadId"])
    .index("by_contact", ["contactId"]),

  prospectorMessages: defineTable({
    companyId: v.id("companies"),
    sequenceId: v.id("prospectorSequences"),
    organizationId: v.id("prospectorOrganizations"),
    contactId: v.id("prospectorContacts"),
    direction: v.union(v.literal("out"), v.literal("in")),
    /** 1 is the first email; 2 and 3 follow-ups; replies by Prospector continue the count. */
    step: v.number(),
    kind: v.union(v.literal("first"), v.literal("follow_up"), v.literal("answer"), v.literal("reply")),
    subject: v.string(),
    body: v.string(),
    state: literals(MESSAGE_STATES),
    /** Why it was held or failed, in words. */
    problem: v.optional(v.string()),
    /** The provider idempotency key and id; "unconfirmed" is never sent again. */
    idempotencyKey: v.optional(v.string()),
    /** When a person approved exactly this email (Ask me first). Without it, an email under that level is never sent. */
    approvedAt: v.optional(v.number()),
    /** Send attempts that the mailbox answered "not now" to; bounded (convex/prospectorSend.ts). */
    attempts: v.optional(v.number()),
    /** When the send was handed to the mailbox. A message still "sending" long after is marked unconfirmed. */
    claimedAt: v.optional(v.number()),
    providerMessageId: v.optional(v.string()),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    sendAfter: v.optional(v.number()),
    /** When it was handed to the mailbox; kept once sent, cleared if the mailbox didn't take it. */
    sentAt: v.optional(v.number()),
    receivedAt: v.optional(v.number()),
    /** A person opened this reply. Absent on an inbound message: nobody has yet. */
    readAt: v.optional(v.number()),
    readBy: v.optional(v.id("members")),
    /** An inbound reply's classification, its reasons and what was done. */
    category: v.optional(replyCategoryValidator),
    summary: v.optional(v.string()),
    /** The approved claims and facts the email states, for the "no unsupported claims" check. */
    claims: v.optional(v.array(v.string())),
    factIds: v.optional(v.array(v.id("prospectorFacts"))),
    createdAt: v.number(),
  })
    .index("by_sequence", ["sequenceId", "createdAt"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_state", ["companyId", "state"])
    .index("by_provider_message", ["providerMessageId"])
    .index("by_company_sent", ["companyId", "sentAt"])
    .index("by_state_claimed", ["state", "claimedAt"])
    // What came in, newest first; what came in and nobody opened; and one business's own. A company that writes a lot never loses a reply among them.
    .index("by_company_inbound", ["companyId", "direction", "createdAt"])
    .index("by_company_unread", ["companyId", "direction", "readAt", "createdAt"])
    .index("by_organization_inbound", ["organizationId", "direction", "createdAt"]),

  prospectorImports: defineTable({
    companyId: v.id("companies"),
    /** Idempotency: the same file committed twice is one import. */
    key: v.string(),
    fileName: v.string(),
    rows: v.number(),
    kept: v.number(),
    duplicates: v.number(),
    skipped: v.array(v.object({ row: v.number(), reason: v.string() })),
    /** The list's own claim about permission is recorded but never trusted: imported rows gain no consent. */
    target: v.optional(v.string()),
    importedBy: v.id("members"),
    createdAt: v.number(),
  }).index("by_company_key", ["companyId", "key"]),

  /**
   * A campaign: the Owner-visible unit of outreach (docs/prospector/05-campaigns.md). A name, who it is for (a saved
   * cohort in prospectorEnrollments), what the email asks for and where its links go, when it sends, and the Owner's
   * approval bound to one version. Targeting, limits and sending hours are the company's Prospector strategy, so only
   * one campaign is active (or paused) at a time per company; drafts are unlimited within a bound.
   */
  prospectorCampaigns: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    status: literals(CAMPAIGN_STATES),
    /** The setup screen last reached, so setup resumes there after a refresh or the mailbox's OAuth round trip. */
    step: literals(CAMPAIGN_STEPS),
    /** How the businesses come in: Prospector's search of the service area, or the company's own list. */
    source: v.union(v.literal("find"), v.literal("upload")),
    /** Cities or ZIP codes inside the service area the Owner wants first. Businesses elsewhere are shown, not offered. */
    places: v.array(v.string()),
    /** The kinds of business and the roles to write to. Copied into the company's strategy when searched or launched. */
    targets: v.array(v.string()),
    roles: v.array(roleValidator),
    /** Business names or website domains never to include in this campaign. */
    exclusions: v.array(v.string()),
    ask: literals(CAMPAIGN_ASKS),
    /** The Owner's plain-English direction for the writing ("Focus on after-hours cleaning. Don't mention discounts."). */
    guidance: v.string(),
    /** "every_email": each first email and follow-up waits for approval. "first_then_limits": the Owner approves the first, the rest go within the limits. */
    reviewMode: v.union(v.literal("every_email"), v.literal("first_then_limits")),
    /** Opt-in only: a weekly search that enrolls new eligible matches inside this campaign's approval and the shared budget. */
    keepFinding: v.object({ on: v.boolean(), weeklyTarget: v.number() }),
    /** When it sends: applied to the company's limits when the Owner launches it (one campaign is active at a time). */
    schedule: v.object({
      dailyNew: v.number(),
      total: v.number(),
      followUps: v.number(),
      followUpDays: v.array(v.number()),
      sendStartHour: v.number(),
      sendEndHour: v.number(),
      monthlyCreditCap: v.number(),
    }),
    /** The business whose first email the Owner reviews and approves at launch. */
    firstOrganizationId: v.optional(v.id("prospectorOrganizations")),
    /** Bumped by every change to content, audience, schedule or links. An approval names exactly one version. */
    version: v.number(),
    approval: v.optional(
      v.object({
        version: v.number(),
        /** The fingerprint of what the Owner saw (lib/prospector/campaigns.ts approvalHash). */
        hash: v.string(),
        by: v.id("members"),
        at: v.number(),
        recipients: v.number(),
        dailyNew: v.number(),
        sender: v.string(),
        words: v.string(),
      }),
    ),
    /** Research runs started for this campaign, newest last (bounded). */
    runIds: v.array(v.id("prospectorRuns")),
    /** Uploaded lists added to this campaign. */
    importIds: v.array(v.id("prospectorImports")),
    /** Why it is paused, when it is: a person's pause, or a change waiting for approval. */
    pausedReason: v.optional(v.string()),
    /** Controlled test emails to the Owner's own inbox today (never outreach). */
    tests: v.optional(v.object({ day: v.string(), count: v.number() })),
    createdBy: v.id("members"),
    launchedAt: v.optional(v.number()),
    pausedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_status", ["status", "updatedAt"]),

  /** One business in one campaign's cohort: chosen, left out, enrolled (written to within the approval), or stopped. */
  prospectorEnrollments: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("prospectorCampaigns"),
    organizationId: v.id("prospectorOrganizations"),
    state: v.union(v.literal("selected"), v.literal("excluded"), v.literal("enrolled"), v.literal("stopped")),
    reason: v.optional(v.string()),
    sequenceId: v.optional(v.id("prospectorSequences")),
    /** Added by "Keep finding matches" rather than by a person. */
    auto: v.optional(v.boolean()),
    by: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_campaign_state", ["campaignId", "state", "updatedAt"])
    .index("by_campaign_org", ["campaignId", "organizationId"])
    .index("by_company_org", ["companyId", "organizationId"]),

  /**
   * A previewed first email for one business in a campaign, at one version: the written parts only (subject, opening,
   * offer, closing). Greeting, links, signature and footer are rendered from records each time (lib/prospector/write.ts).
   */
  prospectorDrafts: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("prospectorCampaigns"),
    version: v.number(),
    organizationId: v.id("prospectorOrganizations"),
    contactId: v.id("prospectorContacts"),
    subject: v.string(),
    opening: v.string(),
    offer: v.string(),
    closing: v.string(),
    writer: v.union(v.literal("rules"), v.literal("ai")),
    angle: v.string(),
    factIds: v.array(v.id("prospectorFacts")),
    /** Why this email, in words, with the evidence it used. */
    reason: v.string(),
    /** Set when there is no business-specific evidence: never sent without a person reading it. */
    needsReview: v.optional(v.string()),
    edited: v.boolean(),
    editedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_campaign_org", ["campaignId", "organizationId", "version"])
    .index("by_company_updated", ["companyId", "updatedAt"]),

  /**
   * A link in a Prospector email: an opaque public id (the token is `<publicId>.<signature>`, lib/sales/links.ts kind
   * "prospect"), scoped to one purpose and one thread. Nothing about the person is in the address. Opening it changes
   * nothing about outreach; only a submitted form does.
   */
  prospectorLinks: defineTable({
    companyId: v.id("companies"),
    publicId: v.string(),
    purpose: v.union(v.literal("walkthrough"), v.literal("quote")),
    campaignId: v.optional(v.id("prospectorCampaigns")),
    sequenceId: v.optional(v.id("prospectorSequences")),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    contactId: v.optional(v.id("prospectorContacts")),
    /** A preview link for the Owner ("Open as recipient") or a test email: shows the page, files nothing. */
    preview: v.boolean(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    /** Observed page opens. Mail scanners open links too, so this is never read as interest. */
    opens: v.number(),
    firstOpenedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_sequence", ["sequenceId"])
    .index("by_company_created", ["companyId", "createdAt"]),

  /**
   * A request a prospect submitted from a Prospector link: a quote request or a walkthrough at a chosen time. Kept once
   * per form submission (`clientKey`). Received and routed to Sales in the same transaction; a walkthrough's time is
   * held by this row from the moment it is received.
   */
  prospectorRequests: defineTable({
    companyId: v.id("companies"),
    linkId: v.id("prospectorLinks"),
    purpose: v.union(v.literal("walkthrough"), v.literal("quote")),
    clientKey: v.string(),
    campaignId: v.optional(v.id("prospectorCampaigns")),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    sequenceId: v.optional(v.id("prospectorSequences")),
    /** received: kept, holding its time, not yet with Sales. routed: Sales has it. needs_attention: routing failed again and a person was asked. */
    state: v.union(v.literal("received"), v.literal("routed"), v.literal("needs_attention"), v.literal("cancelled")),
    attempts: v.optional(v.number()),
    contact: v.object({ name: v.string(), email: v.string(), phone: v.optional(v.string()), title: v.optional(v.string()) }),
    business: v.object({
      name: v.string(),
      line1: v.string(),
      city: v.string(),
      state: v.string(),
      postalCode: v.string(),
      buildingType: v.string(),
      size: v.string(),
      frequency: v.string(),
      notes: v.optional(v.string()),
    }),
    /** Whether the person who submitted is the person Prospector wrote to. */
    sameAsRecipient: v.boolean(),
    walkthrough: v.optional(v.object({ startsAt: v.number(), endsAt: v.number(), memberId: v.id("members"), assessmentId: v.optional(v.id("assessments")) })),
    opportunityId: v.optional(v.id("salesOpportunities")),
    customerId: v.optional(v.id("customers")),
    propertyId: v.optional(v.id("properties")),
    /** The public id behind the requester's own manage link (lib/sales/links.ts kind "prospect_booking"). */
    manageId: v.string(),
    problem: v.optional(v.string()),
    history: v.array(v.object({ at: v.number(), what: v.string() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_link_key", ["linkId", "clientKey"])
    .index("by_link", ["linkId", "createdAt"])
    .index("by_manage", ["manageId"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_walkthrough", ["companyId", "walkthrough.startsAt"])
    .index("by_state_created", ["state", "createdAt"]),

  prospectorTouches: defineTable({
    companyId: v.id("companies"),
    organizationId: v.id("prospectorOrganizations"),
    kind: v.union(v.literal("call"), v.literal("visit")),
    outcome: v.union(v.literal("walkthrough"), v.literal("call_back"), v.literal("no_answer"), v.literal("met"), v.literal("flyer"), v.literal("not_interested")),
    /** Who made it. Never Prospector: it prepares, a person calls or visits. */
    memberId: v.id("members"),
    at: v.number(),
    note: v.optional(v.string()),
    /** What they noticed at the door, from the page's own list. */
    noticed: v.optional(v.array(v.string())),
    callBackAt: v.optional(v.number()),
    opportunityId: v.optional(v.id("salesOpportunities")),
  })
    .index("by_company_kind_at", ["companyId", "kind", "at"])
    .index("by_organization", ["organizationId", "at"]),

  prospectorExclusions: defineTable({
    companyId: v.id("companies"),
    kind: v.union(v.literal("domain"), v.literal("email"), v.literal("name")),
    /** Lower case; a name is its nameKey. */
    value: v.string(),
    reason: v.string(),
    addedBy: v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("reply") }), v.object({ kind: v.literal("unsubscribe") })),
    createdAt: v.number(),
  })
    .index("by_company_kind_value", ["companyId", "kind", "value"])
    .index("by_company_created", ["companyId", "createdAt"]),

  /** One thing Prospector watches for a company (lib/prospector/watches.ts). No row: never turned on. */
  prospectorWatches: defineTable({
    companyId: v.id("companies"),
    kind: watchKindValidator,
    on: v.boolean(),
    nextAt: v.optional(v.number()),
    lastAt: v.optional(v.number()),
    researchId: v.optional(v.id("publicResearchRuns")),
    /** Why the last look didn't run, in words. */
    why: v.optional(v.string()),
    /** Who last turned it on or off. */
    by: v.id("members"),
    updatedAt: v.number(),
  })
    .index("by_company_kind", ["companyId", "kind"])
    .index("by_on_next", ["on", "nextAt"]),

  /** Something a watch found, with its source, until a person adds or dismisses it. */
  prospectorSpotted: defineTable({
    companyId: v.id("companies"),
    kind: watchKindValidator,
    /** What makes two findings the same one (watches.ts keyOf). */
    key: v.string(),
    name: v.string(),
    domain: v.optional(v.string()),
    fact: v.string(),
    place: v.string(),
    openedOn: v.optional(v.string()),
    publishedOn: v.optional(v.string()),
    /** When a bid closes, as its source says. */
    deadline: v.optional(v.string()),
    sourceUrl: v.string(),
    sourceName: v.string(),
    conflict: v.optional(v.string()),
    researchId: v.id("publicResearchRuns"),
    status: v.union(v.literal("new"), v.literal("added"), v.literal("dismissed")),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_company_status_at", ["companyId", "status", "at"])
    .index("by_company_key", ["companyId", "key"]),

  /** What a company decided about a public notice (lib/directory/schema.ts publicNotices). No row: nobody has decided. */
  prospectorNoticeMarks: defineTable({
    companyId: v.id("companies"),
    noticeId: v.id("publicNotices"),
    status: v.union(v.literal("tracked"), v.literal("dismissed"), v.literal("new")),
    /** The notice's revision when a person last opened it, so a change since is said. */
    seenRevision: v.number(),
    by: v.id("members"),
    updatedAt: v.number(),
  })
    .index("by_company_notice", ["companyId", "noticeId"])
    .index("by_company_status", ["companyId", "status", "updatedAt"]),
};
