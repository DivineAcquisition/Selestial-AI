/**
 * The shared record (brief, section 9). Every company table carries `companyId` and is read through an
 * index that starts with it. Times are milliseconds since 1970. Money is whole cents.
 */
import { testingTables } from "./lib/testing/schema";
import { defineSchema, defineTable } from "convex/server";

import { agentAccessTables } from "./lib/agentAccess/schema";
import { developerTables } from "./lib/developer/schema";
import { agreementTables } from "./lib/agreements/schema";
import { calendarTables } from "./lib/calendar/schema";
import { emailBrandingTables } from "./lib/email/brandingSchema";
import { cleanersSettingsValidator, cleanersTables, engagementValidator } from "./lib/cleaners/schema";
import { googleTables } from "./lib/google/schema";
import { waitingText } from "./lib/messaging/telnyx";
import { aiBudgetTables } from "./lib/aiBudget/schema";
import { aiTables } from "./lib/ai/schema";
import { creativeTables } from "./lib/creative/schema";
import { governorTables } from "./lib/economics/schema";
import { knowledgeTables } from "./lib/knowledge/schema";
import { billingTables, cancellationTables } from "./lib/billing/schema";
import { demoTables } from "./lib/demo/schema";
import { presenterTables } from "./lib/presenter/schema";
import { messagingTables } from "./lib/messagingBilling/schema";
import { impactTables } from "./lib/impact/schema";
import { performanceTables } from "./lib/metrics/schema";
import { bookingTables } from "./lib/booking/schema";
import { chatTables } from "./lib/chat/schema";
import { complianceTables } from "./lib/compliance/schema";
import { textingTables } from "./lib/texting/schema";
import { caseTables } from "./lib/texting/caseSchema";
import { financeTables } from "./lib/finance/schema";
import { clientsTables, communicationValidator, propertyDetailsValidator, propertyKindValidator, relationshipValidator } from "./lib/clients/schema";
import { trustTables } from "./lib/trust/schema";
import { approverValidator, controlsTables } from "./lib/controls/schema";
import { staffTables } from "./lib/trust/staffSchema";
import { partnerTables } from "./lib/partners/schema";
import { foundingPartnerTables } from "./lib/foundingPartners/schema";
import { managedEmailTables } from "./lib/email/managedSchema";
import { v } from "convex/values";

import { actorValidator, eventDataValidator, subjectValidator } from "./lib/eventShapes";
import { levelValidator } from "./lib/permissionCatalog";
import { recruiterSettingsValidator, recruiterTables } from "./lib/recruiter/schema";
import { applicantBriefTables } from "./lib/recruiter/briefSchema";
import { onboardingTables } from "./lib/recruiter/onboardingSchema";
import { matchTables } from "./lib/recruiter/match/schema";
import { reminderPinValidator } from "./lib/recruiter/reminderRule";
import { grantableRoleValidator, roleValidator } from "./lib/roles";
import { businessSettingsValidator, serviceSnapshotValidator } from "./lib/settings/business";
import { salesSettingsValidator } from "./lib/sales/agentSchema";
import { quoteRuleValidator } from "./lib/sales/quoteRule";
import { salesTables } from "./lib/sales/schema";
import { commercialTables } from "./lib/commercial/schema";
import { recurringTables } from "./lib/recurring/schema";
import { setupTables } from "./lib/setup/schema";
import { activationTables } from "./lib/activation/schema";
import { acquisitionTables } from "./lib/acquisition/schema";
import { ghlTrackingTables } from "./lib/ghlTracking/schema";
import { demoVideoTables } from "./lib/demoVideo/schema";
import { prospectTables } from "./lib/prospects/schema";
import { sequenceTables } from "./lib/demo/sequence/schema";
import { growthTables } from "./lib/growth/schema";
import { configureTables } from "./lib/configure/schema";
import { launchTables } from "./lib/launch/schema";
import { operationsTables } from "./lib/operations/schema";
import { platformTables } from "./lib/platform/schema";
import { supportTables } from "./lib/support/schema";
import { securityTables } from "./lib/security/schema";
import { assistantTables } from "./lib/support/assistantSchema";
import { supportEmailTables } from "./lib/support/emailSchema";
import { supportRequestTables } from "./lib/support/requestSchema";
import { fixTables } from "./lib/support/fixSchema";
import { connectorTables } from "./lib/connectors/schema";
import { jobberTables } from "./lib/jobber/schema";
import { quickbooksTables } from "./lib/quickbooks/schema";
import { ssoTables } from "./lib/sso/schema";
import { auditTables } from "./lib/audit/schema";
import { agentChatTables } from "./agents/chat/schema";
import { collabTables } from "./agents/collab/schema";
import { agentRuntimeTables } from "./agents/runtime/schema";
import { planTables } from "./lib/plans/schema";
import { noticeTables } from "./lib/notices/schema";
import { objectiveTables } from "./lib/objectives/schema";
import { researchTables } from "./lib/research/schema";
import { mcpTables } from "./lib/mcp/schema";
import { providerTables } from "./lib/providers/schema";
import { releaseTables } from "./lib/releases/schema";
import { subscriptionTables } from "./lib/subscriptions/schema";
import { customWorkflowTables } from "./lib/workflows/custom/schema";
import { workflowKeyValidator, workflowTables } from "./lib/workflows/schema";
import { testTagValidator } from "./lib/workflows/testTag";
import { intelligenceTables } from "./intelligence/schema";
import { learningTables } from "./lib/learning/schema";
import { highlevelTables } from "./lib/highlevel/schema";
import { migrationMarkValidator, migrationTables } from "./lib/migration/schema";
import { retentionTables, storedRetentionValidator } from "./lib/retention/schema";
import { qualitySettingsValidator, qualityTables } from "./lib/quality/schema";
import { fieldSettingsValidator, fieldTables, ISSUE_CATEGORIES, ISSUE_URGENCIES } from "./lib/field/schema";
import { mobileTables } from "./lib/mobile/schema";
import { marketingTables } from "./lib/marketing/schema";
import { prospectorTables } from "./lib/prospector/schema";
import { complaintPinValidator } from "./lib/clientCare/complaintPin";
import { returnOfferPinValidator } from "./lib/retention/returnOfferPin";
import { careSettingsValidator, clientCareTables } from "./lib/clientCare/schema";
import { servicesTables } from "./lib/services/schema";
import { tutorialTables } from "./lib/tutorials/schema";
import { docsTables } from "./lib/docs/schema";
import { searchVisibilityTables } from "./lib/searchVisibility/schema";
import { formVerificationTables } from "./lib/formVerification/schema";
import { noticeEventValidator, noticeFactsValidator } from "./lib/notify/catalog";
import { notifyTables } from "./lib/notify/schema";
import { quoTables } from "./lib/quo/schema";
import { inboxTables } from "./lib/inbox/schema";
import { workflowPowerValidator } from "./lib/workflows/powers";
import { areaValidator } from "./lib/areas";
import {
  agentValidator,
  approvalStatusValidator,
  assignmentStatusValidator,
  coverageCauseValidator,
  coverageStatusValidator,
  crewRoleValidator,
  endCauseValidator,
  handoffValidator,
  invitationDeliveryStateValidator,
  invitationStatusValidator,
  messageStatusValidator,
  cleanerStatusValidator,
  jobStatusValidator,
  literals,
  memberStatusValidator,
  recordStatusValidator,
  taskStatusValidator,
  waitingOnValidator,
  workKindValidator,
} from "./lib/statuses";

export const addressValidator = v.object({
  line1: v.string(),
  line2: v.optional(v.string()),
  city: v.string(),
  region: v.string(),
  postalCode: v.string(),
  /** Google's place id, when the address was picked from address search. */
  placeId: v.optional(v.string()),
  /** The map location from address search, for travel times and service areas. Absent when typed. */
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
});

/**
 * How a cleaner is paid. Contractors: a share of the job (basis points), a named tier's share (the
 * company's `payTiers`), or a fixed amount per job. Employees: an hourly rate.
 */
export const payValidator = v.union(
  v.object({ kind: v.literal("share"), shareBps: v.number() }),
  v.object({ kind: v.literal("hourly"), hourlyCents: v.number() }),
  v.object({ kind: v.literal("tier"), tierId: v.string() }),
  v.object({ kind: v.literal("fixed"), perJobCents: v.number() }),
);

/** A named share of the job the Owner defines, for example "Proven, 40%". Archived tiers keep past pay readable. */
export const payTierValidator = v.object({ id: v.string(), name: v.string(), shareBps: v.number(), archived: v.optional(v.boolean()) });

/** What a task or approval is about. */
export const aboutValidator = v.union(
  v.object({ table: v.literal("customers"), id: v.id("customers") }),
  v.object({ table: v.literal("properties"), id: v.id("properties") }),
  v.object({ table: v.literal("cleaners"), id: v.id("cleaners") }),
  v.object({ table: v.literal("jobs"), id: v.id("jobs") }),
  v.object({ table: v.literal("assignments"), id: v.id("assignments") }),
  v.object({ table: v.literal("hiringNeeds"), id: v.id("hiringNeeds") }),
  v.object({ table: v.literal("applications"), id: v.id("applications") }),
  v.object({ table: v.literal("mailboxConnections"), id: v.id("mailboxConnections") }),
  v.object({ table: v.literal("bookingSessions"), id: v.id("bookingSessions") }),
  v.object({ table: v.literal("salesOpportunities"), id: v.id("salesOpportunities") }),
  v.object({ table: v.literal("retentionCases"), id: v.id("retentionCases") }),
  v.object({ table: v.literal("qualityCases"), id: v.id("qualityCases") }),
  v.object({ table: v.literal("qualityReviews"), id: v.id("qualityReviews") }),
  v.object({ table: v.literal("careRequests"), id: v.id("careRequests") }),
  v.object({ table: v.literal("prospectorOrganizations"), id: v.id("prospectorOrganizations") }),
);

/**
 * What approving an approval will do, as data the workflow can carry out and re-check. A proposal with
 * no entry here is a recommendation a person carries out themselves.
 */
export const proposalValidator = v.union(
  v.object({
    kind: v.literal("offer_assignment"),
    jobId: v.id("jobs"),
    cleanerId: v.id("cleaners"),
    payCents: v.number(),
    /** How long the cleaner has to answer once the offer goes out. */
    respondWithinMinutes: v.number(),
  }),
  /** Text the before-service reminder to the cleaner on this assignment. */
  v.object({ kind: v.literal("send_reminder"), assignmentId: v.id("assignments") }),
  /** Text the cleaner on this assignment one question about it. Checked again, in full, when approved (lib/dispatch/prompts.ts). */
  v.object({ kind: v.literal("ask_cleaner"), assignmentId: v.id("assignments"), question: v.union(v.literal("missing_check_in"), v.literal("reconfirm"), v.literal("departure")), cycleAt: v.number() }),
  // Recruiter (convex/lib/recruiter/approvals.ts carries these out).
  /** Email the application link to the applicant at the address recorded on the application. */
  v.object({ kind: v.literal("send_invitation"), applicationId: v.id("applications") }),
  v.object({ kind: v.literal("send_follow_up"), applicationId: v.id("applications"), attempt: v.number() }),
  /** `fields`: the application questions it asks again, answered on the applicant's own link (lib/recruiter/match/clarify.ts). */
  v.object({ kind: v.literal("request_information"), applicationId: v.id("applications"), question: v.string(), fields: v.optional(v.array(v.string())) }),
  v.object({ kind: v.literal("invite_to_interview"), interviewId: v.id("interviews") }),
  v.object({ kind: v.literal("send_hiring_offer"), offerId: v.id("hiringOffers") }),
  v.object({ kind: v.literal("decline_application"), applicationId: v.id("applications"), criterion: v.string() }),
  v.object({ kind: v.literal("urgent_outreach"), applicationId: v.id("applications"), taskId: v.id("tasks") }),
  // Cleaners workspace (convex/lib/cleaners/followUps.ts carries it out).
  /** Send one routine follow-up to a cleaner. It is checked again, in full, when approved. */
  v.object({ kind: v.literal("send_cleaner_follow_up"), followUpId: v.id("followUps") }),
  // Sales (convex/bookings.ts and convex/plans.ts carry these out).
  /** Issue a booking's invoice and send its payment link (asked for by an Office member). */
  v.object({ kind: v.literal("sales_payment_link"), bookingId: v.id("bookings") }),
  /** A booking's first visit at a price a person changed. Decided by the Owner. */
  v.object({ kind: v.literal("sales_price_override"), bookingId: v.id("bookings") }),
  /** A recurring plan's new price from a date. Decided by the Owner. */
  v.object({ kind: v.literal("plan_change"), planId: v.id("recurringPlans"), version: v.number() }),
  /** A proposal version with custom rates, approved as exactly that content. Decided by the Owner. */
  v.object({ kind: v.literal("proposal_rates"), proposalId: v.id("proposals"), version: v.number(), hash: v.string() }),
  // The Sales agent (convex/lib/sales/agentApprovals.ts carries these out).
  /** Send one message the agent prepared, as written, if the conversation has not moved on since. */
  v.object({ kind: v.literal("sales_action"), actionId: v.id("salesActions") }),
  /** Let a quote the agent prepared go to the customer: this exact quote at this exact total. */
  v.object({ kind: v.literal("sales_quote"), quoteId: v.id("salesQuotes"), totalCents: v.number() }),
  // Retention (convex/lib/retention/approvals.ts carries it out).
  /** Carry out one action prepared on a retention case, exactly as prepared, if the case has not moved on since. */
  v.object({ kind: v.literal("retention_action"), actionId: v.id("retentionActions"), stamp: v.string() }),
  // Quality (convex/lib/quality/approvals.ts carries these out).
  /** Send one request Quality prepared (to a cleaner), exactly as prepared, if the evidence has not moved on since. */
  v.object({ kind: v.literal("quality_request"), requestId: v.id("qualityRequests"), stamp: v.string() }),
  /** Adopt one improvement Quality proposed: the change named, carried out by the record's owner. */
  v.object({ kind: v.literal("quality_improvement"), improvementId: v.id("qualityImprovements") }),
  // Care (convex/lib/clientCare/approvals.ts carries it out).
  /** Carry out one step Care prepared on a request, exactly as prepared, if the request and its records have not moved on since. */
  v.object({ kind: v.literal("care_action"), stepId: v.id("careSteps"), stamp: v.string() }),
  // Jobber (convex/jobberActions.ts carries it out).
  /** Carry out one action prepared from Jobber's records, exactly as prepared, if the record hasn't changed since. */
  v.object({ kind: v.literal("jobber_action"), actionId: v.id("jobberActions"), stamp: v.string() }),
  // Prospector (convex/lib/prospector/approvals.ts carries it out).
  /**
   * Send one first prospecting email, exactly as written, to the person it names, if nothing has changed since.
   * `firstReview`: the company's first-email review, which only the Owner decides (docs/prospector/01-decisions.md, decision 7).
   */
  v.object({ kind: v.literal("prospector_outreach"), sequenceId: v.id("prospectorSequences"), stamp: v.string(), firstReview: v.optional(v.boolean()) }),
  /** Hand one interested business to Sales with everything Prospector learned, if it is still Prospector's. */
  v.object({ kind: v.literal("prospector_handoff"), organizationId: v.id("prospectorOrganizations"), sequenceId: v.id("prospectorSequences") }),
  // The company's own workflows (convex/lib/workflows/custom/approvals.ts carries these out).
  /** Carry out one step of a workflow for one record exactly as shown, or answer its question, if nothing about the record has changed since. */
  v.object({ kind: v.literal("workflow_step"), runId: v.id("customWorkflowRuns"), stepId: v.string(), opKey: v.string() }),
  // Marketing (convex/marketingExecution.ts carries it out).
  /**
   * Carry out one external step Marketing prepared (publish a post, create a paused campaign, turn one on or off,
   * change its budget), exactly as prepared, if nothing it rests on has changed. `ownerOnly`: it spends more.
   */
  v.object({ kind: v.literal("marketing_action"), actionId: v.id("marketingActions"), stamp: v.string(), ownerOnly: v.optional(v.boolean()) }),
  /** A tool call the agent runtime proposed: carried out once, exactly as frozen on its step (convex/agents/runtime/approvals.ts). */
  v.object({ kind: v.literal("agent_runtime"), runId: v.id("agentRuns"), stepId: v.id("agentRunSteps"), tool: v.string(), urgent: v.optional(v.boolean()), ownerOnly: v.optional(v.boolean()) }),
);

/** How Dispatch works for this company. Every value is the owner's, with a default in code. */
export const dispatchSettingsValidator = v.object({
  /** Minutes a cleaner has to answer an offer. */
  offerWindowMinutes: v.number(),
  /** Minutes kept free between two jobs for the same cleaner. */
  travelBufferMinutes: v.number(),
  /** How many days ahead Dispatch looks for jobs without a cleaner. */
  lookAheadDays: v.number(),
});

/**
 * The rest of how Dispatch works for this company: messaging, the day of service and recovery. Every
 * value is optional and the Owner's; the defaults are in convex/lib/dispatch/policy.ts.
 */
/**
 * The owner's rule for a cleaner callout as one published revision of the "Cover a cleaner callout" workflow set it
 * (convex/lib/dispatch/coverRule.ts). A coverage request keeps the rule it was opened under.
 */
export const coverRuleValidator = v.object({
  withinHours: v.optional(v.number()),
  maxAttempts: v.optional(v.number()),
  careUpdate: v.optional(v.boolean()),
  /** The workflow revision that set it. */
  revision: v.number(),
  /**
   * On a coverage request only: the cover offer window (dispatchPolicy.backupOfferWindowMinutes) in force when the
   * place was lost, so the whole cover keeps the version it started under. Never set on the company's rule.
   */
  offerMinutes: v.optional(v.number()),
  /** On a coverage request only: the one-setting test it was assigned to and which side. */
  test: v.optional(testTagValidator),
});

export const dispatchPolicyValidator = v.object({
  /** More offers than open slots may go out at once, first to accept gets the slot. Off unless the Owner turns it on. */
  broadcastEnabled: v.optional(v.boolean()),
  /** The most cleaners asked at once for one open slot when broadcasting. */
  broadcastSize: v.optional(v.number()),
  /** Minutes a cleaner has to answer a backup offer after a drop or no-show. */
  backupOfferWindowMinutes: v.optional(v.number()),
  /** Minutes before the start that the reminder goes out. */
  reminderLeadMinutes: v.optional(v.number()),
  /** Minutes after the arrival window closes with no check-in before the cleaner is asked. */
  contactAfterMinutes: v.optional(v.number()),
  /** Minutes after the arrival window closes before the operator is alerted. */
  alertAfterMinutes: v.optional(v.number()),
  /** Minutes after the arrival window closes before a no-show can be declared. */
  noShowAfterMinutes: v.optional(v.number()),
  /** Hours the assigned-job link keeps working after the job's end time, for photos and completion. */
  jobAccessGraceHours: v.optional(v.number()),
  beforePhotosRequired: v.optional(v.number()),
  afterPhotosRequired: v.optional(v.number()),
  /** How a cleaner on a share is paid on a crew job: their share of the whole price, or split across the crew. */
  crewPayMode: v.optional(v.union(v.literal("share_of_whole"), v.literal("split_by_crew"))),
  /** Extra pay for the lead of a crew, as a percentage. */
  leadPremiumPercent: v.optional(v.number()),
  /** Say so when a shift would take a cleaner past this many hours in a week. 0 turns it off. A planning mark, not a payroll rule. */
  weeklyHoursMark: v.optional(v.number()),
  /** Text the before-photo link after check-in. */
  sendBeforePhotoLink: v.optional(v.boolean()),
  // Added with the Residential playbook. What each does, and its default (off), is in convex/lib/dispatch/policy.ts.
  reminderEnabled: v.optional(v.boolean()),
  reconfirmLeadMinutes: v.optional(v.number()),
  departureLeadMinutes: v.optional(v.number()),
  departureFlagMinutes: v.optional(v.number()),
  skipElapsed: v.optional(v.boolean()),
  sendAfterPhotoLink: v.optional(v.boolean()),
  photosPerCleaner: v.optional(v.boolean()),
  texts: v.optional(v.object({ reconfirm: v.optional(v.string()), reminder: v.optional(v.string()), departure: v.optional(v.string()), checkInNudge: v.optional(v.string()) })),
  ranking: v.optional(v.union(v.literal("familiar"), v.literal("weighted"))),
  weights: v.optional(v.object({ proximity: v.number(), rating: v.number(), workload: v.number(), reliability: v.number() })),
  driveTime: v.optional(v.boolean()),
});

/**
 * The Residential playbook as the Owner applied and edited it (convex/lib/dispatch/residential.ts). It lies over the
 * company's own rules for visits at homes only; the rules underneath are never changed by it, so turning it off is a
 * full undo. Every save is kept in the Playbook's history.
 */
export const residentialPlaybookValidator = v.object({
  /** Off: homes run on the company's own rules. What was set is kept, to look at or turn on again. */
  on: v.boolean(),
  revision: v.number(),
  appliedAt: v.number(),
  updatedAt: v.number(),
  updatedBy: v.id("members"),
  settings: v.object({ offerWindowMinutes: v.number(), travelBufferMinutes: v.number() }),
  policy: dispatchPolicyValidator,
  /** When each message step was last switched on. A visit whose time for it had already passed by then is not sent it. */
  since: v.optional(v.object({ reconfirm: v.optional(v.number()), reminder: v.optional(v.number()), departure: v.optional(v.number()) })),
});

/** How a cleaner told us: their link, a text, their own sign-in, or a person recording it for them. */
export const cleanerSaidViaValidator = v.union(v.literal("link"), v.literal("text"), v.literal("my_work"), v.literal("office"));

export const promptValidator = v.object({ cycleAt: v.number(), approvalId: v.optional(v.id("approvals")) });

export const checkInValidator = v.object({
  at: v.number(),
  /** Where the phone said it was, when the cleaner allowed it. Absent means not given, not "at the property". */
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
  accuracyM: v.optional(v.number()),
});

export default defineSchema({
  /**
   * An Owner asked for an integration that is not built yet (convex/integrations.ts). One row per company
   * and integration: asking again keeps the first. It tells Selestial what to build next and promises nothing.
   */
  integrationRequests: defineTable({
    companyId: v.id("companies"),
    integrationId: v.string(),
    requestedBy: v.id("members"),
    requestedAt: v.number(),
  }).index("by_company_integration", ["companyId", "integrationId"]),

  /**
   * The intake record of every uploaded file kept since December 6, 2026 (convex/lib/files/intake.ts):
   * declared type, the inspection's verdict, and whether a scanner ran. Files stored earlier have none.
   */
  fileChecks: defineTable({
    storageId: v.id("_storage"),
    companyId: v.optional(v.id("companies")),
    source: v.string(),
    policy: v.string(),
    fromLink: v.boolean(),
    declaredType: v.string(),
    size: v.number(),
    sha256: v.string(),
    status: v.union(v.literal("checking"), v.literal("not_scanned"), v.literal("clean"), v.literal("scan_failed"), v.literal("rejected"), v.literal("infected"), v.literal("missing")),
    detected: v.optional(v.string()),
    scanner: v.optional(v.string()),
    reason: v.optional(v.string()),
    /** Scans tried again after a failed one (at most SCAN_RETRIES); reset when a person asks for a new check. */
    attempts: v.optional(v.number()),
    checkedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_status_updated", ["status", "updatedAt"])
    // Quarantined files whose contents are still kept: one already deleted keeps its row, and never stands in front of these.
    .index("by_status_deleted_updated", ["status", "deletedAt", "updatedAt"])
    .index("by_company_created", ["companyId", "createdAt"]),

  /**
   * Unsaved edits kept for one person, in one company, on one record (convex/drafts.ts). Written when a save
   * failed or met a newer version, so the edits survive a cleared browser or another device. Never credentials,
   * payment details or file contents: only the form's own fields, capped in size. Gone after 14 days.
   */
  drafts: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    scope: v.string(),
    recordKey: v.string(),
    /** The record's revision the edits started from: a different current one means a conflict to resolve. */
    base: v.number(),
    patch: v.string(),
    savedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_member_record", ["companyId", "memberId", "scope", "recordKey"])
    .index("by_expires", ["expiresAt"]),

  /**
   * When each sign-in session last confirmed its first and second factor (convex/lib/signInFactors.ts).
   * Written only by signInFactors.confirm after it verifies the sign-in service's signature on the session
   * token. Absolute times, so the age keeps counting without new writes. Null means never in that session.
   */
  signInFactors: defineTable({
    tokenIdentifier: v.string(),
    sessionId: v.string(),
    firstFactorAt: v.union(v.number(), v.null()),
    secondFactorAt: v.union(v.number(), v.null()),
    tokenIssuedAt: v.number(),
    recordedAt: v.number(),
  }).index("by_session", ["sessionId"]),

  // ── Selestial staff (convex/lib/trust/staffSchema.ts) ─────────────────────────────────────────────
  ...staffTables,
  ...agentAccessTables,
  // ── Developer access: the invite-only API and its webhooks (convex/lib/developer/schema.ts) ─────
  ...developerTables,
  // ── Messaging consent, the compliance profile, agreements (convex/lib/compliance/schema.ts) ──────
  ...complianceTables,
  // ── Business texting setup (convex/lib/texting/schema.ts) ────────────────────────────────────────
  ...textingTables,
  // ── The cost governor (convex/lib/economics/governor.ts): internal margin control, never an entitlement ──
  ...governorTables,
  ...aiBudgetTables,
  /** Key health runs (convex/keyHealth.ts): whether each provider key works. Verdicts and short words only, never a key. */
  keyChecks: defineTable({
    startedAt: v.number(),
    startedBy: v.id("staff"),
    status: v.union(v.literal("running"), v.literal("done")),
    finishedAt: v.optional(v.number()),
    results: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        group: v.string(),
        names: v.array(v.string()),
        state: v.union(v.literal("passed"), v.literal("failed"), v.literal("warning"), v.literal("not_set"), v.literal("untestable")),
        detail: v.string(),
      }),
    ),
  }).index("by_started", ["startedAt"]),
  ...caseTables,
  ...trustTables,
  ...platformTables,
  // ── Selestial's own acquisition records and Meta delivery (convex/lib/acquisition/schema.ts) ─────────
  ...acquisitionTables,
  ...ghlTrackingTables,
  ...demoVideoTables,
  // ── Selestial's own prospects: the user-acquisition pipeline (convex/lib/prospects/schema.ts) ─────────
  ...testingTables,
  ...prospectTables,
  ...growthTables,
  // ── Selestial's own emails and appointment texts around a booked sales call (convex/lib/demo/sequence/schema.ts) ──
  ...sequenceTables,
  // ── Subscriptions beyond Autumn: release controls, team limits, waitlists (convex/lib/subscriptions/schema.ts) ──
  ...subscriptionTables,

  // ── Public site ────────────────────────────────────────────────────────────────────────────────
  earlyAccessRequests: defineTable({
    name: v.string(),
    email: v.string(),
    company: v.string(),
    focus: v.union(v.literal("Sales"), v.literal("Recruiting"), v.literal("Dispatch"), v.literal("Retention")),
    source: v.string(),
    // The operations assessment (convex/lib/assessment.ts). Absent on requests made before it existed.
    role: v.optional(v.string()),
    businessType: v.optional(v.string()),
    cleaners: v.optional(v.string()),
    monthlyCleans: v.optional(v.string()),
    bookingTool: v.optional(v.string()),
    help: v.optional(v.string()),
    openTo: v.optional(v.string()),
    phone: v.optional(v.string()),
    website: v.optional(v.string()),
    /** Set only when the person ticked the separate box saying they may be texted, and gave a number. */
    smsConsentAt: v.optional(v.number()),
    /** How many times this email has asked. A repeat updates the row instead of adding one. */
    requests: v.number(),
    createdAt: v.number(),
    lastRequestedAt: v.number(),
  }).index("by_email", ["email"]),

  /**
   * Selestial Founding Access (convex/founding.ts, convex/lib/founding/offer.ts). One row per offer id: the
   * shared enrollment window, set once by staff when the campaign is activated and never by a visitor.
   */
  foundingCampaigns: defineTable({
    offerId: v.string(),
    offerVersion: v.string(),
    status: v.union(v.literal("draft"), v.literal("open"), v.literal("closed")),
    enrollmentStartsAt: v.optional(v.number()),
    enrollmentEndsAt: v.optional(v.number()),
    displayTimezone: v.string(),
    activatedBy: v.optional(v.id("staff")),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(v.id("staff")),
    closeReason: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_offer", ["offerId"]),

  /**
   * One founding claim started from the Founding Access page: the business answers, carried into the
   * workspace so the Owner never types them twice. A claim is NOT a founding customer: that is decided by
   * billing alone (earlyOffers claimed, from Autumn's record). `claimKey` is random, carries no personal
   * data, and binds to the first signed-in person who opens it.
   */
  foundingClaims: defineTable({
    claimKey: v.string(),
    offerId: v.string(),
    offerVersion: v.string(),
    companyName: v.string(),
    currentSoftware: v.string(),
    teamSize: v.string(),
    priority: v.string(),
    attribution: v.optional(v.object({ source: v.optional(v.string()), medium: v.optional(v.string()), campaign: v.optional(v.string()) })),
    userId: v.optional(v.string()),
    companyId: v.optional(v.id("companies")),
    attachedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_key", ["claimKey"])
    .index("by_company", ["companyId"])
    .index("by_user", ["userId"]),

  rateLimits: defineTable({ key: v.string(), windowStart: v.number(), count: v.number() }).index("by_key", ["key"]).index("by_window", ["windowStart"]),

  // ── Companies and the people in them ───────────────────────────────────────────────────────────
  companies: defineTable({
    name: v.string(),
    /** IANA name, for example America/Chicago. Availability windows are on this clock. */
    timezone: v.string(),
    /** Agents the owner has paused. Pausing all four pauses everything. */
    pausedAgents: v.array(agentValidator),
    /** Counts every change to the agent policy (permissions, routing, pauses), so a stale preview or tab cannot overwrite a newer one. */
    controlsRevision: v.optional(v.number()),
    dispatch: v.optional(dispatchSettingsValidator),
    dispatchPolicy: v.optional(dispatchPolicyValidator),
    /** The Residential playbook, once an Owner applies it. Read through convex/lib/dispatch/residential.ts only. */
    residentialPlaybook: v.optional(residentialPlaybookValidator),
    /**
     * The owner's rule for a cleaner callout, written only by publishing the "Cover a cleaner callout" workflow
     * (convex/lib/dispatch/coverRule.ts). Read by Dispatch's cover sequence only while `workflows.enabled`.
     */
    coverRule: v.optional(coverRuleValidator),
    /**
     * The owner's rule for following up a sent quote, written only by publishing the "Follow up a sent quote"
     * workflow (convex/lib/sales/quoteRule.ts). Read by Sales' reminder planner only while `workflows.enabled`.
     */
    quoteRule: v.optional(quoteRuleValidator),
    /**
     * The owner's application reminder times, written only by publishing the "Remind applicants to finish" workflow
     * (convex/lib/recruiter/reminderRule.ts). Read by Recruiter's reminder sweep only while `workflows.enabled`.
     */
    applicationReminderRule: v.optional(reminderPinValidator),
    /**
     * The owner's complaint update schedule, written only by publishing the "Handle a client's complaint" workflow
     * (convex/lib/clientCare/complaintRule.ts). Read by Care's complaint path only while `workflows.enabled`.
     */
    complaintRule: v.optional(complaintPinValidator),
    /**
     * The owner's rule for inviting former customers back, written only by publishing the "Invite former customers
     * back" workflow (convex/lib/retention/returnOfferRule.ts). Read by Retention's daily offers run only while
     * `workflows.enabled`. Every offer it prepares still waits for a person's approval.
     */
    returnOfferRule: v.optional(returnOfferPinValidator),
    /**
     * Selestial Workflows for this company (docs/workflows). Off unless Selestial staff switch it on for a demo or
     * pilot company; switching it off stops every behaviour a published workflow added, and the agents carry on as before.
     */
    workflows: v.optional(v.object({ enabled: v.boolean(), changedAt: v.number(), changedBy: v.id("staff"), note: v.optional(v.string()) })),
    /** Set when the company first publishes a workflow of its own, so everyone else is asked nothing about them (lib/workflows/custom/claims.ts). */
    customWorkflows: v.optional(v.boolean()),
    /**
     * Published workflows paused for this company (docs/workflows/08-running-work.md). A paused workflow's rule stays
     * stored, but new work follows the agent's Playbook as if nothing were published; work already started keeps the
     * revision it started under. Resuming brings the published revision back for new work.
     *
     * `held`: work already started waits too, until it is resumed (convex/lib/workflows/running.ts). `stopped`: work
     * already started was ended, and `ended` counts how much; resuming starts new work only. Absent: only paused.
     */
    pausedWorkflows: v.optional(v.array(v.object({ key: workflowKeyValidator, revision: v.number(), at: v.number(), by: v.id("members"), held: v.optional(v.boolean()), stopped: v.optional(v.object({ ended: v.number() })) }))),
    /**
     * One-setting tests running now (docs/workflows/15-one-setting-tests.md), at most one per workflow: the test, the
     * revision it runs against, and the rule its "b" side follows, as JSON in the shape of that workflow's company rule.
     * Written only by convex/workflowsTests.ts. Ignored once a new revision is published.
     */
    workflowTests: v.optional(v.array(v.object({ key: workflowKeyValidator, testId: v.id("workflowTests"), revision: v.number(), rule: v.string() }))),
    recruiter: v.optional(recruiterSettingsValidator),
    /** How the Cleaners workspace works for this company: follow-up rules and who decides personnel requests. */
    cleaners: v.optional(cleanersSettingsValidator),
    /** How Retention works for this company: feedback, the guarantee in the company's words, links and renewals (convex/lib/retention/settings.ts). */
    retention: v.optional(storedRetentionValidator),
    /** How Quality works for this company: request timing and limits, link length, what it may read (convex/lib/quality/settings.ts). */
    quality: v.optional(qualitySettingsValidator),
    /** Field operations: safety guidance for cleaners, what customers are told before a visit (convex/lib/field/schema.ts). */
    fieldOps: v.optional(fieldSettingsValidator),
    /** How Care works for this company: request types, policy, tone, escalation and response times (convex/lib/clientCare/settings.ts). */
    clientCare: v.optional(careSettingsValidator),
    /** The Sales Playbook: voice, what the agent handles, approved answers, follow-up timing, deposits and quote terms (convex/lib/sales/settings.ts). */
    sales: v.optional(salesSettingsValidator),
    /** Where the company works, when appointments may be, and its services (convex/lib/settings/business.ts). */
    businessSettings: v.optional(businessSettingsValidator),
    /** Counts saves of the business settings, so a stale browser tab cannot overwrite a newer save. Absent means zero. */
    settingsRevision: v.optional(v.number()),
    /** The Owner of a company made before setup existed hid "Review your company setup" on Home. Their press, and nothing else, sets it. */
    setupReviewHiddenAt: v.optional(v.number()),
    /**
     * When the services listed under businessSettings were copied into Services (the one catalog
     * since November 16, 2026), by lib/services/fromSettings.ts. Nothing else reads businessSettings.services.
     */
    servicesMigratedAt: v.optional(v.number()),
    /** The sign-in subject of whoever created the company. */
    createdBy: v.optional(v.string()),
    /** Chosen by the creator's browser for one setup, so a create that is sent twice makes one company. */
    setupKey: v.optional(v.string()),
    /**
     * Outside assistants (MCP, docs/mcp/00-architecture.md). `open` is Selestial staff's switch: open unless they
     * closed this company (false); `stoppedAt` is the Owner's stop. Either refuses every assistant's next call.
     */
    assistants: v.optional(
      v.object({
        open: v.optional(v.boolean()),
        changedAt: v.optional(v.number()),
        changedBy: v.optional(v.id("staff")),
        note: v.optional(v.string()),
        stoppedAt: v.optional(v.number()),
        stoppedBy: v.optional(v.id("members")),
        /** The Owner lets Managers connect their own assistants. Off until they say so (docs/mcp/ledger.md, Q2). */
        managers: v.optional(v.boolean()),
      }),
    ),
    /** Single sign-on (docs/foundation/11-single-sign-on.md) is offered to this company. Set only by Selestial staff: each connection is paid for. */
    sso: v.optional(v.object({ open: v.boolean(), changedAt: v.number(), changedBy: v.id("staff"), note: v.optional(v.string()) })),
    /** Set only by Selestial staff. While set, nothing is sent for this company. */
    suspendedAt: v.optional(v.number()),
    /**
     * The Owner paused all of the company's outgoing texts and emails to its contacts (companies.pauseMessaging).
     * Messages wait, held, and go when the Owner resumes. Answers to STOP/HELP/START and sign-in codes still go.
     */
    messagingPause: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.optional(v.string()) })),
    /**
     * Set when Selestial staff start deleting the company (convex/companyDeletion.ts). From then on no
     * member, support session, agent or link page can act for it; the deletion run is the only writer.
     */
    closingAt: v.optional(v.number()),
    /** Set when the deletion finished. The row stays as a tombstone so retained financial records point at something. */
    deletedAt: v.optional(v.number()),
    /**
     * Set while the Selestial plan is unpaid 7 days after the first failed payment (convex/billingLock.ts).
     * The team can't open the workspace; agents, integrations and customer-facing pages keep running.
     * Cleared when the past-due invoice is paid or Selestial lifts it.
     */
    billingLockedAt: v.optional(v.number()),
    /**
     * Set when a lock has lasted 7 days unpaid: every agent is paused and the developer API and knowledge upkeep
     * stop. Customer-facing pages keep working. Cleared, with the agents put back, when the invoice is paid.
     */
    billingStoppedAt: v.optional(v.number()),
    /**
     * The verified plan, copied from Autumn by billing sync (convex/lib/billing) and nothing else. "growth"
     * and "scale" are the retired, staff-set values: they grant nothing and are cleared by
     * billing.clearLegacyPlans.
     */
    plan: v.optional(v.union(v.literal("essentials"), v.literal("operate"), v.literal("expand"), v.literal("recruiter"), v.literal("growth"), v.literal("scale"))),
    /**
     * Agents a company has beyond its plan, and why. Today only Quality, for a company that claimed an
     * early-user place: kept for good, also after its 12 months at $199 (the Owner's decision of November 23,
     * 2026). It still needs an active plan; written only by billing sync (lib/billing/earlyOffer.ts).
     */
    agentBonuses: v.optional(v.array(v.object({ agent: v.literal("quality"), reason: v.literal("early_user"), since: v.number() }))),
    /**
     * Set only by Selestial staff for a test, demo or staff company. It is left out of every public count
     * (the Founding Access "companies have joined" figure) whatever its billing record says.
     */
    excludeFromCounts: v.optional(v.boolean()),
    /** The business answers from a Founding Access claim (foundingClaims), kept for setup to start from. */
    foundingProfile: v.optional(v.object({ currentSoftware: v.string(), teamSize: v.string(), priority: v.string(), offerVersion: v.string() })),
    /** The Owner's named pay tiers (Finance › Team Pay). A job keeps the share that applied when it was worked. */
    payTiers: v.optional(v.array(payTierValidator)),
    /** AI features the Owner switched off. Absent means on, within the plan's allowances. */
    aiFeatures: v.optional(v.object({ imageGeneration: v.optional(v.boolean()), videoGeneration: v.optional(v.boolean()), photoReview: v.optional(v.boolean()), documentSearch: v.optional(v.boolean()), otherChatModels: v.optional(v.boolean()) })),
    /**
     * Sign-in rules the Owner chose for the whole team (convex/teamSecurity.ts). Absent means none beyond
     * the sign-in service's own: small companies never see or set this.
     */
    security: v.optional(v.object({ requireTwoStep: v.boolean(), changedAt: v.number(), changedBy: v.id("members") })),
    /**
     * An Owner's offer to hand the company to a Manager (members.offerOwnership). The Manager accepts it
     * themselves; until then nothing changes. Expires after OWNERSHIP_OFFER_HOURS.
     */
    ownershipOffer: v.optional(v.object({ to: v.id("members"), by: v.id("members"), at: v.number(), expiresAt: v.number() })),
    /**
     * The company whose monthly AI room this workspace uses, when it isn't its own: the first workspace its creator made
     * (convex/lib/aiBudget/ledger.ts). Written once, when it is made or by staff, so a new workspace never brings new room.
     */
    budgetRootId: v.optional(v.id("companies")),
    createdAt: v.number(),
  })
    .index("by_creator_setupKey", ["createdBy", "setupKey"])
    .index("by_services_moved", ["servicesMigratedAt"])
    .index("by_budget_root", ["budgetRootId"]),

  /**
   * The company's operating branches (docs/commercial/06-branches.md). A company with none works as one, as before. The first
   * one made is the main one: every record that names no branch belongs to it, so nothing had to be rewritten.
   */
  branches: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    nameKey: v.string(),
    main: v.boolean(),
    status: v.union(v.literal("active"), v.literal("closed")),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

    members: defineTable({
    companyId: v.id("companies"),
    /** The sign-in subject. Empty until an invited person signs in and joins. */
    userId: v.optional(v.string()),
    /**
     * The sign-in service (token issuer) `userId` came from. Absent on rows bound before it was recorded.
     * A person is only ever re-pointed to a new sign-in by verified email when the service changed
     * (see convex/lib/reconnect.ts); within one service, email never moves a membership.
     */
    userIssuer: v.optional(v.string()),
    email: v.string(),
    name: v.string(),
    role: roleValidator,
    status: memberStatusValidator,
    /**
     * The functional areas this member works in (convex/lib/areas.ts). Absent: every area their role reaches,
     * as before areas existed. Owners are never limited.
     */
    areas: v.optional(v.array(areaValidator)),
    /**
     * The only branches and sites this member works with (convex/lib/branches/scope.ts). Absent: the whole company. An empty
     * one reaches nothing. Held to on every read and change, whatever plan the company is on now.
     */
    scope: v.optional(v.object({ branchIds: v.array(v.id("branches")), propertyIds: v.array(v.id("properties")) })),
    /** What this member may do with workflows (convex/lib/workflows/powers.ts). Absent: what their role always could. */
    workflowPowers: v.optional(v.array(workflowPowerValidator)),
    /** When the getting-started video opened by itself for them (convex/tutorials.ts welcome). It opens once per person. */
    welcomeVideoAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_company_user", ["companyId", "userId"])
    .index("by_company_email", ["companyId", "email"])
    .index("by_company", ["companyId"])
    .index("by_user", ["userId"])
    .index("by_email_status", ["email", "status"]),

  /**
   * An invitation to join a company. It points at the invited members row it will make active. The
   * link's token is never stored: it is the public id plus a signature made with the deployment's
   * secret. Expired is not a status; it is read from expiresAt.
   */
  invitations: defineTable({
    companyId: v.id("companies"),
    /** The invited members row this invitation turns into a membership. */
    memberId: v.id("members"),
    email: v.string(),
    /** The role the person gets on joining. It is never taken from the person accepting. */
    role: grantableRoleValidator,
    /** 128 random bits. Changed on every reissue, which is what stops the old link. */
    publicId: v.string(),
    status: invitationStatusValidator,
    expiresAt: v.number(),
    invitedBy: v.id("members"),
    createdAt: v.number(),
    acceptedAt: v.optional(v.number()),
    acceptedUserId: v.optional(v.string()),
    revokedAt: v.optional(v.number()),
    /** The invitation email. `problem` is words for a person, never a provider's raw response. */
    delivery: v.object({ state: invitationDeliveryStateValidator, at: v.optional(v.number()), problem: v.optional(v.string()) }),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company", ["companyId", "createdAt"])
    .index("by_company_member", ["companyId", "memberId"])
    .index("by_email_status", ["email", "status", "expiresAt"])
    .index("by_delivery", ["delivery.state", "delivery.at"]),

  // ── Customers and properties ───────────────────────────────────────────────────────────────────
  customers: defineTable({
    companyId: v.id("companies"),
    /** The branch this client is with. Absent: wherever its sites are, or else the main one. */
    branchId: v.optional(v.id("branches")),
    name: v.string(),
    kind: workKindValidator,
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    preferences: v.optional(v.string()),
    status: recordStatusValidator,
    createdAt: v.number(),
    // ── Clients (convex/lib/clients). Absent on clients made before it: read with clientFields(). ──
    /** A person or a business. A business's contacts are its people. */
    type: v.optional(v.union(v.literal("person"), v.literal("business"))),
    /** Absent: "active" for an active record, "former" for an archived one. */
    relationship: v.optional(relationshipValidator),
    relationshipNote: v.optional(v.string()),
    relationshipAt: v.optional(v.number()),
    /** The team member responsible for the relationship. */
    accountOwnerId: v.optional(v.id("members")),
    communication: v.optional(communicationValidator),
    /** Owner and Manager only. Never in search, previews or agent summaries. */
    privateNotes: v.optional(v.string()),
    /** Where the client came from: added by a person, a Google lead, an import or a booking. */
    source: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    archivedReason: v.optional(v.string()),
    /** Counts saves. A save names the revision it started from; a different one is refused, never overwritten. */
    revision: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    /** A person who is handling this client's conversation themselves. Agent follow-ups to the client wait. */
    conversationHeld: v.optional(v.object({ by: v.id("members"), since: v.number() })),
    /**
     * The phone in the one form a text arrives from (lib/compliance/recipients.ts phoneKeyOf), so a client is found
     * by the number they text from at any size of company. "" when there is no usable phone. Absent on clients
     * written before it existed, which are found by reading them (customersAtPhone) until filled in.
     */
    phoneKey: v.optional(v.string()),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company_email", ["companyId", "email"])
    .index("by_company_phone_key", ["companyId", "phoneKey"]),

  properties: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    /** The branch that looks after this site. Absent: the client's, or else the main one. */
    branchId: v.optional(v.id("branches")),
    label: v.optional(v.string()),
    address: addressValidator,
    kind: propertyKindValidator,
    /** Gate codes, lockboxes, alarms. Owner and Manager only; a cleaner sees them on an accepted visit. Never in search, previews or agent summaries. */
    accessInstructions: v.optional(v.string()),
    status: recordStatusValidator,
    createdAt: v.number(),
    // ── Clients (convex/lib/clients). ──
    timezone: v.optional(v.string()),
    details: v.optional(propertyDetailsValidator),
    /** For the crew: parking and where to go. Not sensitive. */
    parking: v.optional(v.string()),
    /** For the crew: how this property is cleaned. */
    crewNotes: v.optional(v.string()),
    /** What the client asked for or was told, in their words. */
    clientNotes: v.optional(v.string()),
    /** Owner and Manager only. */
    officeNotes: v.optional(v.string()),
    siteContactId: v.optional(v.id("clientContacts")),
    /**
     * An Owner's or Manager's decision to serve this address although it is outside coverage, or not yet
     * known to be inside it (lib/coverage.ts). Holds only while the address is the one overridden.
     */
    coverageOverride: v.optional(
      v.object({
        by: v.id("members"),
        role: v.union(v.literal("owner"), v.literal("manager")),
        at: v.number(),
        reason: v.string(),
        postalCode: v.string(),
        line1: v.string(),
        /** The coverage answer at the time, in words, so the record says what was overridden. */
        coverageWas: v.string(),
        revokedAt: v.optional(v.number()),
      }),
    ),
    archivedAt: v.optional(v.number()),
    revision: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    /**
     * Where the address is on a map, from the US Census Bureau's public geocoder (lib/field/geo.ts), for the
     * Live Jobs map. Holds only for the address it was found for (`forAddress`): an edited address makes it
     * stale and it is looked up again. A location is not a verification of the address.
     */
    geo: v.optional(v.object({ lat: v.number(), lng: v.number(), source: v.literal("census"), forAddress: v.string(), matched: v.optional(v.string()), at: v.number() })),
    /** The last lookup that found nothing, for this address, so it is not asked again on every sweep. */
    geoMiss: v.optional(v.object({ forAddress: v.string(), at: v.number(), why: v.union(v.literal("no_match"), v.literal("unavailable")) })),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_postal", ["companyId", "address.postalCode"]),

  // ── Cleaners and when they can work ────────────────────────────────────────────────────────────
  cleaners: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    /** Relationship type: employee, independent contractor, or a worker supplied by a subcontractor company. */
    engagement: engagementValidator,
    /**
     * Engagement status, set by a person. The stored value "ready" means the engagement is active; it does
     * not by itself make anyone eligible for a job (lib/cleaners/readiness.ts adds the requirements).
     */
    status: cleanerStatusValidator,
    /** Skills a person confirmed. Dispatch matches a job's required skills against these. */
    /** The branches this cleaner works for. Absent: the main one. */
    branchIds: v.optional(v.array(v.id("branches"))),
    skills: v.array(v.string()),
    /** Postal codes the cleaner works in. Empty means not set yet, which matches nothing. */
    serviceAreas: v.array(v.string()),
    /** Set by the Owner only. No agent reads this to change it. Its history is in payArrangements. */
    pay: v.optional(payValidator),
    createdAt: v.number(),
    // The Cleaners workspace (convex/lib/cleaners/schema.ts). Every field is optional so older rows stay valid.
    /** The subcontractor company this worker works through now. Past ones are in workerAffiliations. */
    subcontractorId: v.optional(v.id("subcontractors")),
    photoStorageId: v.optional(v.id("_storage")),
    /** Areas the cleaner prefers, a subset of serviceAreas. */
    preferredAreas: v.optional(v.array(v.string())),
    /** The longest the cleaner said they will travel to a job. Dispatch has no drive times, so this is shown, not enforced. */
    maxTravelMinutes: v.optional(v.number()),
    /** When the cleaner (or a person for them) last confirmed the weekly availability is still right. */
    availabilityConfirmedAt: v.optional(v.number()),
    /**
     * The mobile number the cleaner proved they hold, by entering a code sent to it, and when. Possession
     * only: agreeing to receive work texts is a separate permission (compliance), never inferred from this.
     */
    phoneVerified: v.optional(v.object({ phone: v.string(), at: v.number() })),
    /** The application this worker was hired from, when Recruiter handed them over. */
    hiredFrom: v.optional(v.id("applications")),
    /** When the engagement status last changed. */
    statusChangedAt: v.optional(v.number()),
    /** Set by an approved rehire restriction. Shown to managers; never sent to the cleaner. */
    rehireRestriction: v.optional(v.object({ until: v.optional(v.number()), requestId: v.id("personnelRequests") })),
    /** Their last answer to a check-in: still available, fewer jobs, a break until a date, or wanting to stop. */
    checkIn: v.optional(v.object({ answer: v.union(v.literal("available"), v.literal("fewer"), v.literal("break"), v.literal("stop")), at: v.number(), until: v.optional(v.number()), note: v.optional(v.string()) })),
    updatedAt: v.optional(v.number()),
    /** Added by a migration and not released yet: no onboarding follow-up or offer reaches them until the Owner releases the team (convex/migration.ts). */
    migration: v.optional(migrationMarkValidator),
    /**
     * The published onboarding version (rules and content) this person's journey follows. Set when they are
     * added; moved only by the Owner's explicit "apply to existing people". Absent: added before versioned
     * rules, and following the company's baseline version (lib/cleaners/records.ts).
     */
    onboardingVersion: v.optional(v.number()),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company_subcontractor", ["companyId", "subcontractorId"]),

  /** A weekly window the cleaner said they can work, on the company's clock. Minutes from midnight. */
  availabilityWindows: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    weekday: v.number(),
    startMinute: v.number(),
    endMinute: v.number(),
  }).index("by_company_cleaner", ["companyId", "cleanerId"]),

  timeOff: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    startsAt: v.number(),
    endsAt: v.number(),
    note: v.optional(v.string()),
    /** Who recorded it: a person, the cleaner from their portal, or their subcontractor company. Absent on older rows (a person). */
    source: v.optional(v.union(v.literal("member"), v.literal("cleaner"), v.literal("subcontractor"))),
    createdAt: v.optional(v.number()),
  })
    .index("by_company_cleaner_end", ["companyId", "cleanerId", "endsAt"])
    /** Calendar reads everyone's time off in a range through this. */
    .index("by_company_end", ["companyId", "endsAt"]),

  // ── Jobs and assignments. Payments are not here and are never inferred from these. ─────────────
  jobs: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    propertyId: v.id("properties"),
    serviceType: v.string(),
    scope: v.string(),
    requiredSkills: v.array(v.string()),
    /** The service template this job was made from, as it was then. Later edits to the template do not reach it. */
    serviceSnapshot: v.optional(serviceSnapshotValidator),
    /** The price of the service in cents, from the company's pricing. It is not a payment. */
    priceCents: v.optional(v.number()),
    startsAt: v.number(),
    endsAt: v.number(),
    status: jobStatusValidator,
    cancelReason: v.optional(v.string()),
    /** How many cleaners the job needs. Absent means one. Accepted crew is counted from assignments, never stored. */
    requiredCrew: v.optional(v.number()),
    /** The cleaner may arrive any time from startsAt until this many minutes later. Absent means at startsAt. */
    arrivalWindowMinutes: v.optional(v.number()),
    /** The service must be finished by this time, for example a guest check-in. */
    hardDeadlineAt: v.optional(v.number()),
    /** What the crew needs to know that is not the scope. Shown to a cleaner only after they accept. */
    instructions: v.optional(v.string()),
    /**
     * The property's details as they were for this visit (lib/properties/requirements.ts), the visit's own
     * changes included. Dispatch, the crew and Quality read these; later edits to the property do not move them.
     */
    placeDetails: v.optional(propertyDetailsValidator),
    /** When the crew reported the service complete. It is a report: not a quality approval, not a payment. */
    completionReportedAt: v.optional(v.number()),
    /**
     * What a person decided about the crew's report. "closed" follows a review. "closed_without_review" is
     * the override: it always carries the reason, and it is kept apart so it is never read as a review.
     * Neither approves a payment or releases a payout.
     */
    completionReview: v.optional(v.object({ decision: v.union(v.literal("closed"), v.literal("closed_without_review")), by: v.id("members"), at: v.number(), note: v.optional(v.string()) })),
    /** Counts every move to another time. Each move is its own news to the client, even back to a time they were once told. */
    scheduleRevision: v.optional(v.number()),
    /** When it was last given another time: a reminder due before that isn't sent, because the client has just been told. */
    movedAt: v.optional(v.number()),
    /** How many times the crew's report was sent back for correction. */
    completionReturns: v.optional(v.number()),
    /** The latest note sent back with the report, shown to the crew on the job page until they report again. */
    completionReturn: v.optional(v.object({ note: v.string(), at: v.number() })),
    /** The checklist template version this visit's checklist was copied from, if any. */
    checklistTemplate: v.optional(v.object({ templateId: v.id("checklistTemplates"), version: v.number() })),
    /** The office changed this visit's own checklist after it was issued, so it is no longer that version as saved. */
    checklistCustomized: v.optional(v.object({ at: v.number(), by: v.id("members") })),
    /** The service plan that booked this visit, and the day of the series it is. */
    planId: v.optional(v.id("servicePlans")),
    planDate: v.optional(v.string()),
    /** The recurring plan it belongs to, of either kind, so a day's recurring visits are read without asking each one (lib/recurring/project.ts). */
    recurring: v.optional(v.object({ on: v.literal(true), ref: v.string() })),
    /**
     * One of several visits a customer bought at once on a booking page: the booking, which visit of how many, and the
     * one invoice that bills them all. Its price is its share of that invoice (lib/booking/purchase.ts).
     */
    purchase: v.optional(v.object({ sessionId: v.id("bookingSessions"), invoiceId: v.optional(v.id("invoices")), name: v.string(), visit: v.number(), of: v.number() })),
    /** Cancelled because a person skipped it (a plan's visit), kept apart from a cancellation. */
    skipped: v.optional(v.boolean()),
    /**
     * A correction visit for a retention case: the visit it corrects, at no charge to the customer. Its
     * price is the basis the crew is paid from and is never invoiced (convex/lib/retention/remedies.ts).
     */
    recovery: v.optional(v.object({ caseId: v.id("retentionCases"), originalJobId: v.optional(v.id("jobs")) })),
    /** Cleaners a person agreed not to send to this visit, for example after a customer asked for someone else. Dispatch does not offer it to them. */
    avoidCleanerIds: v.optional(v.array(v.id("cleaners"))),
    /** Cleaners to ask first when they qualify, such as the cleaner the customer had in the old system. */
    preferredCleanerIds: v.optional(v.array(v.id("cleaners"))),
    /** Written by a migration. While held, Dispatch doesn't offer it and no confirmation is sent (convex/migration.ts). */
    migration: v.optional(migrationMarkValidator),
    /**
     * How to get in, as the customer sent it from their visit link. Shown to Owners, Managers and the accepted
     * crew only, like the property's access instructions; never echoed back on the customer's page.
     */
    customerAccess: v.optional(v.object({ text: v.string(), at: v.number(), linkId: v.optional(v.id("retentionLinks")) })),
    createdAt: v.number(),
  })
    .index("by_company_start", ["companyId", "startsAt"])
    .index("by_company_status_start", ["companyId", "status", "startsAt"])
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_customer_start", ["companyId", "customerId", "startsAt"])
    .index("by_company_property_start", ["companyId", "propertyId", "startsAt"])
    .index("by_company_plan", ["companyId", "planId", "startsAt"])
    .index("by_company_recurring_start", ["companyId", "recurring.on", "startsAt"])
    .index("by_status_start", ["status", "startsAt"]),

  assignments: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    cleanerId: v.id("cleaners"),
    status: assignmentStatusValidator,
    /** What the cleaner was told: the scope and their own pay, kept as offered. */
    scope: v.string(),
    payCents: v.number(),
    offeredAt: v.number(),
    respondBy: v.number(),
    respondedAt: v.optional(v.number()),
    /**
     * How the answer came: the cleaner's own link or text reply, or the office recording it for them. The value report
     * counts only the cleaner's own answers as staffed by Selestial. Unset on answers from before it was kept.
     */
    answeredVia: v.optional(v.union(v.literal("link"), v.literal("text"), v.literal("office"), v.literal("my_work"))),
    endReason: v.optional(v.string()),
    /** Why a cancelled assignment ended. Only "released" counts against offering the same cleaner again. */
    endCause: v.optional(endCauseValidator),
    role: v.optional(crewRoleValidator),
    /** Why this offer was made: a first offer, the next cleaner after a no, or cover for a slot that lost its cleaner. */
    offerKind: v.optional(v.union(v.literal("initial"), v.literal("replacement"), v.literal("backup"))),
    coverageRequestId: v.optional(v.id("coverageRequests")),
    /**
     * The answer window the offer was made with, in minutes, kept when it covers a place lost under an owner's callout
     * rule: a text held for quiet hours then gets exactly this window from when it goes (lib/dispatch/delivery.ts).
     */
    windowMinutes: v.optional(v.number()),
    // The day of service, for an accepted assignment. Each is a recorded fact with its own time.
    checkIn: v.optional(checkInValidator),
    /** The cleaner said they are running late. A communicated delay is not silence. */
    late: v.optional(v.object({ reportedAt: v.number(), etaAt: v.number(), reason: v.optional(v.string()) })),
    /** How far the no-check-in ladder has gone. Absent means it has not started. */
    contact: v.optional(
      v.object({
        stage: v.union(v.literal("contacted"), v.literal("operator_alerted"), v.literal("no_show_suspected")),
        /** When the text asking them was handed to the provider. Absent: nobody has asked them, whatever the stage. */
        contactedAt: v.optional(v.number()),
        alertedAt: v.optional(v.number()),
        suspectedAt: v.optional(v.number()),
      }),
    ),
    /**
     * Questions put to this cleaner that wait for a person's decision (lib/dispatch/prompts.ts). `cycleAt` names what is
     * being asked about, so a new ETA asks afresh. What was sent is on the messages, never here.
     */
    prompts: v.optional(v.object({ missing_check_in: v.optional(promptValidator), reconfirm: v.optional(promptValidator), departure: v.optional(promptValidator) })),
    // What the cleaner said before arriving. Each is its own fact with its own time: accepting is not reconfirming, being
    // on the way is not arriving, and neither says anything about a teammate.
    reconfirmed: v.optional(v.object({ at: v.number(), via: cleanerSaidViaValidator })),
    departed: v.optional(v.object({ at: v.number(), via: cleanerSaidViaValidator, /** The time they gave, when they gave one. */ etaAt: v.optional(v.number()) })),
    /** Nobody had said they were on their way shortly before the start, and the office was told. Not lateness, not a no-show. */
    departureFlaggedAt: v.optional(v.number()),
    reminderQueuedAt: v.optional(v.number()),
    completion: v.optional(v.object({ submittedAt: v.number(), incomplete: v.boolean(), note: v.optional(v.string()) })),
    /** The job's start when this was offered, so an answer about an old time is not held against a new one. */
    jobStartsAt: v.optional(v.number()),
    /**
     * Accepted in another system and moved by a migration: never offered here. The pay is the share recorded
     * there (locked or still provisional), kept as it was, and `acceptedAt` is when the cleaner accepted there.
     */
    imported: v.optional(v.object({ source: v.string(), ref: v.string(), payLocked: v.boolean(), acceptedAt: v.number() })),
  })
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_cleaner_status", ["companyId", "cleanerId", "status"])
    /** A cleaner's offers and visits around a time, however long their history (platform review P2-040). */
    .index("by_company_cleaner_status_start", ["companyId", "cleanerId", "status", "jobStartsAt"])
    /** The company's live offers and visits around a time, in one read (docs/launch/capacity.md). */
    .index("by_company_status_start", ["companyId", "status", "jobStartsAt"])
    // When a cleaner answered and when the crew reported: read in order by the Impact collector.
    .index("by_company_responded", ["companyId", "respondedAt"])
    .index("by_company_reported", ["companyId", "completion.submittedAt"])
    .index("by_status_respondBy", ["status", "respondBy"]),

  // ── Tasks carry the work (brief, section 10) ───────────────────────────────────────────────────
  tasks: defineTable({
    companyId: v.id("companies"),
    /** The responsible agent. */
    agent: agentValidator,
    title: v.string(),
    about: v.optional(aboutValidator),
    /** Names the one piece of work this is (for example dispatch.cover:<job id>), so it is not opened twice. */
    key: v.optional(v.string()),
    /** Set while a person holds the task. The agent does not act on it until it is handed back. */
    withPersonSince: v.optional(v.number()),
    completionCondition: v.string(),
    status: taskStatusValidator,
    /** Set while open. */
    nextAction: v.optional(v.string()),
    /** The deadline for the next action, or for the decision while a person holds it. */
    dueAt: v.number(),
    /** Set while waiting. */
    waitingOn: v.optional(waitingOnValidator),
    followUpAt: v.optional(v.number()),
    /** Set while a person must decide. */
    openQuestion: v.optional(v.string()),
    /** Set when done or cancelled. */
    outcome: v.optional(v.string()),
    /** What started this work, in words. */
    trigger: v.optional(v.string()),
    /** What happens, and who is told, if the deadline passes. */
    escalation: v.optional(v.string()),
    /** Set when Dispatch handed this to another agent's queue. A person works it until that agent exists. */
    handoffTo: v.optional(handoffValidator),
    createdAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_status_due", ["companyId", "status", "dueAt"])
    .index("by_company_agent_status", ["companyId", "agent", "status"])
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_about", ["companyId", "about.id"]),

  // ── Authority (brief, section 7) ───────────────────────────────────────────────────────────────
  /** One row per action the owner has changed. An action with no row is at its starting level. */
  permissions: defineTable({
    companyId: v.id("companies"),
    action: v.string(),
    level: levelValidator,
    /** Money actions only. */
    perActionCents: v.optional(v.number()),
    perDayCents: v.optional(v.number()),
    /**
     * Who decides this action's approvals (Agent Controls). Absent: any Owner or Manager. "owner": Owners only.
     * A member: that person (an Owner or Manager), with `backupMemberId` and any Owner able to decide too.
     */
    approver: v.optional(approverValidator),
    backupMemberId: v.optional(v.id("members")),
    /** A level above Ask me first is temporary until this instant; after it, the action asks first (convex/lib/authority.ts). */
    until: v.optional(v.number()),
    updatedBy: v.id("members"),
    updatedAt: v.number(),
  }).index("by_company_action", ["companyId", "action"]),

  approvals: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    action: v.string(),
    /** What the agent wants to do, and why, in words a person can check. */
    summary: v.string(),
    reason: v.string(),
    /** Exactly what approving will authorize. */
    authorizes: v.optional(v.string()),
    /** What happens if nobody decides in time. */
    ifWaiting: v.optional(v.string()),
    proposal: v.optional(proposalValidator),
    about: v.optional(aboutValidator),
    taskId: v.optional(v.id("tasks")),
    status: approvalStatusValidator,
    decideBy: v.number(),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    /** What the person changed, or why they skipped it. */
    note: v.optional(v.string()),
    /** The reason the person picked from the list offered for this proposal (convex/lib/approvalReasons.ts). */
    reasonCode: v.optional(v.string()),
    /** Reasons the agent wrote for this one proposal, offered before the list for its kind. */
    suggestedReasons: v.optional(v.object({ skip: v.array(v.object({ code: v.string(), label: v.string() })), change: v.array(v.object({ code: v.string(), label: v.string() })) })),
    /** Whether an approved proposal was carried out, checked again at that moment, and why not if not. */
    carriedOut: v.optional(v.object({ ok: v.boolean(), detail: v.string(), at: v.number() })),
    /** When its deciders were reminded that its deadline is near (convex/notifications.ts hourly): once only. */
    expiryRemindedAt: v.optional(v.number()),
    /** The objective whose work asked for this, and the plan revision it ran under (docs/objectives). */
    objective: v.optional(v.object({ objectiveId: v.id("objectives"), revision: v.number() })),
    createdAt: v.number(),
  })
    .index("by_company_status_decideBy", ["companyId", "status", "decideBy"])
    .index("by_company_task", ["companyId", "taskId"])
    .index("by_status_decideBy", ["status", "decideBy"]),

  /**
   * A standing rule a person kept from a reason they gave on an approval, so the agent stops proposing
   * the same thing. Removing it lets the agent propose it again; nothing else changes.
   */
  approvalRules: defineTable({
    companyId: v.id("companies"),
    kind: v.literal("avoid_cleaner_for_customer"),
    cleanerId: v.id("cleaners"),
    customerId: v.id("customers"),
    /** The reason's words, as the person picked them, with any detail they added. */
    why: v.string(),
    approvalId: v.optional(v.id("approvals")),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_created", ["companyId", "createdAt"]),

  // ── Dispatch: messages, links, coverage and the service itself ─────────────────────────────────
  /**
   * One outbound text. The body is stored with the link left out ("{link}"), so no token is ever at rest.
   * Delivery here is only what the provider reported. Nothing records "opened" or "read": nobody knows.
   */
  messages: defineTable({
    companyId: v.id("companies"),
    purpose: v.union(
      v.literal("offer"),
      v.literal("backup_offer"),
      v.literal("assignment_confirmed"),
      v.literal("reminder"),
      v.literal("before_photos"),
      v.literal("after_photos"),
      v.literal("checklist_link"),
      v.literal("check_in_nudge"),
      /** The day before: are you still coming? And shortly before: are you on your way? (lib/dispatch/prompts.ts) */
      v.literal("reconfirm"),
      v.literal("departure_check"),
      v.literal("offer_withdrawn"),
      v.literal("assignment_ended"),
      v.literal("operator_alert"),
      /** The answer to a STOP, HELP or START the person texted (convex/inbound.ts). */
      v.literal("compliance_reply"),
      /** An agent's text to someone whose call to the company's HighLevel number went unanswered (lib/highlevel/ingest.ts). */
      v.literal("missed_call_reply"),
      // Recruiter, to applicants.
      v.literal("application_invitation"),
      v.literal("application_follow_up"),
      v.literal("information_request"),
      v.literal("interview_invitation"),
      v.literal("interview_confirmation"),
      v.literal("interview_reminder"),
      v.literal("hiring_offer"),
      v.literal("application_decline"),
      v.literal("urgent_outreach"),
      /** A reply to something an applicant asked (lib/recruiter/findings.ts). */
      v.literal("applicant_reply"),
      // Finance, to customers: an invoice's pay link, and a reminder about what is due (convex/lib/finance/outbox.ts).
      v.literal("invoice_sent"),
      v.literal("payment_reminder"),
      // Finance, to a cleaner: the private link to their own earnings statement.
      v.literal("earnings_statement"),
      // Cleaners workspace, to cleaners and subcontractor contacts.
      v.literal("portal_invitation"),
      /** Recruiter, once, when a new hire becomes active under the Owner's hiring path (lib/recruiter/match/route.ts). */
      v.literal("worker_welcome"),
      v.literal("onboarding_reminder"),
      v.literal("availability_check"),
      v.literal("idle_check_in"),
      v.literal("verification_code"),
      /** The Owner's own test text from Business texting, to their own confirmed phone (convex/businessTexting.ts). */
      v.literal("texting_test"),
      /** A person on the team writing in a conversation from the Inbox (convex/smsConversations.ts reply). */
      v.literal("conversation_reply"),
      // Clients, to a client: a message a person wrote, now or scheduled (convex/clientConversations.ts).
      v.literal("customer_message"),
      // Booking Experiences, to customers (convex/lib/booking/messages.ts).
      v.literal("booking_confirmation"),
      /** Payment Protection's notices to the customer about their own card and visit (convex/lib/finance/holdNotices.ts). */
      v.literal("payment_protection"),
      v.literal("booking_request_received"),
      v.literal("booking_recovery"),
      /** The code a customer asked for to use their credit on a booking (convex/lib/booking/credit.ts). */
      v.literal("booking_code"),
      // Sales, to customers: booking requests and confirmations, proposals, signing and assessments (convex/lib/sales/outbox.ts).
      v.literal("booking_request"),
      v.literal("booking_confirmed"),
      v.literal("proposal_sent"),
      v.literal("signature_request"),
      v.literal("assessment_link"),
      // The Sales agent, to a person who asked about service (convex/lib/sales/outbox.ts).
      v.literal("sales_reply"),
      v.literal("sales_quote"),
      v.literal("sales_follow_up"),
      v.literal("sales_booking"),
      // Retention, to customers (convex/lib/retention/outbox.ts): feedback, a case update with its private link, and a return offer.
      v.literal("feedback_request"),
      v.literal("care_update"),
      v.literal("return_offer"),
      // Quality, to a cleaner: a focused request for evidence, an answer or an account, with its private link (convex/lib/quality/outbox.ts).
      v.literal("quality_request"),
      v.literal("quality_reminder"),
      // Selestial, to a member of the company: a notification (convex/lib/notify).
      v.literal("member_notice"),
      // Care, to a client: an answer, a question, a confirmation or an update about their request (convex/lib/clientCare/outbox.ts).
      v.literal("client_care_reply"),
      /** The Owner's own test of the company's managed email, to their own sign-in address (convex/managedEmail.ts). */
      v.literal("email_test"),
      // Notices about a visit, a booking or a plan (convex/lib/notices): to the customer, and to a cleaner.
      v.literal("visit_notice"),
      v.literal("crew_notice"),
    ),
    /** Absent means a text. */
    channel: v.optional(v.union(v.literal("sms"), v.literal("email"))),
    /** The second half of a long reply, sent as its own text once this one went (lib/messaging/splitReply.ts). Cleared then. */
    rest: v.optional(v.string()),
    /** This is that second half: the message it follows. */
    continues: v.optional(v.id("messages")),
    /** The text carries a picture a person attached in the Inbox (an inboxMedia row with this messageId). Sent as MMS, from Selestial's own number only. */
    hasMedia: v.optional(v.boolean()),
    subject: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    /** Managed email: the conversation it belongs to (its reply address), and the address it actually went from. */
    emailThreadId: v.optional(v.id("emailThreads")),
    sentFrom: v.optional(v.string()),
    /** The save of Email branding its first attempt used (convex/lib/email/brandingStore.ts). Every retry uses the same one; absent when the company had set none. */
    brandingId: v.optional(v.id("emailBranding")),
    applicationId: v.optional(v.id("applications")),
    applicantId: v.optional(v.id("applicants")),
    applicantLinkId: v.optional(v.id("applicantLinks")),
    /** The provider reported that the address rejected the message. */
    bouncedAt: v.optional(v.number()),
    /** The person marked the email as spam. Kept apart from a bounce: the address works, they don't want it. */
    complainedAt: v.optional(v.number()),
    /** A notification: the member it went to, what it's about, and facts captured when it happened. */
    memberId: v.optional(v.id("members")),
    notice: v.optional(
      v.object({
        event: noticeEventValidator,
        ref: v.optional(v.string()),
        facts: v.optional(noticeFactsValidator),
        /** An email about waiting decisions that lists every one still undecided when it goes (lib/notify/gather.ts). */
        gathered: v.optional(v.boolean()),
        /** The daily recap: each thing agents did since the last one, and how many more there were than it keeps. */
        items: v.optional(v.array(v.object({ event: noticeEventValidator, ref: v.optional(v.string()), key: v.optional(v.string()), facts: v.optional(noticeFactsValidator) }))),
        more: v.optional(v.number()),
      }),
    ),
    cleanerId: v.optional(v.id("cleaners")),
    /**
     * Sales messages: the links the body carries as placeholders, made at the moment of sending from the
     * record each names, so no token is ever at rest and a closed record sends nothing.
     */
    salesLinks: v.optional(v.array(v.object({ placeholder: v.string(), kind: v.union(v.literal("pay"), v.literal("proposal"), v.literal("sign"), v.literal("assess"), v.literal("quote")), id: v.string() }))),
    /** Retention messages: the action the message carries out. Its link, if any, is made at the moment of sending. */
    retentionActionId: v.optional(v.id("retentionActions")),
    /**
     * A follow-up on a Jobber quote (convex/jobberActions.ts): the quote is read again at the moment of sending,
     * and an accepted, converted, declined or archived quote, a reply or a person's own message stops it.
     */
    jobberActionId: v.optional(v.id("jobberActions")),
    /** Quality messages: the request the message carries. Its link is made at the moment of sending. */
    qualityRequestId: v.optional(v.id("qualityRequests")),
    /** Care messages: the request and the step the message carries out, checked again at the moment of sending. */
    careRequestId: v.optional(v.id("careRequests")),
    careStepId: v.optional(v.id("careSteps")),
    /** A message in a Sales conversation: the opportunity it belongs to. */
    opportunityId: v.optional(v.id("salesOpportunities")),
    /** Sent by a step of the company's own workflow (convex/lib/workflows/custom): asked again, at the moment of sending, whether the record still wants it. */
    workflowRunId: v.optional(v.id("customWorkflowRuns")),
    /** Finance messages: the customer and the invoice whose pay link the message carries as "{link}". */
    customerId: v.optional(v.id("customers")),
    invoiceId: v.optional(v.id("invoices")),
    jobId: v.optional(v.id("jobs")),
    assignmentId: v.optional(v.id("assignments")),
    linkId: v.optional(v.id("actionLinks")),
    /** A Cleaners portal or task link the message carries. */
    portalLinkId: v.optional(v.id("portalLinks")),
    followUpId: v.optional(v.id("followUps")),
    /** Client messages: the contact it went to (absent: the client's own phone or email), who wrote it, and what it is about. */
    contactId: v.optional(v.id("clientContacts")),
    authorId: v.optional(v.id("members")),
    /** "agent": an agent drafted it and a person approved it. Agent follow-ups stop when the client replies or a person takes over. */
    draftedBy: v.optional(v.union(v.literal("person"), v.literal("agent"))),
    about: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    /** A follow-up planned for later: held until then, and asked the sending policy again when it is due. */
    scheduledFor: v.optional(v.number()),
    /** Messaging billing: the agent whose work it is (absent: a person or Selestial itself). */
    agent: v.optional(v.string()),
    /** SMS segments and encoding as sent; the provider's count once known. Email: recipients after removing duplicates. */
    segments: v.optional(v.number()),
    encoding: v.optional(v.union(v.literal("gsm7"), v.literal("ucs2"))),
    recipients: v.optional(v.number()),
    /** The route that actually carried it, written when it is handed over (the planned `provider` can change). */
    sentVia: v.optional(v.string()),
    /** Why a held message is waiting: quiet hours, or messaging funds and limits. Held for funds, it is checked again before it goes. */
    holdReason: v.optional(v.union(v.literal("quiet_hours"), v.literal("messaging_balance"), v.literal("messaging_limit"), v.literal("billing_unavailable"), v.literal("messaging_paused"), v.literal("provider_paused"), v.literal("workflow_held"), v.literal("notices_paused"))),
    heldAt: v.optional(v.number()),
    /** A delivery report that arrived before the send was settled; applied when it is. */
    earlyReceipt: v.optional(v.object({ outcome: v.union(v.literal("delivered"), v.literal("failed"), v.literal("bounced"), v.literal("unconfirmed")), problem: v.optional(v.string()), at: v.number(), beforeCarrier: v.optional(v.boolean()), errorCode: v.optional(v.string()) })),
    /** Booking messages: the session whose private link the message carries as "{link}". */
    bookingSessionId: v.optional(v.id("bookingSessions")),
    /** Where on the cleaner pages the link opens, for example "/delay". */
    linkPath: v.optional(v.string()),
    to: v.optional(v.string()),
    body: v.string(),
    /** What this message was owed for (convex/lib/notices): the obligation is one per person and moment, and this is one attempt at it. */
    obligationId: v.optional(v.id("noticeObligations")),
    /** The start time the words name. A visit moved or cancelled since makes them untrue, so they don't go (lib/dispatch/atSend.ts). */
    visitAt: v.optional(v.number()),
    /** The customer's own page for one visit, whose address is made as the message goes (lib/retention/links.ts). */
    careLinkId: v.optional(v.id("retentionLinks")),
    /** How an email is set around its words: what its one button is called, the preview line, and the facts beside them. */
    frame: v.optional(v.object({ action: v.optional(v.string()), preheader: v.optional(v.string()), facts: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))) })),
    /** Names this one message, so a retry or a repeated event never queues it twice. */
    dedupeKey: v.string(),
    /** This text tells a customer how to stop: the one that did it first, for their number (lib/messaging/outbox.ts sayHowToStop). */
    stopLine: v.optional(v.literal(true)),
    status: messageStatusValidator,
    attempts: v.number(),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    /** Why it failed or was not sent, in words. Never a provider's raw response. */
    problem: v.optional(v.string()),
    /** Set when the sending policy refused this text: the policy's code (convex/lib/messaging/policy.ts). */
    refusal: v.optional(v.string()),
    queuedAt: v.number(),
    /** While it waits to go: when its next try is due (a retry, its turn in a busy queue, the end of a hold). `scheduledFor` when it was planned for later. */
    nextTryAt: v.optional(v.number()),
    /** Its try never came, so the sweep gave it another (messaging.ts sweepWaiting). Counted from here, it is given up after an hour. */
    pickedUpAt: v.optional(v.number()),
    attemptedAt: v.optional(v.number()),
    /** The first attempt's time. Telnyx's 24-hour replay window runs from here, whatever later attempts did. */
    firstAttemptedAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
    failedAt: v.optional(v.number()),
    /**
     * The provider took the text and then finalized it without the carrier ever confirming the phone got it
     * (Telnyx `delivery_unconfirmed`). The status stays "sent"; screens say "Delivery not confirmed"
     * (convex/lib/messaging/lifecycle.ts). It is charged like any text the carriers took.
     */
    deliveryUnconfirmedAt: v.optional(v.number()),
    /**
     * A short fingerprint of the exact text the first attempt sent (links included). Link tokens are never
     * stored, so a check with the provider rebuilds the text; when the rebuilt text differs, the same
     * idempotency key would only get a 422, so the check stops and a person decides instead.
     */
    sentFingerprint: v.optional(v.string()),
    /**
     * An unconfirmed text being checked with the provider under its own idempotency key
     * (convex/lib/operations/reconcile.ts). `deadline` is inside the provider's replay window from the
     * first attempt: past it, nothing is sent. `by` names who asked, and the support session if one did.
     */
    reconcile: v.optional(v.object({ requestedAt: v.number(), deadline: v.number(), by: v.string() })),
    /** Telnyx answered a reconciliation with the response it stored: the original send had been accepted. */
    replayedAt: v.optional(v.number()),
    /** A person looked at an unconfirmed message and chose to leave it. It is not checked or tracked again. */
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
  })
    .index("by_company_dedupe", ["companyId", "dedupeKey"])
    .index("by_obligation", ["obligationId"])
    .index("by_company_assignment", ["companyId", "assignmentId"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_queued", ["companyId", "queuedAt"])
    // Messages held until one thing is put right, handed back when it is (lib/inbox/events.ts waitingOn).
    .index("by_company_status_refusal", ["companyId", "status", "refusal", "queuedAt"])
    // When the provider reported it delivered: the Impact collector reads delivered work in order (convex/impact.ts).
    .index("by_company_delivered", ["companyId", "deliveredAt"])
    .index("by_company_application", ["companyId", "applicationId"])
    .index("by_company_invoice", ["companyId", "invoiceId"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "queuedAt"])
    .index("by_company_customer", ["companyId", "customerId", "queuedAt"])
    .index("by_company_care_request", ["companyId", "careRequestId", "queuedAt"])
    .index("by_company_opportunity", ["companyId", "opportunityId", "queuedAt"])
    .index("by_company_member", ["companyId", "memberId", "queuedAt"])
    .index("by_provider_message", ["provider", "providerMessageId"])
    .index("by_company_to", ["companyId", "to", "queuedAt"])
    .index("by_company_to_stop_line", ["companyId", "to", "stopLine"])
    .index("by_status_attempted", ["status", "attemptedAt"])
    /** What is on hold, by when a job is to look at it again (messaging.ts sweepWaiting). */
    .index("by_status_next_try", ["status", "nextTryAt"])
    .index("by_company_hold", ["companyId", "holdReason", "heldAt"])
    .index("by_email_thread", ["emailThreadId", "queuedAt"]),

  /** A provider's delivery report, kept by its id so the same report delivered twice changes nothing twice. */
  providerReceipts: defineTable({
    provider: v.string(),
    eventId: v.string(),
    receivedAt: v.number(),
    /**
     * A delivery report that arrived before its send settled (the report beat the provider's own answer), kept
     * so it is applied when the send settles instead of being lost: the outcome, and what the provider charged.
     */
    early: v.optional(
      v.object({
        providerMessageId: v.string(),
        outcome: v.union(v.literal("delivered"), v.literal("failed"), v.literal("bounced"), v.literal("complained"), v.literal("suppressed"), v.literal("delayed"), v.literal("unconfirmed")),
        problem: v.optional(v.string()),
        providerCost: v.optional(v.number()),
        errorCode: v.optional(v.string()),
        beforeCarrier: v.optional(v.boolean()),
        appliedAt: v.optional(v.number()),
      }),
    ),
    /**
     * A text that was taken in and is still to be handled (convex/inbound.ts): when it came, the text itself, and the stop it
     * asked for when it was one. Taken off as soon as it is handled. `lookAt`: when convex/stuckWork.ts looks at it next, and
     * `tries` how often it has. Without `lookAt` it is no longer tried: a person has it, or is being told.
     */
    waiting: v.optional(
      v.object({
        since: v.number(),
        lookAt: v.optional(v.number()),
        tries: v.optional(v.number()),
        text: v.object(waitingText),
        stop: v.optional(v.object({ suppressionId: v.id("suppressions"), created: v.boolean() })),
      }),
    ),
  })
    .index("by_provider_event", ["provider", "eventId"])
    .index("by_provider_early", ["provider", "early.providerMessageId"])
    .index("by_waiting", ["waiting.lookAt"]),

  /**
   * A link that lets one cleaner do named things for one assignment without signing in. The token is
   * never stored: it is the public id plus a signature made with the deployment's secret.
   */
  actionLinks: defineTable({
    companyId: v.id("companies"),
    publicId: v.string(),
    /**
     * "job": the whole job. "checklist" and "photos": one focus each, texted on their own (the checklist when the
     * cleaner accepts, before and after photos shortly before each is due), so each text opens only what it is for.
     */
    purpose: v.union(v.literal("offer"), v.literal("job"), v.literal("checklist"), v.literal("photos")),
    /** A photos link: the only kind of photo it adds. */
    photoKind: v.optional(v.union(v.literal("before"), v.literal("after"))),
    cleanerId: v.id("cleaners"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    /** The only actions this link may perform. */
    allowed: v.array(v.string()),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokeReason: v.optional(v.string()),
    issuedAt: v.number(),
    /** The last time an action was carried out through this link. Page views are not recorded. */
    lastActionAt: v.optional(v.number()),
    lastAction: v.optional(v.string()),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_assignment", ["companyId", "assignmentId"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_issued", ["companyId", "issuedAt"]),

  /** The Owner's minutes per item for the value report's hours estimate (convex/valueReport.ts). Absent: the defaults. */
  valueAssumptions: defineTable({
    companyId: v.id("companies"),
    minutes: v.record(v.string(), v.number()),
    updatedAt: v.number(),
    updatedBy: v.id("members"),
  }).index("by_company", ["companyId"]),

  coverageRequests: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    /** The assignment whose slot is open again. */
    fromAssignmentId: v.id("assignments"),
    cause: coverageCauseValidator,
    detail: v.optional(v.string()),
    status: coverageStatusValidator,
    openedAt: v.number(),
    /** When a person has to have decided if nobody can cover. */
    decideBy: v.number(),
    filledByAssignmentId: v.optional(v.id("assignments")),
    resolvedAt: v.optional(v.number()),
    /** What was tried and what is left, written when it becomes unresolved. */
    summary: v.optional(v.string()),
    /**
     * The owner's callout rule in force when the place was lost, kept so a later revision never changes cover
     * already under way. Absent: Dispatch's standard cover. Read only while workflows are on for the company.
     */
    rule: v.optional(coverRuleValidator),
    /** The company's own workflow that has this place (convex/lib/workflows/custom). Dispatch asks nobody until its "Find replacement cover" step runs, which sets workflowSearch. */
    workflowRunId: v.optional(v.id("customWorkflowRuns")),
    workflowSearch: v.optional(v.boolean()),
    /** When Care's update for the customer was prepared for review, once cover was confirmed. Set once. */
    careUpdateAt: v.optional(v.number()),
  })
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_status", ["companyId", "status", "openedAt"]),

  /** The job's checklist. The whole crew works the same items; each records who did it. */
  checklistItems: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    order: v.number(),
    section: v.optional(v.string()),
    label: v.string(),
    /** For the crew, from the contract's scope. */
    instruction: v.optional(v.string()),
    /** The task in the client's contract this item is for (convex/lib/commercial/scope.ts). */
    scopeTaskId: v.optional(v.string()),
    requiresPhoto: v.boolean(),
    state: v.union(v.literal("pending"), v.literal("done"), v.literal("skipped")),
    skipReason: v.optional(v.string()),
    byCleanerId: v.optional(v.id("cleaners")),
    at: v.optional(v.number()),
    /** The area it was issued in, when the checklist gave its areas ids (convex/lib/checklist/areas.ts). */
    areaKey: v.optional(v.string()),
    /** Counts every answer, so a screen that shows an older one cannot replace a newer one. */
    revision: v.optional(v.number()),
  }).index("by_company_job", ["companyId", "jobId", "order"]),

  /**
   * The checklist a service starts from. Each change is a new version; a visit keeps the items it was
   * created with, so a change applies to visits scheduled after it and never to work already offered.
   */
  checklistTemplates: defineTable({
    companyId: v.id("companies"),
    /** The service it applies to, matched without regard to case or spacing. */
    serviceKey: v.string(),
    serviceType: v.string(),
    version: v.number(),
    items: v.array(v.object({ label: v.string(), section: v.optional(v.string()), requiresPhoto: v.boolean(), areaId: v.optional(v.string()) })),
    /** Areas with a rule of their own: before and after photos of that area, or the crew lead's confirmation. */
    areas: v.optional(v.array(v.object({ id: v.string(), name: v.string(), photos: v.boolean(), confirm: v.boolean() }))),
    /** Saved in Dispatch rather than copied from the published service. */
    edited: v.optional(v.boolean()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    /** Set when a person stopped using it. Visits already made from it keep their items. */
    retiredAt: v.optional(v.number()),
  }).index("by_company_service_version", ["companyId", "serviceKey", "version"]),

  /** A photo a cleaner uploaded for a job. */
  evidence: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    cleanerId: v.id("cleaners"),
    kind: v.union(v.literal("before"), v.literal("after"), v.literal("item"), v.literal("issue")),
    checklistItemId: v.optional(v.id("checklistItems")),
    /** The issued area a before or after photo is of. Absent: the visit as a whole. */
    areaKey: v.optional(v.string()),
    storageId: v.id("_storage"),
    /** Chosen by the phone for each photo, so an upload retried on a bad connection is kept once. */
    clientKey: v.string(),
    uploadedAt: v.number(),
  })
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_assignment_key", ["companyId", "assignmentId", "clientKey"])
    // So an upload already kept as evidence is never deleted through another link (lib/uploads.ts).
    .index("by_storage", ["storageId"])
    // Every photo one cleaner uploaded, for erasing them (platform review P2-087).
    .index("by_company_cleaner", ["companyId", "cleanerId"]),

  /**
   * Something a cleaner reported from the job: an unexpected condition, work left incomplete, or a
   * request to add to the scope. A request is only a request. Nothing here charges a customer.
   */
  jobReports: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    cleanerId: v.id("cleaners"),
    kind: v.union(v.literal("condition"), v.literal("addon_request"), v.literal("incomplete")),
    text: v.string(),
    status: v.union(v.literal("awaiting_decision"), v.literal("acknowledged"), v.literal("approved"), v.literal("declined")),
    /** What the cleaner chose in "Report an issue" (lib/field/issues.ts). Absent on reports made before it. */
    category: v.optional(literals(ISSUE_CATEGORIES)),
    urgency: v.optional(literals(ISSUE_URGENCIES)),
    /** Whether the cleaner said work can go on. */
    canContinue: v.optional(v.boolean()),
    /** Who owns the response, named when the report was made. */
    owner: v.optional(v.union(v.literal("dispatch"), v.literal("customer-care"), v.literal("sales"), v.literal("quality"), v.literal("owner"))),
    /** Set after the crew submitted: a report that may reopen Quality's review. */
    afterSubmission: v.optional(v.boolean()),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    decisionNote: v.optional(v.string()),
    taskId: v.optional(v.id("tasks")),
    createdAt: v.number(),
  }).index("by_company_job", ["companyId", "jobId"]),

  /**
   * A cleaner's text, read against the visits they are on or were offered. The reading is a proposal:
   * it is checked against the record before anything changes, and a person decides anything unclear.
   * Only an excerpt of the text is kept, with any link taken out.
   */
  replyReadings: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    excerpt: v.string(),
    receivedAt: v.number(),
    status: v.union(v.literal("reading"), v.literal("proposed"), v.literal("applied"), v.literal("unclear"), v.literal("dismissed"), v.literal("not_applied")),
    reader: v.optional(v.string()),
    intent: v.optional(v.union(v.literal("accept_offer"), v.literal("decline_offer"), v.literal("on_the_way"), v.literal("running_late"), v.literal("cannot_attend"), v.literal("confirm_attendance"), v.literal("other"))),
    assignmentId: v.optional(v.id("assignments")),
    etaMinutes: v.optional(v.number()),
    reason: v.optional(v.string()),
    /** What happened when it was applied, or why it could not be. */
    outcome: v.optional(v.string()),
    taskId: v.optional(v.id("tasks")),
    decidedAt: v.optional(v.number()),
  })
    .index("by_status_received", ["status", "receivedAt"])
    .index("by_company_received", ["companyId", "receivedAt"])
    .index("by_company_cleaner_received", ["companyId", "cleanerId", "receivedAt"])
    .index("by_company_task", ["companyId", "taskId"]),

  /** One use of one Dispatch tool: who or what allowed it, what went in, what came out, what it touched. */
  toolRuns: defineTable({
    companyId: v.id("companies"),
    tool: v.string(),
    /** Names this one use, so the same call made twice is carried out once. */
    idempotencyKey: v.string(),
    actor: actorValidator,
    /** The permission it ran under and the level at that moment, or "read" for a tool that changes nothing. */
    authorization: v.string(),
    input: v.string(),
    outcome: v.union(v.literal("done"), v.literal("proposed"), v.literal("refused")),
    result: v.string(),
    jobId: v.optional(v.id("jobs")),
    assignmentId: v.optional(v.id("assignments")),
    applicationId: v.optional(v.id("applications")),
    /** A Retention tool: the case it was run on. */
    caseId: v.optional(v.id("retentionCases")),
    /** A Quality tool: the case it was run on. */
    qualityCaseId: v.optional(v.id("qualityCases")),
    at: v.number(),
  })
    .index("by_company_case", ["companyId", "caseId", "at"])
    .index("by_company_key", ["companyId", "idempotencyKey"])
    .index("by_company_application", ["companyId", "applicationId", "at"])
    .index("by_company_job", ["companyId", "jobId", "at"]),

  // ── Recruiter: hiring needs, applicants, applications and everything that hangs off them ───────
  ...recruiterTables,
  ...applicantBriefTables,
  ...onboardingTables,
  ...matchTables,
  ...marketingTables,
  // Prospector, the company's commercial acquisition agent. Nothing here is Selestial's own Growth (docs/prospector).
  ...prospectorTables,
  ...calendarTables,

  // ── Company Chat: conversations, runs, action receipts, drafts and confirmed knowledge ─────────
  ...chatTables,
  ...agreementTables,
  ...googleTables,
  ...connectorTables,
  ...jobberTables,
  ...quickbooksTables,
  ...ssoTables,
  ...auditTables,
  ...configureTables,
  // ── Launch: what the Owner approved after setup, published piece by piece (convex/lib/launch/schema.ts) ─
  ...launchTables,
  ...quoTables,
  ...inboxTables,
  ...highlevelTables,
  // The shared agent runtime: runs, steps, settings, daily usage and memory (convex/agents).
  ...agentRuntimeTables,
  ...collabTables,
  // ── Selestial Workflows: drafts, published revisions and Test runs (convex/lib/workflows/schema.ts) ──
  ...workflowTables,
  ...customWorkflowTables,
  ...planTables,
  ...objectiveTables,
  ...researchTables,
  ...mcpTables,
  ...providerTables,
  ...intelligenceTables,
  ...learningTables,
  ...agentChatTables,
  ...migrationTables,
  // ── Cleaners: subcontractors, requirements, crews, portal, follow-ups, coaching, personnel ──────
  ...cleanersTables,
  ...clientsTables,

  // ── The AI layer: usage, model settings, Creative Studio, generation allowances, search index ──
  ...aiTables,
  ...creativeTables,

  // ── Company Knowledge (docs/knowledge/00-architecture.md) ─────────────────────────────────────
  ...knowledgeTables,
  ...billingTables,
  ...cancellationTables,
  ...demoTables,
  ...presenterTables,
  ...messagingTables,
  // What each person was owed word of, and what became of it (convex/lib/notices).
  ...noticeTables,
  ...impactTables,
  ...performanceTables,
  // Services (convex/lib/services/schema.ts).
  ...servicesTables,

  // ── Finance: the cleaning company's own money, never Selestial's subscription (convex/lib/finance) ─
  ...financeTables,
  // ── Booking Experiences (convex/lib/booking/schema.ts) ───────────────────────────────────────────
  ...bookingTables,

  // ── Sales: the booking and proposal workspace and what it commits the company to (convex/lib/sales) ─
  ...salesTables,
  ...commercialTables,
  ...recurringTables,
  ...notifyTables,
  ...emailBrandingTables,
  ...setupTables,
  // ── Activation: the first batch of agent work an Owner starts, and the in-app notification inbox ──
  ...activationTables,
  // ── Retention: signals, cases, actions, feedback and customer links (convex/lib/retention/schema.ts) ─
  ...retentionTables,
  // ── Quality: standards, reviews, cases, findings, requests, corrections, improvements, runs, communications (convex/lib/quality/schema.ts) ─
  ...qualityTables,
  ...fieldTables,
  ...mobileTables,
  // ── Care: requests, the messages it read, their history, its steps and its runs (convex/lib/clientCare/schema.ts) ─
  ...clientCareTables,
  // ── Migration: tutorials for moving in, and records brought from another system (convex/lib/tutorials, lib/migration) ─
  ...tutorialTables,
  ...docsTables,
  // ── Release notes: product news, its approvals and its delivery (convex/lib/releases/schema.ts) ─
  ...releaseTables,
  ...searchVisibilityTables,
  ...formVerificationTables,
  // ── Operations: incidents, their history, and when each monitoring check last ran (convex/lib/operations) ─
  ...operationsTables,
  // ── Admin Support Sessions: staff inside a company, for a reason and a time (convex/lib/support) ─────
  ...supportTables,
  ...securityTables,
  ...supportRequestTables,
  ...supportEmailTables,
  ...assistantTables,
  ...fixTables,

  // ── Agent Controls: policy history and money allowances (convex/lib/controls/schema.ts) ─────────
  ...controlsTables,

  // ── Selestial Partners: affiliate identity, attribution, commission ledger, payouts (convex/lib/partners/schema.ts)
  ...partnerTables,
  ...foundingPartnerTables,

  // ── Managed business email: identities, settings, conversations, received mail, domains (convex/lib/email/managedSchema.ts)
  ...managedEmailTables,

  // ── Playbook versions: each Playbook save with the stored settings before and after it ────────
  playbookVersions: defineTable({
    companyId: v.id("companies"),
    /** Which Playbook: sales, retention, quality, care, dispatch or recruiter. */
    agent: v.string(),
    memberId: v.optional(v.id("members")),
    /** The agent's stored settings just before and just after the save, exactly as stored. */
    before: v.any(),
    after: v.any(),
    at: v.number(),
  }).index("by_company_agent_at", ["companyId", "agent", "at"]),

  // ── Events: append-only ────────────────────────────────────────────────────────────────────────
  events: defineTable({
    companyId: v.id("companies"),
    /** thing.what_happened, for example assignment.accepted. */
    type: v.string(),
    actor: actorValidator,
    subject: subjectValidator,
    /** The subject's id again, so one record's history can be read through an index. */
    subjectId: v.string(),
    data: v.optional(eventDataValidator),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_subject_at", ["companyId", "subjectId", "at"]),
});
