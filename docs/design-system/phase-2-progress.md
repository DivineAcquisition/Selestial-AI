# Phase 2: workspace-by-workspace progress

Working record for the Phase 2 brief (December 15, 2026). Branch `claude/wizardly-feynman-wmvt4s`. Development fixtures only; nothing deployed.

Status words: Awaiting inspection · Inspected · Redesign required · Implemented · Visually verified · No changes necessary · Blocked. A screen is not "done" because it inherits the Phase 1 tokens.

Harness column: which deterministic harness renders the screen today (`visual` = tests/visual/app.mjs, `interaction` = tests/interaction/run.mjs). Screens with none cannot be rendered without new fixtures.

## Inventory

| Route | Workspace | Primary component | Harness | Status |
|---|---|---|---|---|
| `/app` | Home | OverviewScreen | visual | Awaiting inspection |
| `/app/agents/chat` | Agent: chat | AgentChatScreen | - | Awaiting inspection |
| `/app/agents/customer-care` | Agent: customer-care | CareOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/customer-care/care-setup` | Agent: customer-care | CareSetupScreen | - | Awaiting inspection |
| `/app/agents/customer-care/follow-ups` | Agent: customer-care | CareFollowUpsScreen | - | Awaiting inspection |
| `/app/agents/customer-care/requests` | Agent: customer-care | CareRequestsScreen | - | Awaiting inspection |
| `/app/agents/dispatch` | Agent: dispatch | DispatchOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/dispatch/action-links` | Agent: dispatch | ActionLinksScreen | - | Awaiting inspection |
| `/app/agents/dispatch/dispatch-board` | Agent: dispatch | DispatchBoardScreen | - | Awaiting inspection |
| `/app/agents/dispatch/live-jobs` | Agent: dispatch | LiveJobsScreen | - | Awaiting inspection |
| `/app/agents/dispatch/offers-coverage` | Agent: dispatch | OffersCoverageScreen | - | Awaiting inspection |
| `/app/agents/dispatch/playbook` | Agent: dispatch | PlaybookScreen | visual | Awaiting inspection |
| `/app/agents/dispatch/schedule` | Agent: dispatch | DispatchScheduleScreen | - | Awaiting inspection |
| `/app/agents/marketing` | Agent: marketing | MarketingOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/marketing/campaigns` | Agent: marketing | CampaignsScreen | - | Awaiting inspection |
| `/app/agents/marketing/campaigns/[campaignId]` | Agent: marketing | CampaignBuilder | - | Awaiting inspection |
| `/app/agents/marketing/content-creative` | Agent: marketing | CreativeStudio | - | Awaiting inspection |
| `/app/agents/marketing/lead-sources` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/performance` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/playbook` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/promotions` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/results` | Agent: marketing | ResultsScreen | - | Awaiting inspection |
| `/app/agents/marketing/setup` | Agent: marketing | MarketingSetupScreen | - | Awaiting inspection |
| `/app/agents/prospector` | Agent: prospector | ProspectorOverviewScreen | - | Awaiting inspection |
| `/app/agents/prospector/accounts` | Agent: prospector | ProspectorAccountsScreen | - | Awaiting inspection |
| `/app/agents/prospector/activity` | Agent: prospector | ProspectorActivityScreen | - | Awaiting inspection |
| `/app/agents/prospector/conversations` | Agent: prospector | ProspectorConversationsScreen | - | Awaiting inspection |
| `/app/agents/prospector/strategy` | Agent: prospector | ProspectorStrategyScreen | - | Awaiting inspection |
| `/app/agents/quality` | Agent: quality | QualityOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/quality/cases` | Agent: quality | QualityCasesScreen | - | Awaiting inspection |
| `/app/agents/quality/corrections` | Agent: quality | QualityCorrectionsScreen | - | Awaiting inspection |
| `/app/agents/quality/insights` | Agent: quality | QualityInsightsScreen | - | Awaiting inspection |
| `/app/agents/quality/playbook` | Agent: quality | QualityPlaybookScreen | visual | Awaiting inspection |
| `/app/agents/quality/reviews` | Agent: quality | QualityReviewsScreen | - | Awaiting inspection |
| `/app/agents/quality/standards` | Agent: quality | QualityStandardsScreen | - | Awaiting inspection |
| `/app/agents/recruiter` | Agent: recruiter | RecruiterOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/recruiter/applicants` | Agent: recruiter | ApplicantsScreen | - | Awaiting inspection |
| `/app/agents/recruiter/forms` | Agent: recruiter | FormsHome | - | Awaiting inspection |
| `/app/agents/recruiter/forms/[id]` | Agent: recruiter | FormBuilder | - | Awaiting inspection |
| `/app/agents/recruiter/hiring-needs` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/hiring-setup` | Agent: recruiter | HiringSetupScreen | - | Awaiting inspection |
| `/app/agents/recruiter/interviews` | Agent: recruiter | InterviewsScreen | - | Awaiting inspection |
| `/app/agents/recruiter/offers-agreements` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/onboarding-readiness` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/playbook` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/screening` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/setup` | Agent: recruiter | RecruiterSetupScreen | interaction | Awaiting inspection |
| `/app/agents/retention` | Agent: retention | RetentionOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/retention/continuity-renewals` | Agent: retention | RetentionContinuityScreen | - | Awaiting inspection |
| `/app/agents/retention/needs-attention` | Agent: retention | RetentionAttentionScreen | - | Awaiting inspection |
| `/app/agents/retention/playbook` | Agent: retention | RetentionPlaybookScreen | - | Awaiting inspection |
| `/app/agents/retention/re-engagement` | Agent: retention | RetentionReengagementScreen | - | Awaiting inspection |
| `/app/agents/retention/recovery` | Agent: retention | RetentionRecoveryScreen | - | Awaiting inspection |
| `/app/agents/runs` | Agent: runs | RunList | - | Awaiting inspection |
| `/app/agents/runs/[runId]` | Agent: runs | RunDetail | visual | Awaiting inspection |
| `/app/agents/sales` | Agent: sales | SalesOverviewScreen | interaction | Awaiting inspection |
| `/app/agents/sales/book/[draftId]` | Agent: sales | SalesWorkspace | - | Awaiting inspection |
| `/app/agents/sales/booking-forms` | Agent: sales | BookingFormsHome | - | Awaiting inspection |
| `/app/agents/sales/booking-forms/[id]` | Agent: sales | ExperienceBuilder | - | Awaiting inspection |
| `/app/agents/sales/calls-messages` | Agent: sales | SalesConversationsScreen | - | Awaiting inspection |
| `/app/agents/sales/follow-ups` | Agent: sales | SalesFollowUpsScreen | - | Awaiting inspection |
| `/app/agents/sales/internal-booking` | Agent: sales | InternalBookingScreen | - | Awaiting inspection |
| `/app/agents/sales/new` | Agent: sales | StartDraft | - | Awaiting inspection |
| `/app/agents/sales/pipeline` | Agent: sales | PipelineScreen | - | Awaiting inspection |
| `/app/agents/sales/plans/[planId]` | Agent: sales | PlanDetail | - | Awaiting inspection |
| `/app/agents/sales/playbook` | Agent: sales | SalesPlaybookScreen | visual | Awaiting inspection |
| `/app/agents/sales/quotes-proposals` | Agent: sales | QuotesProposalsScreen | - | Awaiting inspection |
| `/app/agents/sales/setups/[setupId]` | Agent: sales | SetupDetail | - | Awaiting inspection |
| `/app/agents/team-coordinator` | Agent: team-coordinator | PageHeader | - | Awaiting inspection |
| `/app/agents/team-coordinator/[tab]` | Agent: team-coordinator | redirect | - | Redirect (no screen) |
| `/app/agents/workflows` | Agent: workflows | AllWorkflows | interaction | Awaiting inspection |
| `/app/agreements` | Agreements | AgreementsOverview | - | Awaiting inspection |
| `/app/agreements/[id]` | Agreements | AgreementGuard | - | Awaiting inspection |
| `/app/agreements/all` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/archive` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/awaiting-signatures` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/new` | Agreements | NewAgreement | - | Awaiting inspection |
| `/app/agreements/renewals` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/templates` | Agreements | Templates | - | Awaiting inspection |
| `/app/agreements/templates/[id]` | Agreements | AgreementGuard | - | Awaiting inspection |
| `/app/approvals` | Approvals | DecisionsScreen | visual | Awaiting inspection |
| `/app/calendar` | Calendar | Skeleton | - | Awaiting inspection |
| `/app/chat` | Chat | ChatBoundary | - | Awaiting inspection |
| `/app/chat/[id]` | Chat | ChatBoundary | - | Awaiting inspection |
| `/app/chats` | Chats | ChatBoundary | - | Awaiting inspection |
| `/app/cleaners` | Cleaners | CleanersScreen | - | Awaiting inspection |
| `/app/cleaners/[id]/[[...section]]` | Cleaners | CleanerProfileScreen | - | Awaiting inspection |
| `/app/cleaners/crews` | Cleaners | CrewsScreen | - | Awaiting inspection |
| `/app/cleaners/import` | Cleaners | ImportScreen | - | Awaiting inspection |
| `/app/cleaners/onboarding` | Cleaners | TemplateScreen | - | Awaiting inspection |
| `/app/cleaners/onboarding/setup` | Cleaners | OnboardingSetupScreen | - | Awaiting inspection |
| `/app/cleaners/subcontractors` | Cleaners | SubcontractorsScreen | - | Awaiting inspection |
| `/app/clients` | Clients | ClientsScreen | visual | Awaiting inspection |
| `/app/clients/[id]/[[...section]]` | Clients | ClientProfileScreen | - | Awaiting inspection |
| `/app/customers` | Customers | redirect | - | Redirect (no screen) |
| `/app/decisions` | Decisions | redirect | - | Redirect (no screen) |
| `/app/departments/[department]` | Departments | DepartmentScreen | - | Awaiting inspection |
| `/app/finance` | Finance | FinanceScreen | - | Awaiting inspection |
| `/app/finance/setup` | Finance | PaymentsSetup | - | Awaiting inspection |
| `/app/first-work` | First-work | IssueCards | - | Awaiting inspection |
| `/app/founding` | Founding | FoundingClaim | - | Awaiting inspection |
| `/app/founding-partner` | Founding-partner | FoundingPartnerActivation | - | Awaiting inspection |
| `/app/help` | Help | HelpWorkspace | - | Awaiting inspection |
| `/app/help/requests/[id]` | Help | HelpRequestPage | - | Awaiting inspection |
| `/app/inbox` | Inbox | ConversationsScreen | visual + inbox checks | Awaiting inspection |
| `/app/insights` | Insights | InsightsScreen | - | Awaiting inspection |
| `/app/integrations` | Integrations | redirect | - | Redirect (no screen) |
| `/app/knowledge` | Knowledge | KnowledgeLibrary | - | Awaiting inspection |
| `/app/knowledge/[id]` | Knowledge | KnowledgeGuard | - | Awaiting inspection |
| `/app/knowledge/new` | Knowledge | TeachSelestial | - | Awaiting inspection |
| `/app/knowledge/review` | Knowledge | NeedsReview | - | Awaiting inspection |
| `/app/knowledge/sources` | Knowledge | KnowledgeSources | - | Awaiting inspection |
| `/app/knowledge/sources/[id]` | Knowledge | KnowledgeGuard | - | Awaiting inspection |
| `/app/knowledge/test` | Knowledge | TestKnowledge | - | Awaiting inspection |
| `/app/knowledge/usage` | Knowledge | AgentUsage | - | Awaiting inspection |
| `/app/migration` | Migration | MigrationWorkspace | - | Awaiting inspection |
| `/app/objectives` | Objectives | ObjectivesList | - | Awaiting inspection |
| `/app/objectives/[objectiveId]` | Objectives | ObjectiveDetail | - | Awaiting inspection |
| `/app/records` | Records | redirect | - | Redirect (no screen) |
| `/app/recruiter-start` | Recruiter-start | RecruiterStart | - | Awaiting inspection |
| `/app/referrals` | Referrals | ReferEarnPage | - | Awaiting inspection |
| `/app/schedule` | Schedule | redirect | - | Redirect (no screen) |
| `/app/services` | Services | ServicesHome | - | Awaiting inspection |
| `/app/services/[id]` | Services | ServiceBuilder | - | Awaiting inspection |
| `/app/services/changes` | Services | ChangesList | - | Awaiting inspection |
| `/app/services/changes/[id]` | Services | ChangeReview | - | Awaiting inspection |
| `/app/services/imports/[id]` | Services | ImportReview | - | Awaiting inspection |
| `/app/services/new` | Services | NewService | - | Awaiting inspection |
| `/app/services/research` | Services | ResearchHome | - | Awaiting inspection |
| `/app/services/research/[id]` | Services | BriefView | - | Awaiting inspection |
| `/app/services/review` | Services | ReviewAll | - | Awaiting inspection |
| `/app/services/setup` | Services | PricingSetup | - | Awaiting inspection |
| `/app/services/studio` | Services | PricingStudio | - | Awaiting inspection |
| `/app/settings` | Settings | SettingsOverview | - | Awaiting inspection |
| `/app/settings/activity` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/agents` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/agreements` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/ai` | Settings | redirect | - | Redirect (no screen) |
| `/app/settings/billing` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/business` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/company-messages` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/compliance` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/connections` | Settings | redirect | - | Redirect (no screen) |
| `/app/settings/developers` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/developers/keys` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/developers/usage` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/developers/webhooks` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/dispatch` | Settings | redirect | - | Redirect (no screen) |
| `/app/settings/integrations` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/integrations/google-sheets` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/integrations/highlevel` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/integrations/quickbooks` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/integrations/quo` | Settings | QuoSetupScreen | - | Awaiting inspection |
| `/app/settings/jobber` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/messaging` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/notifications` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/people` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/recruiting` | Settings | redirect | - | Redirect (no screen) |
| `/app/settings/security` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/services` | Settings | redirect | - | Redirect (no screen) |
| `/app/settings/support-access` | Settings | SectionPage | - | Awaiting inspection |
| `/app/setup` | Setup | SetupScreen | - | Awaiting inspection |
| `/app/setup/business` | Setup | BusinessSetup | - | Awaiting inspection |
| `/app/team` | Team | redirect | - | Redirect (no screen) |
| `/app/texting` | Texting | IssueCards | - | Awaiting inspection |

Staff console routes (`/staff/*`, 45) and the cleaner portal (`/work/*`) are out of this pass's scope except the job-offer page, which is listed under Dispatch.

