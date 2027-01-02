/**
 * A cleaning company's own HighLevel sub-account, connected once and shared by its agents (docs/integrations/highlevel.md).
 *
 * NOT Selestial's own GoHighLevel account (convex/lib/prospects/ghl.ts, demo bookings): nothing here is shared with it.
 *
 *   highlevelConnections   the company's one installation (one location), its setup choices and its health.
 *   highlevelCredentials   the sealed OAuth tokens, kept apart so the connection can be exported and the tokens never leave.
 *   highlevelDeliveries    webhook deliveries by id, so a retried delivery changes nothing twice.
 *   highlevelMessages      every text, email and call read, with its provenance. The original is kept apart from any
 *                          summary or finding drawn from it. Untrusted content: shown as text, never an instruction.
 *   highlevelContacts      a HighLevel contact and the Selestial record it is, once known; unknown ones wait for review.
 *   highlevelRecords       a matched client's HighLevel notes, tags, opportunities and appointments, as last read. Context only.
 *   highlevelMirrors       what Selestial last wrote into HighLevel for one record (a deal, a visit, a contact's tags),
 *                          so only changes are written, and a write with no answer is looked for before it is made again.
 *   highlevelAgencies      an agency's own token, when the app was installed at agency level or on several sub-accounts.
 *   highlevelLocationChoices  after such an install, the sub-accounts it covers, until an Owner chooses theirs.
 *   highlevelPendingInstalls  an install started from HighLevel's Marketplace (no Selestial state), held until an Owner
 *                          signed in to Selestial confirms which company it is for. Sealed tokens, one hour, one use.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

/** The agents an Owner can let use HighLevel. Recruiter receives hiring communications only. */
export const HIGHLEVEL_AGENTS = ["sales", "dispatch", "customer-care", "quality", "retention", "recruiter"] as const;
export type HighLevelAgent = (typeof HIGHLEVEL_AGENTS)[number];

export const CONNECTION_STATES = ["checking", "connected", "needs_attention", "reconnect_required", "disconnected"] as const;
export type HighLevelConnectionState = (typeof CONNECTION_STATES)[number];

/** What a connection can do, each checked against the location's real access, never assumed. */
export const CAPABILITY_STATES = ["available", "unavailable", "unknown", "not_used"] as const;
export const capabilityValidator = literals(CAPABILITY_STATES);

export const capabilitiesValidator = v.object({
  messages: capabilityValidator,
  calls: capabilityValidator,
  transcripts: capabilityValidator,
  contacts: capabilityValidator,
  opportunities: capabilityValidator,
  appointments: capabilityValidator,
  webhooks: capabilityValidator,
  send: capabilityValidator,
});
export type HighLevelCapabilities = typeof capabilitiesValidator.type;

export const UNKNOWN_CAPABILITIES: HighLevelCapabilities = { messages: "unknown", calls: "unknown", transcripts: "unknown", contacts: "unknown", opportunities: "not_used", appointments: "not_used", webhooks: "unknown", send: "not_used" };

export const HISTORY_CHOICES = ["none", "30_days", "90_days", "1_year"] as const;
export type HistoryChoice = (typeof HISTORY_CHOICES)[number];
/** How many days before activation each choice reads. */
export const HISTORY_DAYS: Record<HistoryChoice, number> = { none: 0, "30_days": 30, "90_days": 90, "1_year": 365 };

/** The Owner's choices in setup. Saved as they go, so leaving and coming back keeps them. */
export const setupValidator = v.object({
  /** Communications (texts, emails, calls and their contacts) are always read; these two are optional. */
  opportunities: v.boolean(),
  appointments: v.boolean(),
  history: literals(HISTORY_CHOICES),
  agents: v.array(literals(HIGHLEVEL_AGENTS)),
  /** Set when the Owner reviewed and turned it on. Nothing is read for agents before. */
  activatedAt: v.optional(v.number()),
  // ── What Selestial writes into HighLevel (convex/highlevelMirror.ts). Each is off until the Owner chooses it. ──
  /** A note on the contact for each change Selestial mirrors there (a visit booked, a deal moved). */
  notes: v.optional(v.boolean()),
  /** One tag per kind of Selestial record a matched contact is ("selestial client", …). Tags can start HighLevel workflows. */
  tags: v.optional(v.boolean()),
  /**
   * Read each matched client's HighLevel notes and tags, and their opportunities and appointments when those are chosen
   * (convex/highlevelRecords.ts). Context only. Off on a connection set up before this existed, until the Owner turns it on.
   */
  records: v.optional(v.boolean()),
  /** Where Sales' deals go: the pipeline, a stage for each open Selestial stage, and from when (older deals aren't copied). */
  pipeline: v.optional(v.object({ id: v.string(), stages: v.object({ new: v.string(), qualifying: v.string(), quoting: v.string() }), since: v.number() })),
  /** The calendar Selestial's visits are shown on. Selestial stays the schedule; HighLevel's copy is never read back. */
  calendarId: v.optional(v.string()),
  // ── Texting people HighLevel hasn't heard from yet (lib/quo/route.ts newTextRoute) ──
  /** New conversations use HighLevel even when the company has its own Selestial number. Without it, only when it has none. */
  newTexts: v.optional(v.boolean()),
  /** Which of the sub-account's numbers new conversations use. Without one, HighLevel's default number. */
  textFrom: v.optional(v.string()),
});
export type HighLevelSetup = typeof setupValidator.type;

export const DEFAULT_SETUP: HighLevelSetup = { opportunities: false, appointments: false, history: "30_days", agents: [...HIGHLEVEL_AGENTS], records: true };

export const CHANNELS = ["sms", "email", "call", "voicemail"] as const;

/**
 * Who sent an outgoing message, only as far as it can be shown: Selestial (it holds the send), a HighLevel user (the
 * message names one), an automation (HighLevel says a workflow or bulk action sent it), or unknown. Never guessed.
 */
export const ORIGINS = ["contact", "selestial", "highlevel_user", "highlevel_automation", "unknown"] as const;

export const TRANSCRIPT_STATES = ["not_applicable", "waiting", "available", "unavailable"] as const;

/** Where a message is in Selestial's handling. History is context only and never becomes work. */
export const PROCESSING_STATES = ["received", "context_only", "routed", "held_for_review", "skipped"] as const;

export const highlevelTables = {
  highlevelConnections: defineTable({
    companyId: v.id("companies"),
    /** The HighLevel location (sub-account). One location belongs to one company. */
    locationId: v.string(),
    locationName: v.optional(v.string()),
    /** The sub-account's own phone number, as HighLevel gives it: the sender shown on its conversations. */
    locationPhone: v.optional(v.string()),
    status: literals(CONNECTION_STATES),
    /** In the Owner's words, never a raw provider error. */
    problem: v.optional(v.string()),
    capabilities: capabilitiesValidator,
    /** The scopes HighLevel granted, as it reported them: what is allowed is checked against these. */
    scopes: v.array(v.string()),
    setup: setupValidator,
    /** Messages before this are history (context only); from it on they are new. */
    connectedAt: v.number(),
    connectedBy: v.id("members"),
    /** The earliest message read, from the history choice. */
    readFrom: v.number(),
    /** The 30-day import, run once after activation. */
    history: v.optional(v.object({ state: v.union(v.literal("running"), v.literal("done"), v.literal("failed")), cursor: v.optional(v.number()), read: v.number(), startedAt: v.number(), /** Where this reading ends, when it reads further back than an earlier one did. Without it, at activation. */ until: v.optional(v.number()), /** When it last moved forward or was started again. */ at: v.optional(v.number()), finishedAt: v.optional(v.number()) })),
    /** Reading matched clients' notes, tags, opportunities and appointments (convex/highlevelRecords.ts). */
    recordsRun: v.optional(v.object({ leaseUntil: v.optional(v.number()), lastAt: v.optional(v.number()), failures: v.number(), /** In the Owner's words, when HighLevel won't give some of it. */ problem: v.optional(v.string()) })),
    /** When contacts nobody was matched to were last looked at again, against clients added since (convex/highlevelContacts.ts). */
    rematchedAt: v.optional(v.number()),
    syncCursor: v.optional(v.number()),
    /**
     * The last sync stopped part way through its window (it read its pages): the next one carries on from the cursor
     * itself, not ten minutes before it, so a burst of messages can't hold every sync on the same pages.
     */
    syncPartial: v.optional(v.boolean()),
    leaseUntil: v.optional(v.number()),
    lastSyncAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    failures: v.number(),
    disconnectedAt: v.optional(v.number()),
    /** The pipelines and calendars the Owner can choose from, as HighLevel last listed them. */
    choices: v.optional(v.object({ pipelines: v.array(v.object({ id: v.string(), name: v.string(), stages: v.array(v.object({ id: v.string(), name: v.string() })) })), calendars: v.array(v.object({ id: v.string(), name: v.string() })), at: v.number(), problem: v.optional(v.string()) })),
    /** The sub-account's own phone numbers that can text, as HighLevel last listed them (scope phonenumbers.read). */
    numbers: v.optional(v.array(v.object({ number: v.string(), name: v.optional(v.string()), main: v.boolean() }))),
    /** One mirror run at a time (convex/highlevelMirror.ts). */
    mirrorLeaseUntil: v.optional(v.number()),
    lastMirrorAt: v.optional(v.number()),
    /**
     * Where the mirror's rounds of the whole set stopped: the last HighLevel contact read for tags, and the page of
     * deals in the chosen pipeline's period (`since`). A round ends at the last one and starts again from the first.
     */
    mirrorCursor: v.optional(v.object({ contact: v.optional(v.string()), deals: v.optional(v.object({ since: v.number(), cursor: v.string() })) })),
    /** Set on rows moved from Quality's own installation (convex/highlevelMigration.ts). */
    migratedFrom: v.optional(v.id("qualityConnections")),
    /** When the check under way was asked for. While it runs nothing is synced, so one that died is found (convex/stuckWork.ts). */
    checkingAt: v.optional(v.number()),
  })
    .index("by_company", ["companyId"])
    .index("by_location", ["locationId"])
    .index("by_status", ["status"])
    .index("by_status_checking", ["status", "checkingAt"]),

  highlevelCredentials: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("highlevelConnections"),
    /** The refresh token. It rotates on every use and the old one stops working. Empty when `agencyId` is set. */
    sealedRefresh: v.string(),
    sealedAccess: v.string(),
    accessExpiresAt: v.number(),
    /** Bumped on every rotation: a refresh stores its tokens only over the generation it started from. */
    generation: v.number(),
    /** One refresh at a time: another worker waits for this one's tokens instead of spending the refresh token. */
    refreshingUntil: v.optional(v.number()),
    /**
     * Installed by an agency (a Company token): the sub-account's access token is made from the agency's token
     * (highlevelAgencies) whenever it expires. There is no refresh token of the sub-account's own.
     */
    agencyId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  })
    .index("by_connection", ["connectionId"])
    .index("by_agency", ["agencyId"]),

  /**
   * An agency's own HighLevel token, from an install made at agency level or on several sub-accounts at once. Shared by
   * the connections of the agency's sub-accounts, each in its own company: one refresh token, rotated once for all.
   * Selestial never reads anything with it except the sub-accounts' own tokens and the sub-accounts' names.
   */
  highlevelAgencies: defineTable({
    /** HighLevel's companyId for the agency. */
    agencyId: v.string(),
    scopes: v.array(v.string()),
    sealedRefresh: v.string(),
    sealedAccess: v.string(),
    accessExpiresAt: v.number(),
    generation: v.number(),
    refreshingUntil: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  }).index("by_agency", ["agencyId"]),

  /**
   * After an agency install: the sub-accounts it covers, waiting for an Owner to choose the one their company uses.
   * No tokens here (they are in highlevelAgencies). One hour, one use.
   */
  highlevelLocationChoices: defineTable({
    claimHash: v.string(),
    agencyId: v.string(),
    /** Set when the install started from this company in Selestial: only its Owner may choose. */
    companyId: v.optional(v.id("companies")),
    locations: v.array(v.object({ id: v.string(), name: v.optional(v.string()) })),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_claim", ["claimHash"])
    .index("by_agency", ["agencyId"])
    .index("by_expires", ["expiresAt"]),

  highlevelDeliveries: defineTable({
    connectionId: v.id("highlevelConnections"),
    deliveryId: v.string(),
    type: v.string(),
    receivedAt: v.number(),
  }).index("by_connection_delivery", ["connectionId", "deliveryId"]),

  highlevelMessages: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("highlevelConnections"),
    locationId: v.string(),
    messageId: v.string(),
    conversationId: v.optional(v.string()),
    contactId: v.optional(v.string()),
    channel: literals(CHANNELS),
    direction: v.union(v.literal("incoming"), v.literal("outgoing")),
    origin: literals(ORIGINS),
    /** The HighLevel user named on an outgoing message, when HighLevel names one. */
    sentByUserId: v.optional(v.string()),
    /** HighLevel's own word for where the message came from (e.g. "workflow"), kept as given. */
    providerSource: v.optional(v.string()),
    /** When HighLevel says it happened, and when it reached Selestial. Kept apart. */
    occurredAt: v.number(),
    ingestedAt: v.number(),
    /** The other side's phone (E.164) or email, normalized. */
    counterpart: v.optional(v.string()),
    subject: v.optional(v.string()),
    /** The words, bounded. Untrusted. An email's HTML is reduced to text. */
    body: v.optional(v.string()),
    callDurationSec: v.optional(v.number()),
    callStatus: v.optional(v.string()),
    transcript: literals(TRANSCRIPT_STATES),
    /** HighLevel's own transcription as plain lines, bounded. No speaker is named: HighLevel gives only a channel. */
    transcriptText: v.optional(v.string()),
    /** When to look for a transcription that isn't ready yet, and how many times it has been looked for. */
    transcriptCheckAt: v.optional(v.number()),
    transcriptChecks: v.optional(v.number()),
    /** True for messages from before the connection: read as context, never turned into work. */
    historical: v.boolean(),
    processing: literals(PROCESSING_STATES),
    /** Which agents were handed it, once routed. */
    routedTo: v.array(literals(HIGHLEVEL_AGENTS)),
    /** The Selestial records it concerns, once known. */
    customerId: v.optional(v.id("customers")),
    applicantId: v.optional(v.id("applicants")),
    cleanerId: v.optional(v.id("cleaners")),
    /** Quality's copy, when Quality reads it (convex/lib/quality/comms/ingest.ts). */
    qualityCommId: v.optional(v.id("qualityComms")),
  })
    .index("by_connection_message", ["connectionId", "messageId"])
    .index("by_company_occurred", ["companyId", "occurredAt"])
    .index("by_company_contact", ["companyId", "contactId", "occurredAt"])
    .index("by_company_processing", ["companyId", "processing", "occurredAt"])
    /** The latest messages with one phone number or email address: which way an email to them goes (lib/quo/route.ts). */
    .index("by_company_counterpart", ["companyId", "counterpart", "occurredAt"])
    /** What was said with one client, whichever of their phones it came from (lib/clients/said.ts). */
    .index("by_company_customer", ["companyId", "customerId", "occurredAt"])
    .index("by_connection_transcript_check", ["connectionId", "transcriptCheckAt"]),

  highlevelContacts: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("highlevelConnections"),
    contactId: v.string(),
    name: v.optional(v.string()),
    phones: v.array(v.string()),
    emails: v.array(v.string()),
    /** "matched" on one clear record, "review" when none or several fit, "dismissed" when the Owner said it isn't anyone. */
    state: v.union(v.literal("matched"), v.literal("review"), v.literal("dismissed")),
    /** The records it is. A contact can be more than one (a cleaner who is also a customer). A lead is a customer. */
    customerId: v.optional(v.id("customers")),
    applicantId: v.optional(v.id("applicants")),
    cleanerId: v.optional(v.id("cleaners")),
    /** How the link was made: from one clear phone or email match, or confirmed by a person (kept, never re-asked). */
    method: v.optional(v.union(v.literal("matched_address"), v.literal("confirmed"))),
    confirmedBy: v.optional(v.id("members")),
    /** Why it waits for review, in words. */
    why: v.optional(v.string()),
    lastMessageAt: v.optional(v.number()),
    /** When this client's HighLevel notes and the rest are read next, and were last read. Set only on a matched client. */
    recordsDueAt: v.optional(v.number()),
    recordsReadAt: v.optional(v.number()),
    /** When this client's conversation was last read on its own, ahead of the history (convex/highlevelSync.ts refreshPlan). */
    refreshedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_connection_contact", ["connectionId", "contactId"])
    .index("by_company_state", ["companyId", "state", "lastMessageAt"])
    /** Which HighLevel contact a client is, for what the mirror writes about them (convex/highlevelMirror.ts). */
    .index("by_connection_customer", ["connectionId", "customerId"])
    .index("by_connection_records_due", ["connectionId", "recordsDueAt"]),

  /**
   * What HighLevel holds about a matched client besides messages: the team's notes, tags, opportunities and
   * appointments, as last read. HighLevel's word, not Selestial's record: an appointment here books nothing and an
   * opportunity's value is not a price. Untrusted text, without access codes.
   */
  highlevelRecords: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("highlevelConnections"),
    locationId: v.string(),
    contactId: v.string(),
    customerId: v.id("customers"),
    kind: v.union(v.literal("note"), v.literal("tag"), v.literal("opportunity"), v.literal("appointment")),
    /** HighLevel's id; for a tag, the tag itself. */
    remoteId: v.string(),
    text: v.string(),
    /** The opportunity's stage and pipeline, or the appointment's calendar, by name when HighLevel gives one. */
    place: v.optional(v.string()),
    status: v.optional(v.string()),
    valueCents: v.optional(v.number()),
    startsAt: v.optional(v.number()),
    /** When HighLevel says it was written or last changed. A tag has no time of its own. */
    at: v.optional(v.number()),
    readAt: v.number(),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_connection_contact", ["connectionId", "contactId"]),

  highlevelPendingInstalls: defineTable({
    /** The one-time claim, hashed. The claim itself only ever travels in the installer's own redirect. */
    claimHash: v.string(),
    locationId: v.string(),
    locationName: v.optional(v.string()),
    scopes: v.array(v.string()),
    sealedRefresh: v.string(),
    sealedAccess: v.string(),
    accessExpiresAt: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_claim", ["claimHash"])
    .index("by_location", ["locationId"])
    .index("by_expires", ["expiresAt"]),

  highlevelMirrors: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("highlevelConnections"),
    kind: v.union(v.literal("opportunity"), v.literal("appointment"), v.literal("tags")),
    /** The Selestial record: a sales opportunity, a job, or a highlevelContacts row. */
    sourceId: v.string(),
    contactId: v.string(),
    /** HighLevel's id for the copy, once known. */
    remoteId: v.optional(v.string()),
    /** What was last written, as a fingerprint: the same state is never written twice. */
    written: v.optional(v.string()),
    /** A state HighLevel refused: not tried again until what Selestial would write changes. */
    refused: v.optional(v.string()),
    state: v.union(v.literal("written"), v.literal("uncertain"), v.literal("refused")),
    /** In words, for the Owner. */
    why: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_connection_kind_source", ["connectionId", "kind", "sourceId"])
    /** Which of a contact's HighLevel records are Selestial's own copies, never read back as news. */
    .index("by_connection_contact", ["connectionId", "contactId"]),
};
