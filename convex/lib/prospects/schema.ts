/**
 * Selestial's OWN prospects: cleaning-company owners considering Selestial (docs/sales/acquisition.md). Kept apart
 * from every tenant table: no row here belongs to a company's customers, applicants or cleaners, and a prospect
 * carries a company id only after a verified association with the Selestial account they bought.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { touchValidator } from "../acquisition/schema";
import { IMPLEMENTATION_STATUSES, profileValidator, sourceValidator, triageValidator } from "../growth/schema";
import { literals } from "../statuses";
import { SENDERS, WORKFLOW_KEYS } from "./followUp";
import { LOST_REASONS, OPPORTUNITY_STATUSES, STAGE_KEYS } from "./pipeline";

const answerValidator = v.object({ raw: v.string(), value: v.union(v.string(), v.null()) });
export const qualificationValidator = v.object({
  answers: v.object({ time_drain: v.optional(answerValidator), team_size: v.optional(answerValidator), current_system: v.optional(answerValidator) }),
  status: v.union(v.literal("complete"), v.literal("incomplete")),
  score: v.union(v.number(), v.null()),
  category: v.union(v.literal("strong"), v.literal("potential"), v.literal("focused"), v.null()),
  missing: v.array(v.string()),
  flags: v.object({ hiringFocused: v.boolean(), largeTeam: v.boolean() }),
  version: v.string(),
  calculatedAt: v.number(),
});

const consentState = v.union(v.literal("unknown"), v.literal("granted"), v.literal("revoked"));
export const SCHEDULING_STATUSES = ["none", "booked", "rescheduled", "cancelled", "no_show", "completed"] as const;
export const APPOINTMENT_STATUSES = ["scheduled", "cancelled", "completed", "no_show"] as const;
export const JOB_STATES = ["queued", "working", "completed", "needs_attention", "failed"] as const;
/** The calendars that take Selestial's own calls. Cal.com takes them since December 9, 2026; the others stay for the record. */
export const providerValidator = v.union(v.literal("iclosed"), v.literal("ghl"), v.literal("cal"));

export const prospectTables = {
  prospects: defineTable({
    /** Lower-cased. The main identity; provider ids below tie the same person across systems. */
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    company: v.optional(v.string()),
    website: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    iclosedContactId: v.optional(v.string()),
    ghlContactId: v.optional(v.string()),
    ghlOpportunityId: v.optional(v.string()),
    qualification: v.optional(qualificationValidator),
    recommendedAgents: v.optional(v.array(v.string())),
    stage: literals(STAGE_KEYS),
    opportunityStatus: literals(OPPORTUNITY_STATUSES),
    stageChangedAt: v.number(),
    lostReason: v.optional(literals(LOST_REASONS)),
    lostNote: v.optional(v.string()),
    nurtureReason: v.optional(v.string()),
    nurtureContactAfter: v.optional(v.number()),
    /** Scheduling is kept apart from the commercial stage. */
    schedulingStatus: literals(SCHEDULING_STATUSES),
    schedulingProvider: v.optional(providerValidator),
    currentAppointmentId: v.optional(v.id("prospectAppointments")),
    /** Commercial facts recorded after the call. */
    callOutcome: v.optional(v.string()),
    objections: v.optional(v.string()),
    nextAction: v.optional(v.string()),
    ownerStaffId: v.optional(v.id("staff")),
    nextActionDueAt: v.optional(v.number()),
    checkoutRef: v.optional(v.string()),
    /** From billing only (Autumn/Stripe through convex/acquisition.ts). */
    subscriptionStatus: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    accountCompanyId: v.optional(v.id("companies")),
    associationMethod: v.optional(v.union(v.literal("verified_email"), v.literal("staff"), v.literal("booking_handoff"))),
    associatedAt: v.optional(v.number()),
    suggestedCompanyId: v.optional(v.id("companies")),
    first: v.optional(touchValidator),
    last: v.optional(touchValidator),
    landingPage: v.optional(v.string()),
    consent: v.object({ email: consentState, sms: consentState }),
    unsubscribedAt: v.optional(v.number()),
    capturedAt: v.number(),
    lastSyncedAt: v.optional(v.number()),
    syncState: v.optional(literals(JOB_STATES)),
    syncError: v.optional(v.string()),
    // ── Growth (docs/growth/00-architecture.md). All optional, so every row written before Growth stays valid. ──
    /** First and latest channel-level source, kept apart (the UTM touches above stay as they were). */
    firstSource: v.optional(sourceValidator),
    lastSource: v.optional(sourceValidator),
    tags: v.optional(v.array(v.string())),
    /** What staff learned about the business. Missing answers stay missing. */
    profile: v.optional(profileValidator),
    /** Four separate readings (fit, need, complexity, readiness), each with its reasons. Unknown when not known. */
    triage: v.optional(triageValidator),
    /** Implementation status, kept apart from the commercial stage, scheduling and consent. */
    implementation: v.optional(literals(IMPLEMENTATION_STATUSES)),
    /** Automated Growth messages paused for this prospect (a person's choice; replies and takeovers pause too). */
    automationPausedAt: v.optional(v.number()),
    automationPausedReason: v.optional(v.string()),
    /** The record this one was merged into. A merged record is kept for its history and never messaged. */
    mergedInto: v.optional(v.id("prospects")),
    importId: v.optional(v.id("growthImports")),
    /** Normalized +E.164 phone, for matching inbound texts. */
    phoneKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_phone_key", ["phoneKey"])
    .index("by_implementation", ["implementation", "updatedAt"])
    .index("by_iclosed_contact", ["iclosedContactId"])
    .index("by_ghl_contact", ["ghlContactId"])
    .index("by_stage", ["stage", "updatedAt"])
    .index("by_account", ["accountCompanyId"])
    .index("by_suggested", ["suggestedCompanyId"])
    .index("by_captured", ["capturedAt"])
    .index("by_updated", ["updatedAt"]),

  /** Every appointment a prospect ever had, kept after the opportunity moves on. */
  prospectAppointments: defineTable({
    prospectId: v.id("prospects"),
    provider: providerValidator,
    /** The provider's own id for the call/appointment. Unique per provider. */
    providerAppointmentId: v.string(),
    /** iClosed's invitee id from the booking (webhook and confirmation redirect), to match our pre-call page visit. */
    inviteeUuid: v.optional(v.string()),
    status: literals(APPOINTMENT_STATUSES),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    hostName: v.optional(v.string()),
    hostEmail: v.optional(v.string()),
    bookedAt: v.number(),
    cancelledAt: v.optional(v.number()),
    cancelReason: v.optional(v.string()),
    rescheduled: v.optional(v.boolean()),
    providerOutcome: v.optional(v.string()),
    noSaleReason: v.optional(v.string()),
    /** No-show and attendance come from the host (Selestial staff or the provider's host-entered outcome), never from the clock. */
    attendanceSource: v.optional(v.union(v.literal("host"), v.literal("provider_outcome"))),
    /** The provider's own last-updated time: an older read never overwrites a newer one. */
    providerUpdatedAt: v.optional(v.number()),
    /** Verified through an authenticated provider read (iClosed API), the GHL shared-secret webhook or Cal.com's signed one. */
    verifiedBy: v.union(v.literal("iclosed_api"), v.literal("ghl_webhook"), v.literal("ghl_api"), v.literal("cal_webhook")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_provider_appt", ["provider", "providerAppointmentId"])
    .index("by_prospect", ["prospectId", "bookedAt"])
    .index("by_start", ["startAt"])
    .index("by_invitee", ["inviteeUuid"]),

  prospectActivities: defineTable({
    prospectId: v.id("prospects"),
    at: v.number(),
    kind: v.string(),
    words: v.string(),
    actor: v.union(v.object({ kind: v.literal("system") }), v.object({ kind: v.literal("provider"), provider: v.string() }), v.object({ kind: v.literal("staff"), staffId: v.id("staff") })),
  }).index("by_prospect", ["prospectId", "at"]),

  prospectNotes: defineTable({ prospectId: v.id("prospects"), staffId: v.id("staff"), body: v.string(), at: v.number() }).index("by_prospect", ["prospectId", "at"]),

  prospectTasks: defineTable({
    prospectId: v.id("prospects"),
    title: v.string(),
    dueAt: v.number(),
    assigneeStaffId: v.optional(v.id("staff")),
    status: v.union(v.literal("open"), v.literal("done")),
    createdBy: v.optional(v.id("staff")),
    createdAt: v.number(),
    doneAt: v.optional(v.number()),
    /** Growth: why the task exists when the system made it (an AI escalation, a reply to read). */
    origin: v.optional(v.union(v.literal("staff"), v.literal("ai_escalation"), v.literal("reply"), v.literal("journey"), v.literal("system"))),
    detail: v.optional(v.string()),
    messageId: v.optional(v.id("growthMessages")),
  })
    .index("by_prospect", ["prospectId", "dueAt"])
    .index("by_status_due", ["status", "dueAt"]),

  /** Provider deliveries already seen (de-duplication and the integration issue list). Holds no payload. */
  acquisitionInbox: defineTable({
    key: v.string(),
    provider: providerValidator,
    kind: v.string(),
    status: v.union(v.literal("received"), v.literal("processed"), v.literal("ignored"), v.literal("failed")),
    detail: v.optional(v.string()),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_received", ["receivedAt"]),

  /** The GoHighLevel outbox: one live job per prospect, with a visible state. */
  acquisitionSyncJobs: defineTable({
    prospectId: v.id("prospects"),
    state: literals(JOB_STATES),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    requestedAt: v.number(),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_prospect", ["prospectId", "requestedAt"])
    .index("by_state_next", ["state", "nextAttemptAt"]),

  /** Singleton settings and provider state (key "main"). */
  acquisitionSettings: defineTable({
    key: v.literal("main"),
    ghlPipelineId: v.optional(v.string()),
    ghlStageIds: v.optional(v.record(v.string(), v.string())),
    ghlFieldIds: v.optional(v.record(v.string(), v.string())),
    ghlMissing: v.optional(v.array(v.string())),
    ghlCheckedAt: v.optional(v.number()),
    iclosedCursor: v.optional(v.number()),
    iclosedContactCursor: v.optional(v.number()),
    health: v.object({
      iclosed: v.object({ lastOkAt: v.optional(v.number()), lastErrorAt: v.optional(v.number()), lastError: v.optional(v.string()), lastWebhookAt: v.optional(v.number()), lastReconcileAt: v.optional(v.number()) }),
      ghl: v.object({ lastOkAt: v.optional(v.number()), lastErrorAt: v.optional(v.number()), lastError: v.optional(v.string()), lastWebhookAt: v.optional(v.number()) }),
      cal: v.optional(v.object({ lastOkAt: v.optional(v.number()), lastErrorAt: v.optional(v.number()), lastError: v.optional(v.string()), lastWebhookAt: v.optional(v.number()) })),
    }),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** The AI call brief: facts come from our records; inferences are labelled as such. */
  prospectBriefs: defineTable({
    prospectId: v.id("prospects"),
    state: literals(JOB_STATES),
    facts: v.array(v.string()),
    priority: v.optional(v.string()),
    workflows: v.optional(v.array(v.string())),
    openQuestions: v.optional(v.array(v.string())),
    setup: v.optional(v.array(v.string())),
    model: v.optional(v.string()),
    error: v.optional(v.string()),
    requestedBy: v.id("staff"),
    requestedAt: v.number(),
    generatedAt: v.optional(v.number()),
  }).index("by_prospect", ["prospectId", "requestedAt"]),

  acquisitionWorkflows: defineTable({
    key: literals(WORKFLOW_KEYS),
    sender: literals(SENDERS),
    channel: v.union(v.literal("email"), v.literal("sms")),
    enabled: v.boolean(),
    verified: v.object({ sender: v.boolean(), content: v.boolean(), permissions: v.boolean() }),
    subject: v.string(),
    body: v.string(),
    delayMinutes: v.number(),
    updatedBy: v.optional(v.id("staff")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** Messages Selestial itself would send (only for workflows whose sender is Selestial). */
  prospectMessages: defineTable({
    prospectId: v.id("prospects"),
    workflow: literals(WORKFLOW_KEYS),
    appointmentId: v.optional(v.id("prospectAppointments")),
    plannedStart: v.optional(v.number()),
    dueAt: v.number(),
    state: v.union(v.literal("scheduled"), v.literal("sent"), v.literal("dry_run"), v.literal("skipped"), v.literal("cancelled"), v.literal("failed")),
    reason: v.optional(v.string()),
    createdAt: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_prospect", ["prospectId", "createdAt"])
    .index("by_state_due", ["state", "dueAt"]),


  /** What a new customer confirmed or corrected about the business facts they gave before the call. */
  companyIntakes: defineTable({
    companyId: v.id("companies"),
    prospectId: v.id("prospects"),
    constraint: v.optional(v.string()),
    cleaners: v.optional(v.string()),
    platform: v.optional(v.string()),
    priorities: v.array(v.string()),
    /** The Setup & Migration Plan staff and the customer agreed before purchase (growthScopes). Context, never a switch. */
    scopeId: v.optional(v.id("growthScopes")),
    state: v.union(v.literal("to_review"), v.literal("confirmed")),
    confirmedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),
};
