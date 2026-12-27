/**
 * What a company's data export holds, table by table. Every table with a `companyId` must be listed
 * either in EXPORT_TABLES (with the index that starts with companyId and the fields left out) or in
 * NOT_EXPORTED (with the reason). convex/dataRights.test.ts fails when a table is in neither, so a new
 * company table is never left out, or put in, by accident.
 *
 * Tables that other work may add later can be listed already: one that is not in the schema yet is
 * skipped when the export is built.
 */
export type ExportTable = {
  table: string;
  /** An index whose first field is companyId. */
  index: string;
  /** Fields never written to the file. */
  omit?: readonly string[];
  /** Why the omitted fields are left out. */
  why?: string;
  /**
   * Rows to write, when only some belong in the company's file (for example Selestial's internal notes on a
   * texting case, which are never the company's to download). Rows it refuses are left out entirely.
   */
  keep?: (row: Record<string, unknown>) => boolean;
  /** Why some rows are left out. */
  keepWhy?: string;
  /**
   * A copy of each kept row as it is written, when some words in it never leave (a secret written into a message's
   * text). It takes the row read for this page and returns what is written; nothing stored changes.
   */
  transform?: (row: Record<string, unknown>) => Record<string, unknown>;
  /** What the transform takes out, and why. */
  transformWhy?: string;
};

/** A thread's reply key (32 hex characters, lib/prospector/outreach.ts) wherever it appears in words. */
const REPLY_KEY = /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi;
const withoutReplyKey = (value: unknown): unknown => (typeof value === "string" ? value.replace(REPLY_KEY, "[reply key removed]") : Array.isArray(value) ? value.map(withoutReplyKey) : value);

export const EXPORT_TABLES: readonly ExportTable[] = [
  { table: "members", index: "by_company" },
  { table: "fileChecks", index: "by_company_created" },
  { table: "invitations", index: "by_company", omit: ["publicId"], why: "Half of an invitation link." },
  { table: "customers", index: "by_company_status" },
  { table: "properties", index: "by_company_customer" },
  { table: "cleaners", index: "by_company_status" },
  { table: "availabilityWindows", index: "by_company_cleaner" },
  { table: "timeOff", index: "by_company_cleaner_end" },
  { table: "jobs", index: "by_company_start" },
  { table: "assignments", index: "by_company_job" },
  { table: "tasks", index: "by_company_status_due" },
  { table: "permissions", index: "by_company_action" },
  { table: "approvals", index: "by_company_status_decideBy" },
  { table: "approvalRules", index: "by_company_created" },
  // Agent Controls (convex/lib/controls/schema.ts): every settings change with the policy before and after, and the daily allowance ledger.
  { table: "controlChanges", index: "by_company_revision" },
  // Each Playbook save, with the settings before and after it (convex/lib/playbookHistory.ts).
  { table: "playbookVersions", index: "by_company_agent_at" },
  { table: "allowanceDays", index: "by_company_action_day" },
  { table: "allowanceReservations", index: "by_company_action_day" },
  { table: "messages", index: "by_company_queued" },
  { table: "coverageRequests", index: "by_company_job" },
  { table: "valueAssumptions", index: "by_company" },
  { table: "performanceViews", index: "by_company_member" },
  { table: "performanceGoals", index: "by_company_metric" },
  { table: "checklistItems", index: "by_company_job" },
  { table: "checklistTemplates", index: "by_company_service_version" },
  { table: "textingRequests", index: "by_company_requested", omit: ["taxIdSealed", "leaseToken", "leaseUntil"], why: "The EIN is kept sealed and is not in the file (its last four digits are); the other two are internal locks." },
  // Business texting setup (convex/lib/texting/schema.ts): the owner's answers, published pages and each submission.
  { table: "textingSetups", index: "by_company", omit: ["taxId"], why: "The EIN is kept sealed and is not in the file." },
  { table: "textingPages", index: "by_company_kind_version" },
  { table: "textingSubmissions", index: "by_company_submitted" },
  // The onboarding case around it (convex/lib/texting/caseSchema.ts). Selestial's internal items never leave Selestial.
  { table: "textingEvidence", index: "by_company_key_version", omit: ["reviewCopy", "reviewedBy"], why: "The review copy's public address part and the reviewing staff member are Selestial's.", keep: (row) => row.visibility === "company", keepWhy: "Evidence Selestial kept to itself is not the company's." },
  { table: "textingNotes", index: "by_company_created", keep: (row) => row.audience === "company" && row.status === "posted", keepWhy: "Selestial's internal notes, and unposted drafts, are left out." },
  { table: "textingRecommendations", index: "by_company_updated" },
  { table: "textingExceptions", index: "by_company_updated", omit: ["internalWords", "history"], why: "Selestial's internal words and its staff-attributed history are Selestial's; the owner-facing words and state are included." },
  { table: "tutorialProgress", index: "by_company_member" },
  { table: "replyReadings", index: "by_company_received" },
  { table: "evidence", index: "by_company_job", omit: ["storageId", "clientKey"], why: "Internal file references. The photos themselves are not in the file." },
  { table: "jobReports", index: "by_company_job" },
  // Field operations (convex/lib/field/schema.ts).
  { table: "timeEntries", index: "by_company_job" },
  { table: "timeCorrections", index: "by_company_status" },
  { table: "cleanerAccounts", index: "by_company_cleaner", omit: ["userId", "issuer"], why: "The sign-in provider's internal identifiers." },
  { table: "toolRuns", index: "by_company_key" },
  { table: "events", index: "by_company_at" },
  { table: "dataExports", index: "by_company_created", omit: ["storageId"], why: "Internal file references." },
  { table: "deletionRecords", index: "by_company_at" },
  // Messaging consent, the compliance profile and agreements (convex/lib/compliance/schema.ts).
  { table: "complianceProfiles", index: "by_company" },
  { table: "consentDisclosures", index: "by_company_created" },
  { table: "contactPermissions", index: "by_company_recipient" },
  { table: "permissionHistory", index: "by_company_recipient_at" },
  { table: "suppressions", index: "by_company_at" },
  { table: "agreementAcceptances", index: "by_company_at" },
  // Recruiter (convex/lib/recruiter/schema.ts).
  { table: "hiringNeeds", index: "by_company_status" },
  { table: "recruiterSetups", index: "by_company_member" },
  { table: "hiringRoleSets", index: "by_company" },
  { table: "recruiterSetupChanges", index: "by_company_setup_at" },
  // Configuration plans prepared in chat, and their steps (convex/lib/plans/schema.ts).
  { table: "configurationPlans", index: "by_company_updated" },
  { table: "configurationPlanSteps", index: "by_company" },
  // Selestial Workflows: drafts, published revisions and Test runs (convex/lib/workflows/schema.ts).
  { table: "workflowDrafts", index: "by_company_key" },
  { table: "workflowRevisions", index: "by_company_key_revision" },
  { table: "customWorkflows", index: "by_company_updated" },
  { table: "customWorkflowRevisions", index: "by_company" },
  { table: "customWorkflowTests", index: "by_company" },
  { table: "customWorkflowRuns", index: "by_company_started" },
  { table: "customWorkflowSteps", index: "by_company" },
  { table: "workflowTestRuns", index: "by_company_key_at" },
  { table: "workflowTests", index: "by_company_key_started" },
  { table: "recruiterOnboardings", index: "by_company" },
  { table: "applicants", index: "by_company_email" },
  { table: "applications", index: "by_company_stage" },
  { table: "mailboxConnections", index: "by_company", omit: ["cursor", "prospectorCursor"], why: "The mail provider's internal read positions." },
  // Plans and credits (convex/lib/billing/schema.ts).
  { table: "billingAccounts", index: "by_company_env" },
  { table: "billingDunning", index: "by_company_resolved" },
  { table: "billingDisputes", index: "by_company", omit: ["chargeId", "stripeCustomerId"], why: "Stripe's internal references." },
  { table: "billingAllowances", index: "by_company_env_kind" },
  { table: "aiExecutions", index: "by_company_created", omit: ["lockId"], why: "Autumn's internal reference for a credit hold." },
  // The Impact report (convex/lib/impact/schema.ts): the work counted, and every version of the Owner's assumptions.
  { table: "impactWork", index: "by_company_completed" },
  { table: "impactAssumptions", index: "by_company_version" },
  { table: "messagingCharges", index: "by_company_created", omit: ["lockId"], why: "Autumn's internal reference for a messaging hold." },
  { table: "earlyOffers", index: "by_company_env" },
  { table: "foundingPartnerGrants", index: "by_company", omit: ["publicId", "invitedBy", "revokedBy", "log"], why: "The invitation link's id, and Selestial's own staff record of who sent or withdrew it." },
  // Subscriptions beyond Autumn (convex/lib/subscriptions/schema.ts): the team-limit exemption, the people set inactive to fit
  // the plan, who the Owner chose to keep, and the company's waitlist requests.
  { table: "planLimitExemptions", index: "by_company", omit: ["grantedBy"], why: "Which Selestial staff member granted an exemption is Selestial's own." },
  { table: "enterpriseContracts", index: "by_company_state", omit: ["note", "problem", "history", "autumnPlanId"], why: "Selestial staff's internal note and step-by-step record, a setup problem and the billing provider's plan reference are Selestial's own; the terms, dates and state are included." },
  { table: "planHolds", index: "by_company_resource" },
  { table: "limitSelections", index: "by_company_chosen" },
  { table: "waitlistEntries", index: "by_company_plan", omit: ["notes", "ownerStaffId", "qualification", "prospectId"], why: "Selestial staff's notes, who follows up, their reading of the request and its internal acquisition reference are Selestial's own; what the company asked for and when are included." },
  // The holiday offer's setup by Selestial's team (convex/teamSetup.ts): whether it is waiting or finished, and when.
  { table: "teamSetups", index: "by_company_promo", omit: ["note", "doneBy", "intentId", "staffToldAt"], why: "Selestial staff's internal note, which staff member closed it, the internal purchase reference and when staff were emailed are Selestial's own; the status and its dates are included." },
  // Selestial's own acquisition records (convex/lib/acquisition/schema.ts).
  { table: "acquisitionJourneys", index: "by_company" },
  { table: "companyIntakes", index: "by_company" },
  { table: "revenueEvents", index: "by_company" },
  { table: "metaEvents", index: "by_company", omit: ["traceId"], why: "Meta's internal reference for a delivery." },
  { table: "ghlTrackingJobs", index: "by_company", omit: ["lastError", "ghlContactId", "ghlOpportunityId"], why: "GoHighLevel delivery errors and Selestial's own CRM ids, not the company's data." },
  { table: "cancelFlows", index: "by_company_started", omit: ["facts"], why: "Billing provider details read for the offer, not the company's own data." },
  { table: "retentionOffers", index: "by_company_accepted" },
  { table: "recruiterIntros", index: "by_company_env" },
  { table: "recruiterFreePlaces", index: "by_company_env" },
  { table: "demoBookings", index: "by_company", omit: ["events"], why: "Provider delivery ids, not the company's data." },
  { table: "foundingClaims", index: "by_company", omit: ["claimKey", "userId"], why: "A random link key and the sign-in service's internal id." },
  { table: "billingIntents", index: "by_company_created", omit: ["url"], why: "A short-lived payment or portal address." },
  { table: "billingCardSetups", index: "by_company_created", omit: ["clientSecret", "setupIntentId", "stripeCustomerId"], why: "Stripe's references and a short-lived form secret, not the company's own data." },
  { table: "billingProfiles", index: "by_company_env", omit: ["stripeCustomerId", "invoiceCursor"], why: "Stripe's internal references." },
  { table: "billingInvoices", index: "by_company_env_created" },
  { table: "billingRequests", index: "by_company_created", omit: ["clientSecret"], why: "A short-lived payment secret." },
  { table: "billingCardChecks", index: "by_company_created", omit: ["stripeCustomerId", "paymentIntentId"], why: "Stripe's references, not the company's own data." },
  { table: "agentAccessRequests", index: "by_company_last" },
  { table: "messagingAttention", index: "by_company_at", omit: ["resolvedBy"], why: "Which Selestial staff member resolved it." },
  { table: "messagingTopUps", index: "by_company_created", omit: ["intentId", "applied"], why: "Internal references to a purchase request and to payment events already applied." },
  { table: "sourceMessages", index: "by_company_received" },
  { table: "emailSenders", index: "by_company" },
  { table: "emailSettings", index: "by_company" },
  { table: "emailThreads", index: "by_company_activity", omit: ["replyKey"], why: "A private routing key for replies; it would let anyone who sees it write into the conversation." },
  { table: "emailInbound", index: "by_company_received", omit: ["attachments", "html"], why: "Attachments are files in storage (open each from the Inbox while it is kept); the text of each email is included." },
  { table: "emailDomains", index: "by_company" },
  { table: "recruiterFindings", index: "by_company_updated" },
  { table: "inboxRuns", index: "by_company_started" },
  { table: "formSessions", index: "by_company_application" },
  { table: "applicationForms", index: "by_company_updated" },
  { table: "applicationFormVersions", index: "by_company_form_version" },
  { table: "applicantAttachments", index: "by_company_application", omit: ["storageId", "clientKey"], why: "Internal file references. The files themselves are not in the file." },
  { table: "applicantImports", index: "by_company_updated", omit: ["clientKey"], why: "An internal key that keeps a batch from being started twice." },
  { table: "applicantDocuments", index: "by_company_application", omit: ["storageId", "clientKey", "sha256", "executionId"], why: "Internal file references, fingerprints and billing references. The files themselves are not in the file." },
  { table: "applicantDocumentReadings", index: "by_company" },
  { table: "applicantDocumentLinks", index: "by_company_application" },
  { table: "applicantBriefs", index: "by_company_application" },
  { table: "applicantBriefChanges", index: "by_company_application_at" },
  { table: "screenings", index: "by_company_application" },
  { table: "hiringDecisions", index: "by_company_application" },
  { table: "interviewSlots", index: "by_company_start" },
  { table: "interviews", index: "by_company_application" },
  { table: "hiringOffers", index: "by_company_application" },
  { table: "onboardingHandoffs", index: "by_company_status" },
  // Calendar's own records (convex/lib/calendar/schema.ts).
  { table: "calendarEvents", index: "by_company_start" },
  { table: "memberHours", index: "by_company_member" },
  { table: "integrationRequests", index: "by_company_integration" },
  // Company setup and the shared company context (convex/lib/setup/schema.ts).
  { table: "companySetups", index: "by_company" },
  { table: "companyFacts", index: "by_company_key" },
  { table: "websiteReads", index: "by_company_started" },
  { table: "websitePages", index: "by_company_read" },
  { table: "clientImportRuns", index: "by_company_key" },
  { table: "importedRecords", index: "by_company_source_external" },
  // Migration: records brought from another system, and the tutorials used to bring them (convex/lib/migration, lib/tutorials).
  { table: "migrationImportRuns", index: "by_company_key" },
  { table: "migrationRecords", index: "by_company_key" },
  { table: "tutorialReports", index: "by_company" },
  { table: "tutorialEvents", index: "by_company_tutorial" },
  // Activation: the first agent work an Owner started, and the in-app notices (convex/lib/activation/schema.ts).
  { table: "activations", index: "by_company_started" },
  { table: "activationTasks", index: "by_company_state" },
  { table: "memberNotices", index: "by_company_dedupe" },
  // Business configuration: what was prepared from the owner's answers (convex/lib/configure/schema.ts).
  { table: "configOutputs", index: "by_company_kind" },
  // Company Chat (convex/lib/chat/schema.ts). The conversations themselves are not here: see NOT_EXPORTED.
  // Admin Support Sessions: when Selestial was in the workspace, why, and what it changed.
  { table: "supportSessions", index: "by_company_started" },
  { table: "supportGrants", index: "by_company_granted" },
  { table: "supportEvents", index: "by_company_at" },
  // Help & Support requests (convex/lib/support/requestSchema.ts): what the company asked and what Selestial answered.
  { table: "supportRequests", index: "by_company_created", omit: ["replyKey", "clientKey"], why: "The reply key is the secret part of the request's reply address; the client key is a one-time send marker." },
  { table: "supportMessages", index: "by_company_at", omit: ["staffId"], why: "Selestial's internal staff id; each reply keeps the staff member's first name." },
  { table: "supportAttachments", index: "by_company_at", omit: ["storageId"], why: "An internal file reference; open each file from Help & Support while it is kept." },
  { table: "supportDrafts", index: "by_company_member" },
  { table: "supportChecks", index: "by_company_key" },
  { table: "supportFixes", index: "by_company_at", omit: ["clientKey"], why: "A one-time marker that stops a double press running a fix twice." },
  { table: "chatRuns", index: "by_company_started", omit: ["error"], why: "Run errors are words for the person who was chatting." },
  { table: "chatActionSteps", index: "by_company_key" },
  { table: "chatArtifacts", index: "by_company_creator_updated" },
  { table: "chatArtifactVersions", index: "by_company_artifact_version" },
  { table: "companyKnowledge", index: "by_company_status" },
  // Company Knowledge (convex/lib/knowledge/schema.ts). The export is the Owner's, so Owner-only entries are included.
  { table: "knowledgeCollections", index: "by_company_order" },
  { table: "knowledgeEntries", index: "by_company_status" },
  { table: "knowledgeVersions", index: "by_company_entry_version" },
  { table: "knowledgeSources", index: "by_company_updated", omit: ["storageId"], why: "An internal file reference; a kept original is opened from Knowledge › Sources." },
  { table: "knowledgeExtractions", index: "by_company_source" },
  { table: "knowledgeReviews", index: "by_company_status_updated" },
  { table: "knowledgeUses", index: "by_company_at" },
  // Learning from operations (convex/lib/learning/schema.ts).
  { table: "historyImports", index: "by_company_created" },
  { table: "historyRows", index: "by_company_import_index" },
  { table: "historyRecords", index: "by_company_key" },
  { table: "learningCases", index: "by_company_workflow_asof" },
  { table: "learningEvaluations", index: "by_company_case" },
  { table: "learningCorrections", index: "by_company_created" },
  { table: "learningReplays", index: "by_company_case" },
  { table: "knowledgeEvalQuestions", index: "by_company_reader" },
  { table: "knowledgePreviews", index: "by_company_member_created" },
  { table: "chatUsage", index: "by_company_month" },
  // Company agreements (convex/lib/agreements/schema.ts). The export is the Owner's, so restricted documents are included.
  { table: "agreements", index: "by_company_updated" },
  { table: "agreementVersions", index: "by_company_agreement_version" },
  { table: "agreementLinks", index: "by_company_agreement" },
  { table: "agreementComments", index: "by_company_agreement" },
  { table: "agreementTemplates", index: "by_company_status" },
  { table: "agreementTemplateVersions", index: "by_company_template_version" },
  { table: "agreementFiles", index: "by_company_created", omit: ["storageId"], why: "Internal file references. The original files themselves are not in the file." },
  { table: "agreementSignatureRequests", index: "by_company_agreement", omit: ["signedFileId", "providerRequestId"], why: "Internal file and provider references." },
  // The AI layer (convex/lib/ai/schema.ts).
  { table: "aiUsage", index: "by_company_at", omit: ["raw"], why: "The provider's raw usage object is kept for reconciliation only." },
  { table: "mediaAssets", index: "by_company_created", omit: ["storageId"], why: "Internal file references. The files themselves are not in the file." },
  { table: "mediaJobs", index: "by_company_created" },
  { table: "mediaAllowances", index: "by_company_month" },
  // Google (convex/lib/google/schema.ts). What was connected, chosen, received and sent; never a credential.
  { table: "googleConnections", index: "by_company" },
  { table: "connectorConnections", index: "by_company_system" },
  { table: "jobberRecords", index: "by_company_kind_jobber" },
  { table: "jobberFindings", index: "by_company_key" },
  { table: "jobberActions", index: "by_company_key" },
  { table: "quickbooksConnections", index: "by_company" },
  { table: "setupWork", index: "by_company_agent" },
  { table: "googleResources", index: "by_company_kind" },
  { table: "googleJobs", index: "by_company_status", omit: ["payload"], why: "Internal work instructions; what each job did is in its result and in the event log." },
  { table: "googleCalendarLinks", index: "by_company_subject" },
  { table: "googleReviews", index: "by_company_created" },
  { table: "googleLeads", index: "by_company_received" },
  { table: "googleConversions", index: "by_company_created" },
  { table: "googleAdDrafts", index: "by_company_updated" },
  { table: "googleAdsSnapshots", index: "by_company_account" },
  { table: "googleDriveTexts", index: "by_company_resource" },
  { table: "googleSettings", index: "by_company" },
  // Services (convex/lib/services/schema.ts): the catalog, every version, drafts, reviews, property prices, costs, quotes, imports and research.
  { table: "services", index: "by_company_status" },
  { table: "serviceVersions", index: "by_company_service_version" },
  { table: "serviceDrafts", index: "by_company_service" },
  { table: "serviceDraftEdits", index: "by_company_service" },
  { table: "serviceChanges", index: "by_company_updated", omit: ["scheduledFunctionId"], why: "An internal reference to the scheduler." },
  { table: "propertyPrices", index: "by_company_state" },
  // Clients (convex/lib/clients/schema.ts): contacts, plans, internal notes and texts clients sent.
  { table: "clientContacts", index: "by_company_customer" },
  { table: "servicePlans", index: "by_company_customer" },
  { table: "clientNotes", index: "by_company_customer" },
  { table: "inboundMessages", index: "by_company_customer" },
  // Texting conversations and the company's Quo connection (convex/lib/quo/schema.ts). The connection's key and webhook secret are not on it.
  { table: "smsConversations", index: "by_company_address" },
  { table: "smsInbound", index: "by_company_received" },
  // The Inbox's own records (convex/lib/inbox/schema.ts): internal notes, saved replies, what each person read,
  // the pictures texts carried, and the writing help people asked for.
  { table: "inboxNotes", index: "by_company" },
  { table: "inboxSavedReplies", index: "by_company" },
  { table: "inboxReads", index: "by_company_member" },
  { table: "inboxMedia", index: "by_company", omit: ["storageId", "sourceUrl"], why: "The stored picture itself is not part of the export, and the carrier's copy has expired." },
  { table: "inboxAssists", index: "by_company" },
  { table: "quoConnections", index: "by_company" },
  // The company's own HighLevel sub-account (convex/lib/highlevel/schema.ts). The sealed tokens are not on the connection.
  { table: "highlevelConnections", index: "by_company" },
  { table: "highlevelMessages", index: "by_company_occurred" },
  { table: "highlevelContacts", index: "by_company_state" },
  // The agent runtime (convex/agents/runtime/schema.ts): each run, every step it took, its settings, usage and memory.
  { table: "agentRuns", index: "by_company_created", omit: ["transcript"], why: "The model's working copy of the conversation; every step it took is exported in agentRunSteps." },
  { table: "agentRunSteps", index: "by_company_key" },
  { table: "agentRuntimeSettings", index: "by_company_agent" },
  { table: "agentRuntimeCompany", index: "by_company" },
  { table: "agentDailyUsage", index: "by_company_agent_day" },
  { table: "agentRoutines", index: "by_company_agent" },
  // The intelligence layer (convex/intelligence/schema.ts): situations found across the business, task contracts
  // between agents, and the decision records that explain each response.
  { table: "situations", index: "by_company_status_seen" },
  { table: "agentHandoffs", index: "by_company_dedup" },
  { table: "decisionRecords", index: "by_company_agent_created" },
  { table: "outcomeRecords", index: "by_company_updated" },
  { table: "internalCompanyMarks", index: "by_company_at", omit: ["by"], why: "Which staff member marked it is Selestial's own record; the mark, note and time are exported." },
  // Objectives (convex/lib/objectives/schema.ts): what the team was asked to accomplish, each plan version, the records
  // that counted (by reference) and what happened.
  { table: "objectives", index: "by_company_updated" },
  { table: "objectiveRevisions", index: "by_company_objective" },
  { table: "objectiveEvidence", index: "by_company_source" },
  { table: "objectiveEvents", index: "by_company_at" },
  { table: "objectiveSettings", index: "by_company", omit: ["changedBy"], why: "Which staff member switched objectives on or off is Selestial's own record; the switch, the note and the time are exported." },
  { table: "objectiveDeliverables", index: "by_company" },
  // Agent autonomy (docs/agent-autonomy): standing permissions and their uses, public research, outside assistants.
  { table: "standingGrants", index: "by_company_created" },
  { table: "standingGrantUses", index: "by_company_key" },
  { table: "publicResearchRuns", index: "by_company_created" },
  { table: "mcpTokens", index: "by_company_created", omit: ["tokenHash"], why: "The hash of a secret that authenticates an outside assistant; the token's name, scopes and dates are exported." },
  { table: "mcpConnections", index: "by_company_created" },
  { table: "mcpCalls", index: "by_company_at" },
  // How the company's own capacity checks compared under a shadow experiment's thresholds: counts only.
  { table: "experimentObservations", index: "by_company_experiment" },
  { table: "agentMemories", index: "by_company_scope", omit: ["embedding"], why: "Numbers computed from the memory's own text, which is exported." },
  // Retention (convex/lib/retention/schema.ts): signals, cases and their history, actions, feedback, and background runs.
  { table: "retentionSignals", index: "by_company_status" },
  { table: "retentionCases", index: "by_company_status" },
  { table: "retentionEntries", index: "by_company_case" },
  { table: "retentionActions", index: "by_company_case" },
  { table: "retentionFeedback", index: "by_company_customer" },
  { table: "retentionLinks", index: "by_company_customer", omit: ["publicId"], why: "Half of a customer link." },
  { table: "retentionRuns", index: "by_company_kind", omit: ["payload"], why: "A customer's text held only until it is read; the conversation keeps it." },
  // Care (convex/lib/clientCare/schema.ts). Sealed access details never leave: they are only for the property's restricted field.
  { table: "careRequests", index: "by_company_status" },
  { table: "careEntries", index: "by_company_request" },
  { table: "careMessages", index: "by_company_customer", omit: ["sealed"], why: "New access details, sealed until written to the property." },
  { table: "careSteps", index: "by_company_key", omit: ["payload.sealed"], why: "New access details, sealed until written to the property." },
  { table: "careRuns", index: "by_company_key" },
  // Quality (convex/lib/quality/schema.ts).
  { table: "qualityStandards", index: "by_company_status" },
  { table: "qualityReviews", index: "by_company_status" },
  { table: "qualityCases", index: "by_company_created" },
  { table: "qualityFindings", index: "by_company_category" },
  { table: "qualityEntries", index: "by_company_case" },
  { table: "qualityEvidence", index: "by_company_case" },
  { table: "qualityRequests", index: "by_company_status", omit: ["publicId"], why: "Half of a private link." },
  { table: "qualitySubmissions", index: "by_company_case" },
  { table: "qualityFiles", index: "by_company_request", omit: ["storageId"], why: "The stored file itself is not part of the export." },
  { table: "qualityCorrections", index: "by_company_state" },
  { table: "qualityImprovements", index: "by_company_state" },
  { table: "qualityRuns", index: "by_company_status" },
  { table: "qualityConnections", index: "by_company_provider", omit: ["publicId"], why: "The address a provider's deliveries are accepted at." },
  { table: "qualityComms", index: "by_company_occurred" },
  { table: "qualityExtracts", index: "by_company_comm" },
  { table: "qualityAssociations", index: "by_company_status" },
  // Marketing (convex/lib/marketing/schema.ts).
  { table: "marketingSetups", index: "by_company" },
  { table: "marketingCampaigns", index: "by_company_updated" },
  { table: "marketingCampaignVersions", index: "by_campaign_number" },
  { table: "marketingRuns", index: "by_company_queued" },
  { table: "marketingResults", index: "by_campaign_day" },
  { table: "marketingTouches", index: "by_campaign" },
  { table: "marketingContentItems", index: "by_company_month" },
  { table: "marketingResearch", index: "by_company_created", omit: ["storageId"], why: "The stored file itself is not part of the export." },
  { table: "marketingReviews", index: "by_company_state" },
  { table: "marketingHandoffs", index: "by_company_created" },
  { table: "marketingConnections", index: "by_company", omit: ["sealedToken", "stateHash"], why: "A sealed Meta authorization and half of a connection link: credentials, never exported." },
  { table: "marketingImports", index: "by_company_created" },
  { table: "marketingAdAuthorizations", index: "by_company_state" },
  { table: "marketingActions", index: "by_company_created" },
  { table: "marketingPublishConnections", index: "by_company", omit: ["sealedToken", "stateHash", "confirmHash"], why: "A sealed Meta publishing authorization and connection links: credentials, never exported." },
  // Prospector (convex/lib/prospector/schema.ts).
  { table: "prospectorSettings", index: "by_company" },
  { table: "prospectorOrganizations", index: "by_company_updated" },
  { table: "prospectorLocations", index: "by_company_postal" },
  { table: "prospectorContacts", index: "by_company_email" },
  { table: "prospectorFacts", index: "by_company_retrieved" },
  { table: "prospectorRuns", index: "by_company_queued", omit: ["leaseUntil"], why: "An internal lock." },
  { table: "prospectorProviders", index: "by_company_provider" },
  { table: "prospectorReceipts", index: "by_company_key" },
  { table: "prospectorSpend", index: "by_company_month" },
  { table: "prospectorSequences", index: "by_company_state", omit: ["replyKey"], why: "Half of the address replies come back to, and the key in the opt-out link: with it, anyone could post into the thread or opt the person out." },
  // The thread's reply key is also in its emails' words: in the opt-out link Prospector writes into every email
  // (…/prospector/unsubscribe?t=<key>), in the reply address p-<key>@… an answer is sent to, and in whatever a reply
  // quotes of either. Every email is written, with the key taken out of those words.
  {
    table: "prospectorMessages",
    index: "by_company_created",
    transform: (row) => {
      const out: Record<string, unknown> = { ...row };
      for (const field of ["subject", "body", "problem", "summary", "from", "to", "claims"]) if (field in out) out[field] = withoutReplyKey(out[field]);
      return out;
    },
    transformWhy: "The thread's reply key is taken out of each email's words (the opt-out link and the reply address): with it, anyone could post into the thread or opt the person out.",
  },
  { table: "prospectorImports", index: "by_company_key" },
  { table: "prospectorExclusions", index: "by_company_created" },
  { table: "prospectorCampaigns", index: "by_company_updated" },
  { table: "prospectorEnrollments", index: "by_company_org" },
  { table: "prospectorDrafts", index: "by_company_updated" },
  { table: "prospectorRequests", index: "by_company_created", omit: ["manageId", "clientKey"], why: "Half of a booking link, and a browser's retry key." },
  { table: "prospectorLinks", index: "by_company_created", omit: ["publicId"], why: "Half of an email link." },
  { table: "pricingProfiles", index: "by_company" },
  { table: "serviceQuotes", index: "by_company_created" },
  { table: "serviceImports", index: "by_company_created" },
  { table: "researchBriefs", index: "by_company_created" },
  { table: "researchSources", index: "by_company_brief" },
  // Finance: the company's own money (convex/lib/finance/schema.ts).
  { table: "financeSettings", index: "by_company" },
  { table: "stripeAccounts", index: "by_company", omit: ["onboarding"], why: "A single-use Stripe onboarding link." },
  { table: "squareConnections", index: "by_company", omit: ["sealedAccessToken", "sealedRefreshToken", "refreshingUntil"], why: "Sealed Square authorizations: credentials, never exported." },
  { table: "agreementSigningLinks", index: "by_company_request", omit: ["publicId"], why: "Half of a signing link." },
  // Sales (convex/lib/sales/schema.ts).
  { table: "salesOpportunities", index: "by_company_updated" },
  { table: "salesDrafts", index: "by_company_updated" },
  { table: "salesQuotes", index: "by_company_created", omit: ["publicId"], why: "Half of a quote link." },
  { table: "bookings", index: "by_company_created" },
  { table: "recurringPlans", index: "by_company_status" },
  { table: "planVisits", index: "by_company_state" },
  { table: "proposals", index: "by_company_updated", omit: ["publicId"], why: "Half of a proposal link." },
  { table: "assessments", index: "by_company_status", omit: ["publicId"], why: "Half of an assessment link." },
  { table: "walkthroughSchedules", index: "by_company" },
  { table: "serviceSetups", index: "by_company_status" },
  // Commercial contracts (convex/lib/commercial/schema.ts).
  { table: "walkthroughReadings", index: "by_company_assessment" },
  { table: "bidEstimates", index: "by_company_draft" },
  { table: "serviceContracts", index: "by_company_status" },
  { table: "contractVersions", index: "by_company_contract" },
  { table: "scopeObligations", index: "by_company_contract" },
  { table: "facilities", index: "by_company_property" },
  { table: "facilityAlerts", index: "by_company_job" },
  // The Sales agent (convex/lib/sales/agentSchema.ts).
  { table: "salesMessages", index: "by_company_opportunity" },
  { table: "salesActions", index: "by_company_created" },
  { table: "salesRuns", index: "by_company_status" },
  { table: "salesFollowUps", index: "by_company_status_due" },
  { table: "salesBatches", index: "by_company_status" },
  { table: "recurringPlanVersions", index: "by_company_created" },
  { table: "proposalVersions", index: "by_company_created" },
  { table: "proposalResponses", index: "by_company_at" },
  { table: "invoices", index: "by_company_created", omit: ["publicId"], why: "Half of a pay link." },
  { table: "payments", index: "by_company_invoice", omit: ["stripe.clientSecret"], why: "Lets a browser finish an unfinished card payment." },
  { table: "refunds", index: "by_company_invoice" },
  { table: "invoiceCredits", index: "by_company_invoice" },
  { table: "financeMessages", index: "by_company_invoice" },
  { table: "earnings", index: "by_company_job" },
  { table: "teamPayments", index: "by_company_cleaner" },
  { table: "payHolds", index: "by_company_status" },
  { table: "payReleaseBatches", index: "by_company_approved" },
  { table: "payReleaseSettings", index: "by_company" },
  { table: "payReleaseReminders", index: "by_company_status" },
  { table: "payProviderEvents", index: "by_company" },
  { table: "testPayouts", index: "by_company" },
  { table: "testPayoutScenarios", index: "by_company_cleaner" },
  { table: "tips", index: "by_company_job" },
  { table: "statementLinks", index: "by_company_cleaner", omit: ["publicId"], why: "Half of a cleaner's statement link." },
  { table: "expenses", index: "by_company_spent" },
  { table: "expenseReceipts", index: "by_company_sha", omit: ["storageId"], why: "An internal file reference; the receipt files themselves are not in the export. What was read from each is." },
  { table: "expenseRules", index: "by_company" },
  { table: "expenseImports", index: "by_company_created" },
  // Cleaners (convex/lib/cleaners/schema.ts). The export is the Owner's, so pay and personnel records are included.
  { table: "subcontractors", index: "by_company_status" },
  { table: "workerAffiliations", index: "by_company_cleaner" },
  { table: "requirementDefinitions", index: "by_company_key" },
  { table: "workerRequirements", index: "by_company_cleaner", omit: ["evidence"], why: "Internal file references for uploaded documents; the files themselves are not in the file. Each requirement's state, review and dates are." },
  { table: "availabilityExceptions", index: "by_company_cleaner_date" },
  { table: "onboardingConfigs", index: "by_company_version" },
  { table: "trainingProgress", index: "by_company_cleaner" },
  { table: "payoutPreferences", index: "by_company_cleaner" },
  { table: "taxDocuments", index: "by_company_cleaner", omit: ["tinSealed", "documentId"], why: "The sealed taxpayer number opens nothing without the deployment's key and must not leave sealed or unsealed; the finished document is downloaded by the Owner from the worker's profile. Status, legal name, the last four digits and the certification are exported." },
  { table: "skillClaims", index: "by_company_cleaner" },
  { table: "crews", index: "by_company_status" },
  { table: "crewMemberships", index: "by_company_crew" },
  { table: "portalLinks", index: "by_company_issued", omit: ["publicId"], why: "Half of a portal link." },
  { table: "followUps", index: "by_company_cleaner" },
  { table: "coachingNotes", index: "by_company_cleaner" },
  { table: "recordDisputes", index: "by_company_cleaner" },
  { table: "personnelRequests", index: "by_company_status" },
  { table: "payArrangements", index: "by_company_cleaner" },
  // Booking Experiences (convex/lib/booking/schema.ts).
  { table: "bookingSettings", index: "by_company" },
  { table: "bookingExperiences", index: "by_company_updated" },
  { table: "bookingExperienceVersions", index: "by_company_experience_version" },
  { table: "bookingSessions", index: "by_company_created", omit: ["tokenHash"], why: "A hash of a customer's private booking link." },
  { table: "bookingHolds", index: "by_company_start" },
  { table: "bookingImages", index: "by_company" },
  { table: "bookingAcceptances", index: "by_company_session", omit: ["ipHash"], why: "A one-way hash kept only as signing evidence." },
  { table: "bookingEvents", index: "by_company_experience_at" },
  // Notifications to members (convex/lib/notify/schema.ts): each person's choices. The notices themselves are messages.
  { table: "notificationPreferences", index: "by_company_member" },
  // Migration (convex/lib/migration/schema.ts): the saved migration, its files and runs, and what each source record became.
  { table: "migrations", index: "by_company" },
  { table: "migrationLinks", index: "by_company_source_kind_external" },
  { table: "importedHistory", index: "by_company_customer_day" },
  { table: "openingBalances", index: "by_company_customer" },
  { table: "migrationSourceReports", index: "by_company" },
  // Developer access (convex/lib/developer/schema.ts).
  { table: "developerAccess", index: "by_company" },
  { table: "integrationConnections", index: "by_company" },
  { table: "apiRecords", index: "by_company_created" },
  { table: "apiRequests", index: "by_company_at" },
  { table: "webhookEndpoints", index: "by_company", omit: ["sealedSecret", "previousSealedSecret"], why: "A sealed webhook signing secret; it signs the company's events, so a copy must never leave." },
  { table: "webhookEvents", index: "by_company_occurred" },
  { table: "webhookDeliveries", index: "by_company_created" },
];

/** Company tables kept out of the export, and why. */
export const NOT_EXPORTED: Readonly<Record<string, string>> = {
  customWorkflowWatches: "An internal index of which records a workflow run is listening to. The runs and their steps are in the file.",
  inboxPresence: "Who has an Inbox conversation open this minute. It lapses on its own within a minute and says nothing once it has.",
  partnerReferrals: "Selestial Partners: which partner referred the company. Selestial's commission record about a third party (the partner), not the company's own data.",
  partnerCommissions: "Selestial Partners: commissions Selestial paid a partner on the company's payments. Selestial's accounting with the partner, not the company's data.",
  presenterRuns: "Only on the private presenter demo backend: which presenter built a fictional demo company, and when it is reset.",
  presenterScenarios: "Only on the private presenter demo backend: how far a presenter has stepped through a scripted demo.",
  presenterOutbox: "Only on the private presenter demo backend: the simulated messages a fictional demo company would have sent; none left the system.",
  impactDaily: "Per-day totals of the Impact work, rebuilt from impactWork, which is exported.",
  growthEvents: "Selestial's own growth analytics about the company as Selestial's customer (milestones pointing at records that are exported); not the company's data.",
  growthMrrChanges: "Selestial's internal subscription revenue ledger, derived from billingAccounts, which is exported.",
  economicsMonthly: "Selestial's internal account economics (its own provider costs and margins), derived from records listed here; not the company's data.",
  costGovernorMonths: "Selestial's internal running total of its own AI provider cost against its margin budget; not the company's data.",
  costGovernorEvents: "Selestial's internal cost governor thresholds and deferrals; not the company's data.",
  impactCoverage: "How far Selestial's Impact collector has read each record; nothing of the company's own.",
  jobberInvites: "Selestial's own record of which companies it invited to keep Jobber in sync; the company's Jobber connection and records are exported.",
  clientViews: "The client directory's search rows, rebuilt from clients, contacts and properties, which are exported.",
  numberSearches: "Lists of numbers that were for sale at the moment of a search; the number the company asked for is in its texting request.",
  actionLinks: "Each row is half of a cleaner's link; a copy of it must never leave the record.",
  applicantLinks: "Each row is half of an applicant's link; a copy of it must never leave the record.",
  billingWebhooks: "Delivery references for Autumn's notices to Selestial; the plan and balances they point to are exported as billingAccounts.",
  prospectorProviderCredentials: "Sealed tokens for the company's own Apollo account; they open that account, so a copy must never leave. The connection itself is exported.",
  prospectorOAuthStates: "One-time states for connecting a data source, as hashes: half of a connection link, useless after fifteen minutes.",
  mailboxCredentials: "A sealed authorization to read and send from the company's mailbox; it opens the mailbox, so a copy must never leave. The connection itself is exported.",
  oauthStates: "Ten-minute, single-use records of a mailbox sign-in in progress; nothing in them is about the business.",
  sendIntents: "Internal bookkeeping for the sending check: the same facts are in each message and in the event log.",
  knowledgeErasures: "Work in progress erasing a person from Company Knowledge: it holds the erased name, which must not leave in an export.",
  knowledgePassages: "A search index rebuilt from approved knowledge entries, which are exported themselves.",
  drafts: "Unsaved edits private to the member who made them, deleted after 14 days; what was saved is exported with its record.",
  conversations: "Chats are private to the member who wrote them until sharing exists; what a chat did to the business is exported as chatActionSteps, and its drafts as chatArtifacts.",
  knowledgeChunks: "A search index rebuilt from company knowledge and drafts, which are exported themselves.",
  chatUploads: "Internal file references for chat attachments; the files themselves are private to the member who uploaded them.",
  agentThreads: "Agent chats are private to the member who wrote them, and an agent's feed repeats its runs; everything an agent did is exported as agentRuns and agentRunSteps.",
  agentThreadMessages: "The words of private agent chats and an agent's feed posts, for the same reason as agentThreads.",
  agentChatFiles: "Internal file references for pictures attached in agent chat; the files themselves are private to the member who uploaded them.",
  agentThreadReads: "When each person last read an agent thread; nothing in it is about the business.",
  chatMessages: "The words of private chats, for the same reason as conversations.",
  googleCredentials: "A sealed authorization to the company's Google account; it opens the account, so a copy must never leave. The connection itself is exported.",
  squareOAuthStates: "Short-lived, single-use records of a Square authorization in progress; while one waits to be confirmed it holds sealed tokens (discarded within fifteen minutes), so a copy must never leave.",
  googleOAuthStates: "Short-lived, single-use records of a Google sign-in in progress; while one waits to be confirmed it holds a sealed authorization (deleted within fifteen minutes), so a copy must never leave.",
  googleLeadKeys: "The hash of the lead-form key; it proves Google's deliveries and is useless outside Selestial.",
  googleWatches: "Notification channels with Google, renewed automatically; their secrets must not leave.",
  googleChoices: "A short-lived copy of what Google listed for the Owner to choose from.",
  googleSheetSources: "A working copy of a spreadsheet's worksheet names and first rows, as Google last listed them. What was imported is in the export as records and migration links.",
  googleBusy: "A short-lived copy of busy times read from Google Calendar; the calendar itself is the record.",
  connectorCredentials: "A sealed authorization to the company's Jobber or Housecall Pro account; it opens that account, so a copy must never leave. The connection itself is exported.",
  qualityCredentials: "A sealed key to the company's phone platform; it opens that account, so a copy must never leave. The connection itself is exported.",
  highlevelMirrors: "Selestial's bookkeeping of what it last wrote into the company's HighLevel (ids and fingerprints); the records themselves are exported, and HighLevel holds the copies.",
  highlevelCredentials: "Sealed tokens for the company's HighLevel sub-account; they open that account, so a copy must never leave. The connection itself is exported.",
  quoSecrets: "The company's sealed Quo API key and webhook secret; they open the Quo account, so a copy must never leave. The connection itself is exported.",
  highlevelLocationChoices: "One-hour records of an agency install's sub-accounts waiting for an Owner to choose one; nothing in them is about the business.",
  connectorStates: "Ten-minute, single-use records of a Jobber sign-in in progress; nothing in them is about the business.",
  quickbooksCredentials: "Sealed tokens for the company's QuickBooks Online company; they open its books, so a copy must never leave. The connection itself is exported.",
  quickbooksStates: "Ten-minute, single-use records of a QuickBooks sign-in in progress; nothing in them is about the business.",
  connectorReads: "A copy of another system's client list kept for a day while the owner checks it; what was imported is exported as clients and properties.",
  jobberSyncRuns: "Progress records of Jobber imports; what was imported is exported as clients, properties and the records kept from Jobber.",
  jobberWebhookEvents: "Jobber's notices that a record changed: ids and times only; the records themselves are exported.",
  googleTravel: "Cached drive times between rounded map points, recomputed as needed.",
  portalCodes: "Hashes of one-time codes that unlock a portal for ten minutes; nothing in them is about the business.",
  capacityHolds: "Short-lived reservations of a day's minutes while a booking waits; the booking keeps what matters.",
  migrationFiles: "Each uploaded export's name, columns and mapping; the rows it contained are what was imported, exported as clients, properties, plans and visits.",
  migrationRows: "Working copies of the rows of uploaded files while they were reviewed; what was imported is exported as clients, properties, plans and visits, and each one's source is in migrationLinks.",
  migrationRuns: "Progress records of background imports; their totals are in the migration and each record's result in migrationLinks.",
  lockdownCompanies: "A restore's record of each company's sending and agent settings before Selestial paused them; the settings themselves are on the company, which is exported.",
  securityEvents:
    "Selestial's security monitoring (convex/lib/security/catalog.ts): a copy of security-relevant entries from the event log, which is exported above, plus signals about refused attempts that describe Selestial's defences. Deleted after 395 days.",
  incidents: "Selestial's own operational records about the service (what broke, what recovery ran). What happened to the company's records is exported in those records and the event log.",
  trustRequests: "Requests to Selestial are Selestial's records about a person, answered through the privacy request process.",
  companyDeletions: "Selestial's record of a staff-run deletion of the company; it exists only once the company is being deleted.",
  supportNotes: "Selestial staff's internal notes on support requests. They are never shown to the company, in the app, an email or an export.",
  supportAudit: "Selestial's internal record of who handled each support request and when; the requests, messages and their status are exported.",
  supportAssistantRuns: "Selestial's own cost and run records for the support assistant, which Selestial pays for; the questions and answers are exported as support requests and messages.",
  objectiveStepStates: "Where each step of an objective's plan stands: worked out again from the plan and its records, which are exported.",
  providerChecks: "Readiness checks Selestial ran on the company's connections; they say whether a connection works today and hold nothing the company entered.",
  apiKeys: "API keys: each row holds the hash of a secret that authenticates the company's integrations; the connections they belong to are exported.",
  apiIdempotency: "Answers to API requests kept for a day so a retry gets the same answer; the records they created are exported as apiRecords.",
  supportAssistantStats: "Selestial's daily counts of how the support assistant was used; the questions and answers themselves are exported as support requests and messages.",
};

/** Fields of the company row itself that never leave. */
export const COMPANY_OMIT = ["setupKey"] as const;

/** Removes the named fields from a row. */
export function without(row: Record<string, unknown>, omit: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(row)) {
    if (omit.includes(name)) continue;
    // "stripe.clientSecret" leaves out one field inside an object and keeps the rest of it.
    const inner = omit.filter((path) => path.startsWith(`${name}.`)).map((path) => path.slice(name.length + 1));
    out[name] = inner.length && value && typeof value === "object" && !Array.isArray(value) ? without(value as Record<string, unknown>, inner) : value;
  }
  return out;
}
