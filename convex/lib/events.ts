/**
 * The append-only event log (brief, section 9). This is the only place that writes an event, and nothing
 * changes or removes one; convex/guard.test.ts checks both. Rows hold ids, kinds and small facts, never
 * message text.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { agentValidator } from "./statuses";
import { NOTICE_EVENT_TYPES, noticesForEvent } from "./notify/fromEvents";
import { closeHandoff, HANDOFF_CONNECTED } from "./setup/handoff";
import { ACTIVATION_WAKE_TYPES, wakeActivation } from "./activation/wake";
import { noteRecruiterActivated } from "./acquisition/journey";
import { noteRecordChange } from "./developer/records";
import { EVENT_TRIGGERS, runForEvent } from "../agents/triggers/events";
import { ACTIVATE_ON, activateAfterOnboarding } from "../intelligence/activation";
import { CONTRACT_EVENTS, trackContract } from "../intelligence/contracts";
import { OUTCOME_EVENTS, trackOutcome } from "../intelligence/outcomes";
import { noticeObjectives } from "./objectives/notice";
import { copySecurityEvent } from "./security/record";
import { MOBILE_EVENT_TYPES, mobileNoticesForEvent } from "./mobile/push";

export const actorValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("agent"), agent: agentValidator }),
  v.object({ kind: v.literal("system") }),
  /** A cleaner acting through an action link. The link is the authorization; the cleaner id says who it was issued to. */
  v.object({ kind: v.literal("cleaner"), cleanerId: v.id("cleaners"), linkId: v.id("actionLinks") }),
  /** An applicant acting through an applicant link. */
  v.object({ kind: v.literal("applicant"), applicantId: v.id("applicants"), linkId: v.id("applicantLinks") }),
  /** A cleaner acting through their Cleaners portal or a task link. */
  v.object({ kind: v.literal("cleaner_portal"), cleanerId: v.id("cleaners"), linkId: v.id("portalLinks") }),
  /** A subcontractor company's authorized contact acting through their portal link. */
  v.object({ kind: v.literal("subcontractor_contact"), subcontractorId: v.id("subcontractors"), linkId: v.id("portalLinks") }),
  /** A customer acting through a Retention link. The link is the authorization; the customer id says who it was issued to. */
  v.object({ kind: v.literal("customer"), customerId: v.id("customers"), linkId: v.id("retentionLinks") }),
  /** A cleaner or customer answering a Quality request through its private link. The request names who it was issued to. */
  v.object({ kind: v.literal("quality_link"), requestId: v.id("qualityRequests") }),
  /** A cleaner signed in to My Work. The binding is the authorization; it names one cleaner in one company. */
  v.object({ kind: v.literal("cleaner_account"), cleanerId: v.id("cleaners"), accountId: v.id("cleanerAccounts") }),
  /**
   * An integration the Owner connected, acting through the Selestial API with one of its keys
   * (convex/lib/developer/schema.ts). Never a member, an agent or Selestial: what it sent is its own.
   */
  v.object({ kind: v.literal("integration"), connectionId: v.id("integrationConnections"), apiKeyId: v.optional(v.id("apiKeys")) }),
);
export type Actor = typeof actorValidator.type;

export const subjectValidator = v.union(
  v.object({ table: v.literal("companies"), id: v.id("companies") }),
  v.object({ table: v.literal("members"), id: v.id("members") }),
  v.object({ table: v.literal("invitations"), id: v.id("invitations") }),
  v.object({ table: v.literal("customers"), id: v.id("customers") }),
  v.object({ table: v.literal("properties"), id: v.id("properties") }),
  v.object({ table: v.literal("cleaners"), id: v.id("cleaners") }),
  v.object({ table: v.literal("jobs"), id: v.id("jobs") }),
  v.object({ table: v.literal("assignments"), id: v.id("assignments") }),
  v.object({ table: v.literal("tasks"), id: v.id("tasks") }),
  v.object({ table: v.literal("approvals"), id: v.id("approvals") }),
  v.object({ table: v.literal("permissions"), id: v.id("permissions") }),
  v.object({ table: v.literal("messages"), id: v.id("messages") }),
  v.object({ table: v.literal("actionLinks"), id: v.id("actionLinks") }),
  v.object({ table: v.literal("coverageRequests"), id: v.id("coverageRequests") }),
  // Messaging consent and the compliance profile (convex/lib/compliance/schema.ts).
  v.object({ table: v.literal("complianceProfiles"), id: v.id("complianceProfiles") }),
  v.object({ table: v.literal("consentDisclosures"), id: v.id("consentDisclosures") }),
  v.object({ table: v.literal("contactPermissions"), id: v.id("contactPermissions") }),
  v.object({ table: v.literal("suppressions"), id: v.id("suppressions") }),
  v.object({ table: v.literal("agreementAcceptances"), id: v.id("agreementAcceptances") }),
  v.object({ table: v.literal("dataExports"), id: v.id("dataExports") }),
  v.object({ table: v.literal("deletionRecords"), id: v.id("deletionRecords") }),
  v.object({ table: v.literal("hiringNeeds"), id: v.id("hiringNeeds") }),
  v.object({ table: v.literal("applicationForms"), id: v.id("applicationForms") }),
  v.object({ table: v.literal("applicants"), id: v.id("applicants") }),
  v.object({ table: v.literal("applications"), id: v.id("applications") }),
  v.object({ table: v.literal("mailboxConnections"), id: v.id("mailboxConnections") }),
  v.object({ table: v.literal("sourceMessages"), id: v.id("sourceMessages") }),
  v.object({ table: v.literal("applicantLinks"), id: v.id("applicantLinks") }),
  v.object({ table: v.literal("screenings"), id: v.id("screenings") }),
  v.object({ table: v.literal("interviews"), id: v.id("interviews") }),
  v.object({ table: v.literal("hiringOffers"), id: v.id("hiringOffers") }),
  v.object({ table: v.literal("onboardingHandoffs"), id: v.id("onboardingHandoffs") }),
  // Calendar's own records (convex/lib/calendar/schema.ts).
  v.object({ table: v.literal("calendarEvents"), id: v.id("calendarEvents") }),
  v.object({ table: v.literal("squareConnections"), id: v.id("squareConnections") }),
  // Company agreements (convex/lib/agreements/schema.ts).
  v.object({ table: v.literal("agreements"), id: v.id("agreements") }),
  v.object({ table: v.literal("agreementTemplates"), id: v.id("agreementTemplates") }),
  v.object({ table: v.literal("agreementSignatureRequests"), id: v.id("agreementSignatureRequests") }),
  v.object({ table: v.literal("agreementFiles"), id: v.id("agreementFiles") }),
  // Cleaners (convex/lib/cleaners/schema.ts).
  v.object({ table: v.literal("subcontractors"), id: v.id("subcontractors") }),
  v.object({ table: v.literal("requirementDefinitions"), id: v.id("requirementDefinitions") }),
  v.object({ table: v.literal("workerRequirements"), id: v.id("workerRequirements") }),
  v.object({ table: v.literal("crews"), id: v.id("crews") }),
  v.object({ table: v.literal("portalLinks"), id: v.id("portalLinks") }),
  v.object({ table: v.literal("followUps"), id: v.id("followUps") }),
  v.object({ table: v.literal("coachingNotes"), id: v.id("coachingNotes") }),
  v.object({ table: v.literal("recordDisputes"), id: v.id("recordDisputes") }),
  v.object({ table: v.literal("personnelRequests"), id: v.id("personnelRequests") }),
  v.object({ table: v.literal("skillClaims"), id: v.id("skillClaims") }),
  // Company Chat (convex/lib/chat/schema.ts).
  v.object({ table: v.literal("chatArtifacts"), id: v.id("chatArtifacts") }),
  v.object({ table: v.literal("textingRequests"), id: v.id("textingRequests") }),
  v.object({ table: v.literal("companyKnowledge"), id: v.id("companyKnowledge") }),
  v.object({ table: v.literal("knowledgeEntries"), id: v.id("knowledgeEntries") }),
  v.object({ table: v.literal("knowledgeSources"), id: v.id("knowledgeSources") }),
  v.object({ table: v.literal("knowledgeReviews"), id: v.id("knowledgeReviews") }),
  v.object({ table: v.literal("knowledgeCollections"), id: v.id("knowledgeCollections") }),
  // Creative Studio (convex/lib/ai/schema.ts).
  v.object({ table: v.literal("mediaAssets"), id: v.id("mediaAssets") }),
  v.object({ table: v.literal("mediaJobs"), id: v.id("mediaJobs") }),
  // Plans and credits (convex/lib/billing/schema.ts).
  v.object({ table: v.literal("billingAccounts"), id: v.id("billingAccounts") }),
  v.object({ table: v.literal("billingDunning"), id: v.id("billingDunning") }),
  v.object({ table: v.literal("aiExecutions"), id: v.id("aiExecutions") }),
  v.object({ table: v.literal("billingIntents"), id: v.id("billingIntents") }),
  v.object({ table: v.literal("billingCardSetups"), id: v.id("billingCardSetups") }),
  v.object({ table: v.literal("billingRequests"), id: v.id("billingRequests") }),
  v.object({ table: v.literal("billingDisputes"), id: v.id("billingDisputes") }),
  v.object({ table: v.literal("billingCardChecks"), id: v.id("billingCardChecks") }),
  v.object({ table: v.literal("messagingCharges"), id: v.id("messagingCharges") }),
  v.object({ table: v.literal("messagingTopUps"), id: v.id("messagingTopUps") }),
  v.object({ table: v.literal("messagingAttention"), id: v.id("messagingAttention") }),
  v.object({ table: v.literal("agentAccessRequests"), id: v.id("agentAccessRequests") }),
  // Quality (convex/lib/quality/schema.ts).
  v.object({ table: v.literal("qualityStandards"), id: v.id("qualityStandards") }),
  v.object({ table: v.literal("qualityReviews"), id: v.id("qualityReviews") }),
  v.object({ table: v.literal("timeEntries"), id: v.id("timeEntries") }),
  v.object({ table: v.literal("timeCorrections"), id: v.id("timeCorrections") }),
  v.object({ table: v.literal("cleanerAccounts"), id: v.id("cleanerAccounts") }),
  v.object({ table: v.literal("qualityCases"), id: v.id("qualityCases") }),
  v.object({ table: v.literal("qualityFindings"), id: v.id("qualityFindings") }),
  v.object({ table: v.literal("qualityRequests"), id: v.id("qualityRequests") }),
  v.object({ table: v.literal("qualitySubmissions"), id: v.id("qualitySubmissions") }),
  v.object({ table: v.literal("qualityCorrections"), id: v.id("qualityCorrections") }),
  v.object({ table: v.literal("qualityImprovements"), id: v.id("qualityImprovements") }),
  v.object({ table: v.literal("qualityConnections"), id: v.id("qualityConnections") }),
  v.object({ table: v.literal("qualityComms"), id: v.id("qualityComms") }),
  v.object({ table: v.literal("qualityAssociations"), id: v.id("qualityAssociations") }),
  // A company's own HighLevel sub-account (convex/highlevel.ts).
  v.object({ table: v.literal("highlevelConnections"), id: v.id("highlevelConnections") }),
  v.object({ table: v.literal("highlevelMessages"), id: v.id("highlevelMessages") }),
  v.object({ table: v.literal("highlevelContacts"), id: v.id("highlevelContacts") }),
  // Admin Support Sessions (convex/lib/support/schema.ts).
  v.object({ table: v.literal("supportGrants"), id: v.id("supportGrants") }),
  v.object({ table: v.literal("supportSessions"), id: v.id("supportSessions") }),
  // Services (convex/lib/services/schema.ts).
  v.object({ table: v.literal("services"), id: v.id("services") }),
  v.object({ table: v.literal("serviceChanges"), id: v.id("serviceChanges") }),
  v.object({ table: v.literal("propertyPrices"), id: v.id("propertyPrices") }),
  v.object({ table: v.literal("serviceImports"), id: v.id("serviceImports") }),
  v.object({ table: v.literal("researchBriefs"), id: v.id("researchBriefs") }),
  // Finance: the company's own money (convex/lib/finance/schema.ts).
  v.object({ table: v.literal("invoices"), id: v.id("invoices") }),
  v.object({ table: v.literal("payments"), id: v.id("payments") }),
  v.object({ table: v.literal("refunds"), id: v.id("refunds") }),
  v.object({ table: v.literal("invoiceCredits"), id: v.id("invoiceCredits") }),
  v.object({ table: v.literal("stripeAccounts"), id: v.id("stripeAccounts") }),
  v.object({ table: v.literal("financeSettings"), id: v.id("financeSettings") }),
  v.object({ table: v.literal("financeMessages"), id: v.id("financeMessages") }),
  v.object({ table: v.literal("earnings"), id: v.id("earnings") }),
  v.object({ table: v.literal("teamPayments"), id: v.id("teamPayments") }),
  v.object({ table: v.literal("tips"), id: v.id("tips") }),
  v.object({ table: v.literal("statementLinks"), id: v.id("statementLinks") }),
  v.object({ table: v.literal("expenses"), id: v.id("expenses") }),
  v.object({ table: v.literal("expenseRules"), id: v.id("expenseRules") }),
  v.object({ table: v.literal("expenseImports"), id: v.id("expenseImports") }),
  // Booking Experiences (convex/lib/booking/schema.ts).
  v.object({ table: v.literal("bookingExperiences"), id: v.id("bookingExperiences") }),
  v.object({ table: v.literal("bookingSessions"), id: v.id("bookingSessions") }),
  v.object({ table: v.literal("bookingSettings"), id: v.id("bookingSettings") }),
  // Sales: bookings, quotes, recurring plans and proposals (convex/lib/sales/schema.ts).
  v.object({ table: v.literal("salesOpportunities"), id: v.id("salesOpportunities") }),
  v.object({ table: v.literal("salesDrafts"), id: v.id("salesDrafts") }),
  v.object({ table: v.literal("salesQuotes"), id: v.id("salesQuotes") }),
  // The Sales agent (convex/lib/sales/agentSchema.ts).
  v.object({ table: v.literal("salesActions"), id: v.id("salesActions") }),
  v.object({ table: v.literal("salesFollowUps"), id: v.id("salesFollowUps") }),
  v.object({ table: v.literal("salesBatches"), id: v.id("salesBatches") }),
  v.object({ table: v.literal("bookings"), id: v.id("bookings") }),
  v.object({ table: v.literal("recurringPlans"), id: v.id("recurringPlans") }),
  v.object({ table: v.literal("proposals"), id: v.id("proposals") }),
  v.object({ table: v.literal("assessments"), id: v.id("assessments") }),
  v.object({ table: v.literal("serviceSetups"), id: v.id("serviceSetups") }),
  // Retention (convex/lib/retention/schema.ts).
  v.object({ table: v.literal("retentionCases"), id: v.id("retentionCases") }),
  // Care (convex/lib/clientCare/schema.ts).
  v.object({ table: v.literal("careRequests"), id: v.id("careRequests") }),
  v.object({ table: v.literal("careSteps"), id: v.id("careSteps") }),
  v.object({ table: v.literal("retentionSignals"), id: v.id("retentionSignals") }),
  v.object({ table: v.literal("retentionActions"), id: v.id("retentionActions") }),
  v.object({ table: v.literal("retentionFeedback"), id: v.id("retentionFeedback") }),
  v.object({ table: v.literal("retentionLinks"), id: v.id("retentionLinks") }),
  v.object({ table: v.literal("servicePlans"), id: v.id("servicePlans") }),
  // Guided cleaner onboarding (convex/lib/cleaners/onboarding.ts).
  v.object({ table: v.literal("onboardingConfigs"), id: v.id("onboardingConfigs") }),
  v.object({ table: v.literal("cancelFlows"), id: v.id("cancelFlows") }),
  v.object({ table: v.literal("retentionOffers"), id: v.id("retentionOffers") }),
  // Marketing (convex/lib/marketing/schema.ts).
  v.object({ table: v.literal("marketingSetups"), id: v.id("marketingSetups") }),
  v.object({ table: v.literal("marketingCampaigns"), id: v.id("marketingCampaigns") }),
  v.object({ table: v.literal("marketingContentItems"), id: v.id("marketingContentItems") }),
  v.object({ table: v.literal("marketingResearch"), id: v.id("marketingResearch") }),
  v.object({ table: v.literal("marketingReviews"), id: v.id("marketingReviews") }),
  v.object({ table: v.literal("marketingHandoffs"), id: v.id("marketingHandoffs") }),
  v.object({ table: v.literal("marketingConnections"), id: v.id("marketingConnections") }),
  v.object({ table: v.literal("marketingImports"), id: v.id("marketingImports") }),
  v.object({ table: v.literal("marketingRuns"), id: v.id("marketingRuns") }),
  // Prospector (convex/lib/prospector/schema.ts).
  v.object({ table: v.literal("prospectorSettings"), id: v.id("prospectorSettings") }),
  v.object({ table: v.literal("prospectorOrganizations"), id: v.id("prospectorOrganizations") }),
  v.object({ table: v.literal("prospectorContacts"), id: v.id("prospectorContacts") }),
  v.object({ table: v.literal("prospectorRuns"), id: v.id("prospectorRuns") }),
  v.object({ table: v.literal("prospectorProviders"), id: v.id("prospectorProviders") }),
  v.object({ table: v.literal("prospectorSequences"), id: v.id("prospectorSequences") }),
  v.object({ table: v.literal("prospectorMessages"), id: v.id("prospectorMessages") }),
  v.object({ table: v.literal("prospectorImports"), id: v.id("prospectorImports") }),
  v.object({ table: v.literal("prospectorExclusions"), id: v.id("prospectorExclusions") }),
  // Managed business email (convex/lib/email/managedSchema.ts).
  v.object({ table: v.literal("emailSettings"), id: v.id("emailSettings") }),
  v.object({ table: v.literal("emailSenders"), id: v.id("emailSenders") }),
  v.object({ table: v.literal("emailThreads"), id: v.id("emailThreads") }),
  v.object({ table: v.literal("emailInbound"), id: v.id("emailInbound") }),
  v.object({ table: v.literal("emailDomains"), id: v.id("emailDomains") }),
  // Developer access: the API and its webhooks (convex/lib/developer/schema.ts).
  v.object({ table: v.literal("developerAccess"), id: v.id("developerAccess") }),
  v.object({ table: v.literal("integrationConnections"), id: v.id("integrationConnections") }),
  v.object({ table: v.literal("apiKeys"), id: v.id("apiKeys") }),
  v.object({ table: v.literal("apiRecords"), id: v.id("apiRecords") }),
  v.object({ table: v.literal("webhookEndpoints"), id: v.id("webhookEndpoints") }),
  v.object({ table: v.literal("webhookDeliveries"), id: v.id("webhookDeliveries") }),
  // The agent runtime (convex/agents/runtime).
  v.object({ table: v.literal("agentRuns"), id: v.id("agentRuns") }),
  // Configuration plans from chat (convex/lib/plans).
  v.object({ table: v.literal("configurationPlans"), id: v.id("configurationPlans") }),
  v.object({ table: v.literal("agentMemories"), id: v.id("agentMemories") }),
  // Founding Partner grants: complimentary Operate given by Selestial staff (convex/foundingPartners.ts).
  v.object({ table: v.literal("foundingPartnerGrants"), id: v.id("foundingPartnerGrants") }),
);
export type Subject = typeof subjectValidator.type;

export const eventDataValidator = v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null()));
export type EventData = typeof eventDataValidator.type;

export function byMember(ctx: { member: Doc<"members"> }): Actor {
  return { kind: "member", memberId: ctx.member._id };
}


/** Events that change what an objective measures, by objective kind (lib/objectives/notice.ts). */
const OBJECTIVE_EVENTS: Record<string, string> = {
  "cleaner.status_changed": "recruiter.ready_cleaners",
  "cleaner.requirement_accepted": "recruiter.ready_cleaners",
  "cleaner.availability_set": "recruiter.ready_cleaners",
  "onboarding.ready_approved": "recruiter.ready_cleaners",
  "care_request.opened": "care.first_response",
  "job.completion_reported": "quality.review_coverage",
  "quality_review.created": "quality.review_coverage",
  "quality_review.updated": "quality.review_coverage",
};
export async function recordEvent(
  ctx: MutationCtx,
  event: { companyId: Id<"companies">; type: string; actor: Actor; subject: Subject; data?: EventData },
): Promise<Id<"events">> {
  const id = await ctx.db.insert("events", {
    companyId: event.companyId,
    type: event.type,
    actor: event.actor,
    subject: event.subject,
    subjectId: event.subject.id,
    data: event.data,
    at: Date.now(),
  });
  // Security events are also filed for the staff Security view, ids and allowed facts only (lib/security/catalog.ts).
  await copySecurityEvent(ctx, { companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A few events tell the people who run the company by email (convex/lib/notify/fromEvents.ts).
  if (NOTICE_EVENT_TYPES.has(event.type)) await noticesForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A few events reach the mobile app's notification center and, where turned on, a push (convex/lib/mobile/push.ts).
  if (MOBILE_EVENT_TYPES.has(event.type)) await mobileNoticesForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A hiring role open for applications: Recruiter activation, once, internal only (convex/lib/acquisition/journey.ts).
  if (event.type === "hiring_need.public_apply_on") await noteRecruiterActivated(ctx, event.companyId);
  // A change that may unblock the Owner's first agent work (an inbox connected, records imported) re-checks it.
  if (ACTIVATION_WAKE_TYPES.has(event.type)) await wakeActivation(ctx, event.companyId);
  // A connection setup sent the owner to make has landed: the handoff is complete (lib/setup/handoff.ts).
  if (HANDOFF_CONNECTED.has(event.type)) {
    const closed = await closeHandoff(ctx, event.companyId);
    if (closed) await recordEvent(ctx, { companyId: event.companyId, type: "setup.handoff_completed", actor: event.actor, subject: { table: "companies", id: event.companyId }, data: { ...closed, via: event.type } });
  }
  // An inquiry or application the API accepted may have changed status: checked after this commits (lib/developer/records.ts).
  if (event.subject.table === "salesOpportunities" || event.subject.table === "applications") await noteRecordChange(ctx, event.subject);
  // Onboarding finished: a new company's entitled, set-up agents get the runtime on, at the levels the Owner confirmed (intelligence/activation.ts).
  if (ACTIVATE_ON.has(event.type)) await activateAfterOnboarding(ctx, event.companyId, event.actor);
  // An action an agent took, or the evidence of what it was for, moves its outcome record (intelligence/outcomes.ts).
  if (OUTCOME_EVENTS.has(event.type)) await trackOutcome(ctx, { companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A handoff in an existing workflow gets the common contract record, and closes with its evidence (intelligence/contracts.ts).
  if (CONTRACT_EVENTS.has(event.type)) await trackContract(ctx, { companyId: event.companyId, type: event.type, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // Where the Owner turned the agent runtime on, an event in an agent's lane starts or joins its run (convex/agents/triggers/events.ts).
  if (event.type in EVENT_TRIGGERS) await runForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject });
  // A change in what an objective measures checks its active objectives now rather than at the sweep (convex/objectives.ts).
  const objectiveKind = OBJECTIVE_EVENTS[event.type];
  if (objectiveKind) await noticeObjectives(ctx, event.companyId, objectiveKind);
  return id;
}
