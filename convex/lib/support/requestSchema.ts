/**
 * Help & Support requests (docs/support/00-architecture.md). Support for the cleaning companies that use
 * Selestial, kept apart from Care (a company's own clients) and from Admin Support Sessions (staff working in a
 * workspace, ./schema.ts).
 *
 *  - supportRequests     one request: who asked, about what, where it stands, who at Selestial owns it
 *  - supportMessages     the conversation the customer sees: their words, Selestial's replies, automated updates
 *  - supportNotes        STAFF ONLY. Never read by a company function, an export, an email or an AI prompt
 *                        (convex/lib/guard.ts `staffOnlyTableViolations`)
 *  - supportAttachments  screenshots and files on a message, private, checked by their own bytes
 *  - supportAudit        every change to a request: who (member, staff or system), what, when
 *  - supportDrafts       a member's unsent report, so closing the panel loses nothing
 *  - supportInbox        STAFF ONLY. Mail to help@ and replies that could not be matched to their sender
 *  - supportAlerts       staff alerts waiting to go: new requests at once, the rest grouped every five minutes
 *
 * Nothing here holds a password, a token, a key, browser storage or a mailbox's contents.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { cardValidator, escalationDraftValidator, escalationValidator } from "./assistantSchema";
import { areaValidator, authorValidator, categoryValidator, priorityValidator, requestStateValidator, stageValidator } from "./requestCatalog";

/** A record the request is about, named by the person or the page it came from. Shown back as its label only. */
export const referenceValidator = v.object({ table: v.string(), id: v.string(), label: v.string() });

/**
 * What the app attached when the request was sent, shown to the person in full before they send it. Never
 * cookies, storage, credentials, other records or logs.
 */
export const requestContextValidator = v.object({
  /** The app path they were on, without its query string. */
  page: v.optional(v.string()),
  /** Browser and system in a few words ("Chrome 131 on macOS"), never the full user-agent string. */
  browser: v.optional(v.string()),
  /** The window size in CSS pixels ("1440×900"). */
  viewport: v.optional(v.string()),
  /** The person's own time zone. */
  timezone: v.optional(v.string()),
  /** The app build, when the deployment sets one. */
  appVersion: v.optional(v.string()),
});

const toneValidator = v.union(v.literal("good"), v.literal("working"), v.literal("attention"), v.literal("problem"), v.literal("neutral"));
export const healthKeyValidator = v.union(v.literal("email"), v.literal("texting"), v.literal("apps"), v.literal("imports"), v.literal("billing"), v.literal("agents"), v.literal("setup"));

/**
 * Account health for the request's area as it read when the request was sent (lib/support/health.ts
 * `snapshotOf`), at the Owner's level of detail. Staff always see it. In the company, the Owner and Managers see
 * it (a Manager without billing amounts); Office never does, even on their own request.
 */
export const snapshotValidator = v.object({
  at: v.number(),
  rows: v.array(
    v.object({
      key: healthKeyValidator,
      label: v.string(),
      tone: toneValidator,
      summary: v.string(),
      details: v.array(v.string()),
      issues: v.array(v.string()),
      checkedAt: v.union(v.number(), v.null()),
      stale: v.boolean(),
    }),
  ),
});

export const supportRequestTables = {
  supportRequests: defineTable({
    companyId: v.id("companies"),
    /** "S-7KQ2MD": what the customer and staff say aloud. Unique. */
    reference: v.string(),
    stage: stageValidator,
    requesterId: v.id("members"),
    subject: v.string(),
    description: v.string(),
    category: categoryValidator,
    area: areaValidator,
    /** Whether it stops them working: they said so on the form. */
    blocking: v.boolean(),
    state: requestStateValidator,
    priority: priorityValidator,
    /** The staff member who owns it. Unassigned until someone takes it. */
    assigneeId: v.optional(v.id("staff")),
    /** Where it came from: the form, an email to help@, an issue card, or the assistant. */
    source: v.union(v.literal("app"), v.literal("email"), v.literal("issue"), v.literal("assistant")),
    context: requestContextValidator,
    references: v.array(referenceValidator),
    /** The incident it is about: an issue card's Contact support, or staff linking a shared outage. */
    incidentId: v.optional(v.id("incidents")),
    /**
     * Stage "assistant" only: the issue card this private conversation was started from. It becomes `incidentId` when the
     * person sends it to the team, so nothing that posts to an incident's requests ever reads a conversation nobody sent.
     */
    aboutIncidentId: v.optional(v.id("incidents")),
    /** An earlier request this one follows (asked again after the reopen window closed). */
    followsId: v.optional(v.id("supportRequests")),
    /** The browser's key for this send, so a double click or a retry is the same request. */
    clientKey: v.optional(v.string()),
    /** 128 random bits for the reply address (s-<key>@reply domain). Never shown in the app. */
    replyKey: v.string(),
    /** Set when the company was locked for an unpaid plan as it was sent: the request still gets through. */
    lockedWhenSent: v.optional(v.boolean()),
    /** Account health for its area when it was sent. Absent when the area has none, or the person left it off. */
    diagnostics: v.optional(snapshotValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
    firstStaffReplyAt: v.optional(v.number()),
    lastCustomerAt: v.optional(v.number()),
    lastStaffAt: v.optional(v.number()),
    /** When the email support agent's last reply appeared here. Not a staff reply, and never counted as one. */
    lastAiAt: v.optional(v.number()),
    resolvedAt: v.optional(v.number()),
    /** What fixed it, written by staff (or the customer's "This solved it"). Shown to the customer. */
    resolution: v.optional(v.object({ summary: v.string(), by: v.union(v.literal("staff"), v.literal("customer")), at: v.number() })),
    reopenedCount: v.number(),
    /** Set while it waits for staff to read a customer's message: cleared by a staff reply or a state change. */
    awaitingStaff: v.boolean(),
    /** Since when it has waited for a reply, and how many reminders staff have had about that wait (convex/supportMail.ts). */
    waitingAlert: v.optional(v.object({ since: v.number(), step: v.number() })),
    /** When the requester last opened it, so a Selestial reply since then shows as new. */
    customerSeenAt: v.optional(v.number()),
    /** Stage "assistant": the summary being prepared for "Talk to our team", before the person sends it. */
    escalationDraft: v.optional(escalationDraftValidator),
    /** Set once, when an assistant conversation went to the team: the summary as sent and what was shared. */
    escalation: v.optional(escalationValidator),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_requester", ["companyId", "requesterId", "createdAt"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_reference", ["reference"])
    .index("by_replyKey", ["replyKey"])
    .index("by_stage_updated", ["stage", "updatedAt"])
    // Support metrics (convex/supportMetrics.ts): requests sent to the team in a period.
    .index("by_stage_created", ["stage", "createdAt"])
    .index("by_stage_state_updated", ["stage", "state", "updatedAt"])
    .index("by_assignee_state", ["assigneeId", "state", "updatedAt"])
    .index("by_incident", ["incidentId"]),

  supportMessages: defineTable({
    requestId: v.id("supportRequests"),
    companyId: v.id("companies"),
    author: authorValidator,
    /** The member, for a customer message. */
    memberId: v.optional(v.id("members")),
    /** The staff member, for a staff message. Kept for the audit; the customer sees "Selestial Support" and a first name. */
    staffId: v.optional(v.id("staff")),
    /** The first name shown with a staff reply, kept as it was when written. */
    staffName: v.optional(v.string()),
    body: v.string(),
    via: v.union(v.literal("app"), v.literal("email")),
    /** A staff reply that asks the customer for something: the request then waits on them. */
    asksForInfo: v.optional(v.boolean()),
    attachmentIds: v.array(v.id("supportAttachments")),
    /** The provider's id for a message that came by email, so the same email twice is one message. */
    providerId: v.optional(v.string()),
    /**
     * Written while the request was with the assistant (stage "assistant"). After escalation the team reads these
     * only if the person chose to share the conversation (`escalation.shareConversation`).
     */
    phase: v.optional(v.literal("assistant")),
    /** Written and sent by the email support agent (lib/support/emailCase.ts), to the team's own thread. */
    ai: v.optional(v.literal(true)),
    /** An assistant answer: still being written, finished, stopped or failed. */
    state: v.optional(v.union(v.literal("writing"), v.literal("done"), v.literal("stopped"), v.literal("failed"))),
    /** An assistant answer: cards built by code from what its tools read (lib/support/assistantSchema.ts). */
    cards: v.optional(v.array(cardValidator)),
    /** An assistant answer: a plain-words note shown under it (a backup model continued, it was cut short). */
    notice: v.optional(v.string()),
    /** An assistant answer: whether the person said it helped. An answer is never a resolution. */
    feedback: v.optional(v.object({ helpful: v.boolean(), at: v.number() })),
    at: v.number(),
  })
    .index("by_request_at", ["requestId", "at"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_provider", ["providerId"]),

  /** STAFF ONLY: see the header. */
  supportNotes: defineTable({
    requestId: v.id("supportRequests"),
    companyId: v.id("companies"),
    staffId: v.id("staff"),
    body: v.string(),
    at: v.number(),
  }).index("by_request_at", ["requestId", "at"]),

  supportAttachments: defineTable({
    companyId: v.id("companies"),
    /** Set once the message it belongs to is sent. Until then it is the uploader's alone. */
    requestId: v.optional(v.id("supportRequests")),
    messageId: v.optional(v.id("supportMessages")),
    uploadedBy: v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("staff"), staffId: v.id("staff") })),
    storageId: v.optional(v.id("_storage")),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
    /** checking: its first bytes are being read. ready: it is what it says. rejected: removed, with the reason. */
    state: v.union(v.literal("checking"), v.literal("ready"), v.literal("rejected")),
    why: v.optional(v.string()),
    /** Selestial does not scan files for malware; every file says so. */
    scan: v.literal("not_scanned"),
    at: v.number(),
    /** Set when its request is resolved: the file is deleted after this, the row keeps its name. */
    deleteAfter: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_storage", ["storageId"])
    .index("by_request", ["requestId"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_message_at", ["messageId", "at"])
    .index("by_delete_after", ["deletedAt", "deleteAfter"])
    .index("by_state_at", ["state", "at"]),

  supportAudit: defineTable({
    requestId: v.id("supportRequests"),
    companyId: v.id("companies"),
    actor: v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("staff"), staffId: v.id("staff") }), v.object({ kind: v.literal("system") })),
    /** What happened, as a short code: created, state, priority, assigned, category, resolved, reopened, linked, replied, noted, email_in. */
    kind: v.string(),
    /** From and to for a change, in codes ("new" → "investigating"), never message words. */
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_request_at", ["requestId", "at"])
    .index("by_company_at", ["companyId", "at"]),

  supportDrafts: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    subject: v.string(),
    description: v.string(),
    area: v.optional(areaValidator),
    blocking: v.boolean(),
    updatedAt: v.number(),
  }).index("by_company_member", ["companyId", "memberId"]),

  /** STAFF ONLY: see the header. Mail kept for a person to read; nothing in it is shown to a company or acted on. */
  supportInbox: defineTable({
    kind: v.union(v.literal("help_address"), v.literal("unverified_reply"), v.literal("own_address")),
    /** The address of Selestial's it was sent to, for own_address. */
    to: v.optional(v.string()),
    /** The request the reply address named, for an unverified reply. The sender is not shown it. */
    requestId: v.optional(v.id("supportRequests")),
    from: v.string(),
    subject: v.string(),
    body: v.string(),
    automatic: v.boolean(),
    failedAuthentication: v.boolean(),
    providerId: v.string(),
    receivedAt: v.number(),
    /** Whether the generic "we got it" answer went (help@ only, at most once a day per sender). */
    autoReplied: v.boolean(),
    handledAt: v.optional(v.number()),
    handledBy: v.optional(v.id("staff")),
    outcome: v.optional(v.union(v.literal("dismissed"), v.literal("filed"))),
  })
    .index("by_provider", ["providerId"])
    .index("by_handled_received", ["handledAt", "receivedAt"]),

  /**
   * "Check again" on account health: when a member last asked Selestial to check one part with its provider.
   * While the answer is due the row says it is checking; the row's own facts change when the check writes them.
   */
  supportChecks: defineTable({
    companyId: v.id("companies"),
    key: healthKeyValidator,
    requestedAt: v.number(),
    requestedBy: v.id("members"),
  }).index("by_company_key", ["companyId", "key"]),

  supportAlerts: defineTable({
    requestId: v.optional(v.id("supportRequests")),
    inboxId: v.optional(v.id("supportInbox")),
    reason: v.union(v.literal("new"), v.literal("customer_replied"), v.literal("reopened"), v.literal("email_inbox"), v.literal("ai_handoff"), v.literal("ai_delivery"), v.literal("overdue"), v.literal("waiting")),
    /** Text the staff with a confirmed alert phone too: a blocking or urgent request. */
    urgent: v.boolean(),
    at: v.number(),
    /** 0 while waiting; when it went out. */
    sentAt: v.number(),
    /**
     * An urgent alert: when the on-call text was handled (queued, or nobody had a confirmed alert phone). Texts are
     * kept apart from the grouped email, so an email outage neither repeats them nor hides a new one.
     */
    textedAt: v.optional(v.number()),
  })
    .index("by_sent_at", ["sentAt", "at"])
    .index("by_urgent_texted", ["urgent", "textedAt", "at"]),
};
