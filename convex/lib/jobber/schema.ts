/**
 * Jobber kept in sync (docs/integrations/jobber/phase-1.md, section 4).
 *
 * Jobber owns its records. Clients and properties become Selestial's own `customers` and `properties`, linked
 * here by Jobber's opaque id, so every agent finds the same client. Jobber's jobs, visits, quotes, requests,
 * invoices and team members are kept as they are in Jobber, in `jobberRecords`, which no existing workflow
 * reads: nothing offers, reminds, invoices or pays from them by accident. A recurring Jobber job keeps each
 * of its visits as its own record.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

/** In the order a sync reads them: a client before its properties, work after the clients it is for. */
export const RECORD_KINDS = ["user", "client", "property", "request", "quote", "job", "visit", "invoice"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const recordKindValidator = literals(RECORD_KINDS);

/**
 * What the Owner chooses to bring over. Clients and their properties always come: everything else is linked
 * to them. Jobs bring their visits with them, so a recurring job is never kept without its visits.
 */
export const CHOOSABLE_KINDS = ["request", "quote", "job", "invoice", "user"] as const;
export type ChoosableKind = (typeof CHOOSABLE_KINDS)[number];
export const choosableKindValidator = literals(CHOOSABLE_KINDS);

/** The agents that use Jobber's records. Recruiter doesn't: a Jobber user is not an applicant or a hire. */
export const JOBBER_AGENTS = ["sales", "dispatch", "retention", "care"] as const;
export type JobberAgent = (typeof JOBBER_AGENTS)[number];
export const jobberAgentValidator = literals(JOBBER_AGENTS);

/** The Owner's choices in the guided setup. Stored on the connection; absent means everything (before setup existed). */
export const jobberSetupValidator = v.object({
  kinds: v.array(choosableKindValidator),
  agents: v.array(jobberAgentValidator),
  chosenAt: v.number(),
  chosenBy: v.optional(v.id("members")),
});

/** The record kinds a setup brings over, in sync order. */
export function kindsOf(setup: { kinds: readonly ChoosableKind[] } | undefined): RecordKind[] {
  if (!setup) return [...RECORD_KINDS];
  const chosen = new Set<RecordKind>(["client", "property", ...setup.kinds]);
  if (chosen.has("job")) chosen.add("visit");
  return RECORD_KINDS.filter((kind) => chosen.has(kind));
}

/** The agents a setup turned on. Absent setup: every agent may read the records, as before. */
export function agentsOf(setup: { agents: readonly JobberAgent[] } | undefined): JobberAgent[] {
  return setup ? [...setup.agents] : [...JOBBER_AGENTS];
}

export const addressFieldsValidator = v.object({
  line1: v.optional(v.string()),
  line2: v.optional(v.string()),
  city: v.optional(v.string()),
  region: v.optional(v.string()),
  postalCode: v.optional(v.string()),
});

/** One record as Jobber described it, before it is stored. Every field is Jobber's. */
export const recordInputValidator = v.object({
  kind: recordKindValidator,
  jobberId: v.string(),
  /** The number Jobber shows people (quote #, job #, invoice #), when it has one. */
  number: v.optional(v.string()),
  parent: v.object({
    clientId: v.optional(v.string()),
    propertyId: v.optional(v.string()),
    jobId: v.optional(v.string()),
    quoteId: v.optional(v.string()),
  }),
  title: v.optional(v.string()),
  /** Jobber's own status word, kept as Jobber wrote it. */
  status: v.optional(v.string()),
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
  /** Jobber's own time text, kept with the instant so a time zone question can be checked later. */
  startText: v.optional(v.string()),
  allDay: v.optional(v.boolean()),
  /** Work with no time set in Jobber. Kept, never dropped. */
  unscheduled: v.optional(v.boolean()),
  recurring: v.optional(v.boolean()),
  completedAt: v.optional(v.number()),
  assignedUserIds: v.optional(v.array(v.string())),
  /** Money in cents, as Jobber reported it. Never a Selestial invoice, payment or revenue. */
  amountCents: v.optional(v.number()),
  balanceCents: v.optional(v.number()),
  name: v.optional(v.string()),
  companyName: v.optional(v.string()),
  isCompany: v.optional(v.boolean()),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  address: v.optional(addressFieldsValidator),
  lead: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
  jobberCreatedAt: v.optional(v.number()),
  jobberUpdatedAt: v.optional(v.number()),
});

export const FINDING_KINDS = ["quote_follow_up", "request_waiting", "visit_unassigned", "visit_unscheduled", "service_lapsed", "care_after_visit", "clients_to_review", "team_to_link", "contact_missing"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/**
 * What an agent may do from Jobber's records (docs/integrations/jobber/phase-4.md). Two are changes written to
 * Jobber, offered only once their mutation is verified (convex/lib/jobber/writes.ts). One is a message to the
 * client, sent through Selestial's own messaging, never through Jobber.
 */
export const ACTION_KINDS = ["assign_visit", "reschedule_visit", "quote_follow_up"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const actionKindValidator = literals(ACTION_KINDS);

/**
 * awaiting_approval: in the shared approvals queue. queued: approved (or allowed without asking) and waiting
 * to go. sending: being written to Jobber, or handed to Selestial messaging. unconfirmed: Jobber didn't answer,
 * so whether it happened is checked by reading the record back, before anything is tried again. done: Jobber
 * confirmed the change, or the provider accepted the message. failed and cancelled say why.
 */
export const ACTION_STATUSES = ["awaiting_approval", "queued", "sending", "unconfirmed", "done", "failed", "cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const OPEN_ACTION_STATUSES: readonly ActionStatus[] = ["awaiting_approval", "queued", "sending", "unconfirmed"];

export const actionChangeValidator = v.union(
  /** Who Jobber shows on the visit afterwards: these team members, replacing whoever was there. */
  v.object({ kind: v.literal("assign_visit"), userIds: v.array(v.string()), names: v.array(v.string()) }),
  v.object({ kind: v.literal("reschedule_visit"), startAt: v.number(), endAt: v.number() }),
  v.object({ kind: v.literal("quote_follow_up"), channel: v.union(v.literal("sms"), v.literal("email")), subject: v.optional(v.string()), body: v.string() }),
);

export const RUN_STATUSES = ["running", "done", "partial", "failed", "cancelled"] as const;
export const EVENT_STATUSES = ["received", "done", "ignored", "failed", "cancelled"] as const;

export const jobberTables = {
  jobberRecords: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("connectorConnections"),
    accountId: v.string(),
    ...recordInputValidator.fields,
    /** A Jobber client's Selestial client, and a Jobber property's Selestial property. Work points at both. */
    customerId: v.optional(v.id("customers")),
    propertyId: v.optional(v.id("properties")),
    /**
     * A Jobber client that may be a client Selestial already has. Nothing is created or merged until a person
     * decides (jobberSync.resolveClient).
     */
    match: v.optional(v.object({ customerId: v.id("customers"), reason: v.string() })),
    /** A Jobber team member a person confirmed is this cleaner. A suggestion is only a suggestion. */
    cleanerId: v.optional(v.id("cleaners")),
    suggestedCleanerId: v.optional(v.id("cleaners")),
    fetchedAt: v.number(),
    /** The sync run that last saw it, so a reconciliation can tell what Jobber no longer lists. */
    seenRunId: v.optional(v.id("jobberSyncRuns")),
    /** Deleted in Jobber, or no longer readable by this connection. Kept, so history stays explainable. */
    removedAt: v.optional(v.number()),
    removedWhy: v.optional(v.union(v.literal("deleted"), v.literal("inaccessible"))),
    /** Jobber was disconnected and the Owner kept the records: a snapshot, no longer synced. */
    detachedAt: v.optional(v.number()),
    /**
     * The Owner erased the client or cleaner this record is about (convex/lib/trust/erase.ts). Its name, contact
     * details and address are blanked and stay blank through every later read from Jobber, and the sync never
     * writes Jobber's details to a Selestial client or cleaner from it again.
     */
    erasedAt: v.optional(v.number()),
    /**
     * The last change Selestial itself wrote to this record, with the version Jobber reported back. When the
     * webhook for that change arrives, the record reads as Selestial's own change, so nothing reacts to it as
     * if someone had edited it in Jobber.
     */
    selestialWrite: v.optional(v.object({ actionId: v.id("jobberActions"), at: v.number(), updatedAt: v.optional(v.number()) })),
  })
    .index("by_company_kind_jobber", ["companyId", "kind", "jobberId"])
    .index("by_connection_kind", ["connectionId", "kind"])
    /** Records not yet a snapshot, so keeping them after a disconnect reads only what is left to mark. */
    .index("by_connection_kind_detached", ["connectionId", "kind", "detachedAt"])
    .index("by_company_kind_start", ["companyId", "kind", "startsAt"])
    .index("by_company_customer_kind", ["companyId", "customerId", "kind"])
    .index("by_company_parent_client", ["companyId", "parent.clientId"])
    .index("by_company_parent_job", ["companyId", "parent.jobId"]),

  /**
   * What an agent noticed in the records kept from Jobber (docs/integrations/jobber/phase-3.md). Worked out
   * again whenever the records change: a finding whose condition no longer holds is resolved by itself. A
   * finding never contacts anyone; it says what was seen, what can't be known from Jobber, and the next step.
   */
  jobberFindings: defineTable({
    companyId: v.id("companies"),
    /** One per condition and record ("quote_follow_up:<jobber id>"), so working it out again never duplicates. */
    key: v.string(),
    kind: literals(FINDING_KINDS),
    /** The agent whose work it is. Absent: a decision for the Owner during setup, not any agent's. */
    agent: v.optional(jobberAgentValidator),
    status: v.union(v.literal("open"), v.literal("dismissed"), v.literal("resolved")),
    headline: v.string(),
    why: v.string(),
    /** What the records show, one fact a line. */
    evidence: v.array(v.string()),
    /** What Jobber's records can't establish, said plainly so no one acts on a guess. */
    missing: v.array(v.string()),
    records: v.array(v.object({ kind: recordKindValidator, jobberId: v.string(), label: v.string() })),
    customerId: v.optional(v.id("customers")),
    next: v.object({ words: v.string(), href: v.optional(v.string()) }),
    /** What has to happen before an agent could act: nothing, a person's decision, more information, or a permission. */
    needs: v.union(v.literal("nothing"), v.literal("decision"), v.literal("information"), v.literal("permission")),
    /** When the condition was first seen, and when it was last worked out. */
    detectedAt: v.number(),
    updatedAt: v.number(),
    resolvedAt: v.optional(v.number()),
    dismissedAt: v.optional(v.number()),
    dismissedBy: v.optional(v.id("members")),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_status", ["companyId", "status", "updatedAt"]),

  /**
   * One thing an agent prepared from Jobber's records: a change to write to Jobber, or a message to send
   * through Selestial. Keyed, so preparing it again never makes a second one. Its id is the persisted action
   * id: an outcome nobody knows is settled by reading the record back before any retry.
   */
  jobberActions: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("connectorConnections"),
    key: v.string(),
    kind: actionKindValidator,
    agent: jobberAgentValidator,
    /** The Agent permissions entry it is allowed by (convex/lib/permissionCatalog.ts). */
    permission: v.string(),
    findingKey: v.optional(v.string()),
    record: v.object({ recordId: v.id("jobberRecords"), kind: recordKindValidator, jobberId: v.string(), label: v.string() }),
    customerId: v.optional(v.id("customers")),
    change: actionChangeValidator,
    /** The record as it was when this was prepared. Anything else at the moment of acting stops it. */
    stamp: v.string(),
    status: literals(ACTION_STATUSES),
    approvalId: v.optional(v.id("approvals")),
    messageId: v.optional(v.id("messages")),
    attempts: v.number(),
    /** Held while one worker writes it, so it is never written twice at once. */
    leaseUntil: v.optional(v.number()),
    result: v.optional(v.string()),
    preparedBy: v.union(v.object({ kind: v.literal("agent") }), v.object({ kind: v.literal("member"), memberId: v.id("members") })),
    createdAt: v.number(),
    updatedAt: v.number(),
    doneAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_record_status", ["record.recordId", "status"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_connection_status", ["connectionId", "status"])
    /** Everything prepared for one client: erasing the client stops and blanks it (convex/lib/trust/erase.ts). */
    .index("by_company_customer", ["companyId", "customerId"]),

  /**
   * The companies Selestial invites to keep Jobber in sync (docs/integrations/jobber/phase-5.md). Selestial's
   * Jobber app isn't in Jobber's App Marketplace, so it runs as a Draft app, which Jobber blocks once it is
   * connected to more than 5 paying Jobber accounts. Only invited companies can connect, and at most 5 of them
   * may be paying accounts. `testing`: the company connects a Jobber developer testing account, which
   * doesn't count.
   */
  jobberInvites: defineTable({
    companyId: v.id("companies"),
    testing: v.boolean(),
    note: v.optional(v.string()),
    invitedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /** One import or reconciliation, checkpointed page by page so an interrupted one resumes where it stopped. */
  jobberSyncRuns: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("connectorConnections"),
    kind: v.union(v.literal("initial"), v.literal("reconcile")),
    status: literals(RUN_STATUSES),
    steps: v.array(
      v.object({
        kind: recordKindValidator,
        /** Jobber's page cursor to continue from. null: not started, or finished. */
        cursor: v.union(v.string(), v.null()),
        done: v.boolean(),
        fetched: v.number(),
        problem: v.optional(v.string()),
        /** It ended before its last page: the rest of this record type was not read. */
        stopped: v.optional(v.boolean()),
      }),
    ),
    /** Work and quotes from before this are left out (12 months, the Owner's decision). Upcoming work is all read. */
    since: v.number(),
    /** A step runs only while it holds the lease, so two workers never read the same page. */
    leaseUntil: v.number(),
    attempts: v.number(),
    startedBy: v.optional(v.id("members")),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
  })
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_connection_started", ["connectionId", "startedAt"])
    /** A connection's imports apart from its reconciliations: when each record type was first brought over. */
    .index("by_connection_kind_started", ["connectionId", "kind", "startedAt"])
    .index("by_status_lease", ["status", "leaseUntil"]),

  /**
   * Jobber's webhook deliveries, accepted once the signature checked out. A delivery only names what changed;
   * the record itself is read from Jobber afterwards. The same delivery twice is kept once.
   */
  jobberWebhookEvents: defineTable({
    key: v.string(),
    accountId: v.string(),
    topic: v.string(),
    itemId: v.string(),
    occurredAt: v.string(),
    companyId: v.optional(v.id("companies")),
    connectionId: v.optional(v.id("connectorConnections")),
    status: literals(EVENT_STATUSES),
    attempts: v.number(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
  })
    .index("by_key", ["key"])
    .index("by_company_received", ["companyId", "receivedAt"])
    .index("by_status_received", ["status", "receivedAt"])
    .index("by_connection_status", ["connectionId", "status"]),
};
