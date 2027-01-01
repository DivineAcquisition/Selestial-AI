# Phase 2: workspace-by-workspace progress

Working record for the Phase 2 brief (December 15, 2026). Branch `claude/wizardly-feynman-wmvt4s`. Development fixtures only; nothing deployed.

Status words: Awaiting inspection · Inspected · Redesign required · Implemented · Visually verified · No changes necessary · Blocked. A screen is not "done" because it inherits the Phase 1 tokens.

Harness column: which deterministic harness renders the screen today (`visual` = tests/visual/app.mjs, `interaction` = tests/interaction/run.mjs). Screens with none cannot be rendered without new fixtures.

## Results so far

Scores are one reviewer's judgment from the rendered screenshots, on the brief's 1-10 scale. They are not measured
and are not independent. "Before" is the Phase 1 render of the same fixture; "after" is this pass.

| Workspace | What changed | Evidence | Before | After |
|---|---|---|---|---|
| Home (`/app`) | Order is now: header, problems (attention), then "Needs you" (up to four decisions, two across) and "Up next" (indicators and schedule) in the leading column, with the daily briefing and agent activity in a side column. Team, This week and the full Recent activity follow. The duplicate activity preview no longer sits above the decisions. Same queries; the order test was rewritten to the new order, and no assertion was dropped. | visual harness: `home`, `home-office` at 5 sizes and the 12-viewport sweep | 6 | 7.5 |
| Agent brief, all seven agents (`/app/agents/<agent>`) | Shared `Briefing` rebuilt as a working surface. The centred 32px hero and repeated portrait are gone. The left column has the composer, shortcuts, setup warning and a "Needs your decision" list (initials, Urgent chip, due time, one action per row, the first four rows, then "View all"). The right column has a "Recent activity" timeline of finished work. Data, links and exported types are unchanged. No score, confidence or reasoning is shown that the record does not hold. | interaction harness: `*-brief`, `phone-*`, 85/85 checks | 5 | 7 |
| Playbook tab strip (Dispatch, Sales, Quality, Retention, Hiring setup, Care setup, Marketing setup) | Tabs wrap onto a second line instead of scrolling sideways, where tabs were hidden. The "Detailed controls" group wraps as one unit. The selected tab is a lavender pill. | visual: `playbook-dispatch`, `playbook-sales` | 6 | 7 |
| Sidebar work tabs | Long names ("Offers & Coverage") wrap to two lines beside their badge instead of being cut off. | every operator capture | 6 | 7 |
| Settings › Integrations | The gradient landing hero with eight large agent cards becomes three things: a status summary (Connected, Need you, Being set up), counted from the overview query's cards and their health notices; the search box; and a row of agent filter chips, the same filter as before. The permission note follows. The connections address moves below the catalogue. The catalogue now starts above the fold at 1366. | visual: `integrations` (new), 12-viewport sweep | 5.5 | 7 |
| Clients directory | At 1366 the street name was held on one line and ran into the Services column. It now wraps, and both columns keep a minimum width. | visual: `clients` | 6 | 7 |
| Approvals | Inspected and left unchanged. | visual: `approvals` | 7 | 7 |
| Operations › schedule tool (`ScheduleBoard`) | Inspected and left unchanged: one table, a Today/Tomorrow/Week switch and status chips. | visual: `schedule-board` (new) | 7 | 7 |
| Selestial AI chat, empty state (`/app/chat`) | A new chat now opens like a chat app: the mark, a heading ("What would you like to work on?"), the composer in the middle of the page, and the starter prompts as pills under it. Once a conversation exists, the thread reads top to bottom and the composer sticks to the foot, as before. Same composer, models and permissions; company chat and department chat stay separate. | visual: `chat` (new) at 5 sizes | 5.5 | 7.5 |
| Agent brief, all seven agents (second pass) | The brief is now one centred column (max 48rem) like a chat app: title and summary centred, the composer, shortcut pills centred under it, then "Needs your decision" and "Recent activity" below in the same column. This replaces the two-column layout of the first pass. | interaction harness: `*-brief`, `phone-*` | 7 | 7.5 |
| Customer Care › Follow-ups | The four columns use one shared grid, so the client, reason, visit and status columns line up row to row. The reason wraps to three lines instead of one, and the visit line is no longer cut off. | visual: `care-follow-ups` (new) | 6 | 7 |
| Playbook tab strip on a phone | Under 640px the tabs scroll sideways in one row with a fade at the right edge, and the chosen tab scrolls into view. From 640px they wrap as before. | interaction: gallery check, `gallery-*-390` | 6 | 7 |
| Sales › Pipeline | Five separate metric cards become one "Last 30 days" strip. All five stages fit across at 1366 (columns were 16rem minimum and the last stage was off screen). Card actions are smaller and sit on one ruled line. | visual: `pipeline` (new) | 5.5 | 7 |
| Dispatch › Board | An empty column keeps its title and hint but is narrower (12.5rem instead of 19rem), so the columns that hold visits stay in view. The board still scrolls sideways. | visual: `dispatch-board` (new) | 6 | 7 |
| Quality (reviews, cases, corrections, standards, insights), Care requests | Rendered and inspected; no layout defect found, left unchanged. | visual: `quality-*`, `care-requests` (new) | 7 | 7 |
| Setup and playbook screens (Sales, Retention, Dispatch, Quality, Care, Marketing, Recruiter, pricing, coverage, payments setup, standards, All workflows) | Rendered at 1366 and 390 by a new interaction check and inspected. No change beyond the phone tab strip above. | interaction: "setup and playbook screens open at desk and phone widths" | - | - |
| Recruiter workspace with application preview | Inspected at 1660 wide: thread and composer on the left, preview with Publish on the right. Left unchanged. | interaction: `recruiter-wide` | 7 | 7 |
| Settings › My notifications, Activity history | Rendered for the first time (new fixtures). At 390 the subjects of recent notices were cut off mid-name; they now wrap to two lines with the full subject as a tooltip. Otherwise left unchanged: the switches, "Always on" locks and delivery chips read clearly at every size. While these two pages rendered, the browser asked for Stripe's script, which this sandbox's network blocks; both pages rendered complete without it. | visual: `settings-notifications`, `settings-activity` (new) | 6.5 | 7 |
| Recruiter › Applicants | The stage strip of eight separate rounded boxes (dashed when empty, cut off sideways on a phone) becomes one ruled strip: label above count, the chosen step tinted with an underline, four across on a phone so every step shows. The three full-width filter menus become compact ones on one line. Each row now has the applicant's initials, the name with its stage as a chip, role, source and the date they applied, the next step, and who acts next aligned at the right. Same query, same filters, same detail panel. The strip is shared with the Recruiter brief's pipeline. | visual: `recruiter-applicants` (new) | 6 | 7.5 |
| Sales › Quotes & Proposals | Quote rows were a wrap of name, amount, chip and link at a different place on every row. They are now an aligned table with column names (Customer, First visit, Status), initials, and for a recurring quote the price of each visit after the first ("then $140 a visit", from the quote's own visit total). The status filters show how many quotes each holds. Proposal and draft rows wrap long names instead of cutting them off. | visual: `sales-quotes` (new) | 5.5 | 7.5 |
| Cleaners directory | The four tall overview cards, each repeating its title as a sentence, become one ruled strip that still filters the directory (the definition is the cell's tooltip and is read to screen readers). The directory now starts above the fold at 1366. Cards, attention list and filters are unchanged. | visual: `cleaners` (new) | 6 | 7 |
| Calendar | At 1366 the "Needs attention" rail took 18rem beside the week, which left a day about 90px wide and overlapping visits unreadable. The rail now appears only when the main column is at least 80rem wide (about 1536px with the sidebar open); below that it is the same line that opens, used on phones. Each day is about a third wider at 1366. Overlapping visits on one day still share the day's width in lanes; that layout was not changed. | visual: `calendar` (new) at 12 sizes | 5.5 | 7 |
| Revenue (Finance) overview | Rendered for the first time (new fixture). Three phone defects fixed. (1) The eight-week chart was a fixed 640-unit drawing scaled down to the column, so on a phone its axis labels were about 5px tall; it is now drawn at the width it is shown at, labels stay their real size, and every other week is labelled where eight would touch (always the latest). (2) At 320 the page was 12px wider than the screen: the chart's screen-reader table used `sr-only`, which a table ignores; it is now hidden inside a div. The same fix was applied to the agent chat's chart table. (3) The money strip's two dollar amounts side by side did not fit under 380px; it is one column there. The section tabs, which scroll sideways on a phone, now fade at the edge. The overview layout itself (money strip, chart, coming up, activity, side column) was inspected and kept. | visual: `finance` (new) at 12 sizes | 6 | 7 |

### Foundation pass: shared components (fourth pass)

The aim of this pass was to fix things once in shared code rather than page by page. Research: Vercel's Geist
system was read (vercel.com/geist: materials, type, colour steps). linear.app and docs.stripe.com could not be
reached from this sandbox (blocked by its network policy), so nothing here is taken from them beyond general
knowledge.

| Change | Where it lands | Before | After |
|---|---|---|---|
| Radius: the operator scale steps down (`--radius` 0.5rem to 0.4rem: controls about 6px, cards 9px, panels 11.5px), closer to Geist's 6px surfaces. | every operator screen | - | - |
| One view switcher. `SegmentedControl`, the list toolbar's `ViewTabs` and `LayoutToggle`, Home's Today/Tomorrow/Week, the applicant views and the Approvals filters were five different looks (separate bordered chips, round pills, lavender-filled pills). They are now one tray with the chosen option raised on it (`trayGroup`/`trayItem` in `selection/tokens.ts`). Every option keeps the same weight, so choosing one does not shift the others. Native radios, `role="tab"` and `aria-pressed` semantics are unchanged. | 22 segmented controls, 8 list toolbars, Home, Applicants, Approvals, Quality Insights | 6 | 7.5 |
| Sales status chips now use the shared Badge, like every other status in the workspace. | Sales | - | - |
| No box in a box. 84 panels had content that padded itself inside a panel that already padded it, so their content sat about 36px in. They were found by a script and are now `flush`, and their content padding matches the panel header from 640px up. The 17 the script could not decide were left unless fixed by hand below. Empty states inside a panel drop their own dashed frame (`data-surface="panel"`). A new `PageSection` puts a heading, count and lead above a set of cards instead of wrapping them in another box. | Quality, Marketing, Integrations sub-panels, Settings team, Care overview, staff console | 6 | 7 |
| Approvals: one soonest-first column (max 48rem) instead of two uneven columns, so the order on screen is the order j and k move through. Filters are two trays. | visual: `approvals` | 7 | 7.5 |
| Home: decision-card facts read as one line, the action footer is ruled, and agent work state is one quiet line that leaves out zero counts. | visual: `home` | 7.5 | 8 |
| Quality › Standards: the explainer is a short note, your standards are ruled rows, templates are cards under a section heading, and a disabled "Use as the company default" now says why (a company draft is open). | visual: `quality-standards` | 5.5 | 7.5 |
| Quality › Insights: period switch on the tray, double padding removed, proposals as ruled rows. | visual: `quality-insights` | 6 | 7 |
| Integrations: each category is a heading over its tiles, not a panel around them. | visual: `integrations` | 7 | 7.5 |
| Recruiter › Interviews (new fixture): the step columns are quiet lanes with white cards; an empty step says "No one at this step" instead of a centred "None"; open times in the agenda are plain rows, not dashed boxes. | visual: `recruiter-interviews` (new) | 6 | 7 |
| Revenue: the empty "Ready for you" rail no longer draws a divider under its header with nothing below; two gradient icon tiles are flat brand tiles like the rest. | visual: `finance` | 7 | 7 |
| Care › Requests: urgent and waiting requests keep a thin coloured edge; the full amber outline is gone. The status and urgency words are unchanged. | visual: `care-requests` | 7 | 7.5 |
| Clients: headers stay on one line, the client column is capped so Attention is not squeezed to one word per line. The table still fits at 1366. | visual: `clients` | 7 | 7.5 |

Checks after the fourth pass: typecheck clean; lint 0 errors and 4 warnings, none in files this pass changed; unit
tests 5480 passed, 25 skipped; interaction harness 86/86; visual harness on all 63 screens, 371 captures in light and
dark, exit 0 (no page wider than the screen); production build succeeded with deploy variables unset. Chromium only.
Nothing was deployed and no live provider was called.

Honest position against the brief's 9/10 target: no screen here is at 9 by this reviewer's judgment. The changed
screens sit around 7 to 8. What still separates them from 9: many other one-off toggles and tab styles (87
`aria-pressed`/`aria-selected` uses across 40 files; the underline tabs and multi-select chips among them are a
different control and were left), about 80 inset boxes (`rounded-xl border bg-background`) inside panels, long
page leads, and the screens below that have never been rendered.

Not done in this pass, each still "Awaiting inspection" below: Sales follow-ups and booking; Recruiter
forms; the Dispatch schedule lanes, offers and live jobs; Retention and Marketing
sub-screens; Prospector; customer and cleaner records; the other Revenue tabs (invoices, expenses, team pay) and Usage; Settings sections other than
Integrations, My notifications and Activity history; the Services builders; the workflow canvas (only rendered by the interaction harness, not
redesigned); onboarding. Most have no harness fixture yet, so they cannot be rendered deterministically without
writing one first.

Checks run on this branch after the third pass (Applicants, Quotes, Cleaners, Calendar, Revenue): typecheck clean;
lint 0 errors and 4 warnings, none in files this pass changed; unit tests 5480 passed, 25 skipped (run before the
Revenue changes; the Revenue and agent-chat tests were re-run after them and passed); interaction harness 86/86;
visual harness on all seventeen screens added in Phase 2, at 5 sizes in light and dark, 136 captures, exit 0, with
Calendar and Revenue also at all 12 sizes; production build succeeded with deploy variables unset. Nothing was
deployed, and no live provider was called. Every fixture name, address, amount and event is invented.

The visual harness now names the elements that stick out when a page is wider than the screen (it skips anything clipped by a scrolling ancestor).

Browsers: Chromium only. WebKit and Firefox are not installed in this environment, and installing Playwright
browsers is not permitted here. Nothing in this pass is verified in Safari or Firefox.

## Dependencies

No package was added in Phase 2. Every change uses what the app already ships: Base UI primitives through
`src/components/ui`, `motion` for movement, `@xyflow/react` for the workflow canvas, and the Phosphor icon adapter.
The brief's list (TanStack Table and Virtual, Recharts, Tremor, Magic UI, Aceternity, React Bits, Assistant UI) was
not adopted: none of the screens changed here needed a capability those packages add over the existing primitives,
and each would add bundle weight and a second way to draw the same thing. This is a judgment from the screens
changed so far, not a measured comparison.

## Inventory

| Route | Workspace | Primary component | Harness | Status |
|---|---|---|---|---|
| `/app` | Home | OverviewScreen | visual | Visually verified (redesigned: decisions and today lead; briefing and agent activity beside) |
| `/app/agents/chat` | Agent: chat | AgentChatScreen | - | Awaiting inspection |
| `/app/agents/customer-care` | Agent: customer-care | CareOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/customer-care/playbook` | Agent: customer-care | CareSetupScreen | interaction | Inspected at 1366 and 390 (phone tabs scroll) |
| `/app/agents/customer-care/follow-ups` | Agent: customer-care | CareFollowUpsScreen | visual | Visually verified (columns aligned; reason wraps) |
| `/app/agents/customer-care/requests` | Agent: customer-care | CareRequestsScreen | visual | Visually verified (fourth pass: tray views, quieter attention edge) |
| `/app/agents/dispatch` | Agent: dispatch | DispatchOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/dispatch/action-links` | Agent: dispatch | ActionLinksScreen | - | Awaiting inspection |
| `/app/agents/dispatch/dispatch-board` | Agent: dispatch | DispatchBoardScreen | visual | Visually verified (empty columns narrower) |
| `/app/agents/dispatch/live-jobs` | Agent: dispatch | LiveJobsScreen | - | Awaiting inspection |
| `/app/agents/dispatch/offers-coverage` | Agent: dispatch | OffersCoverageScreen | - | Awaiting inspection |
| `/app/agents/dispatch/playbook` | Agent: dispatch | PlaybookScreen | visual | Visually verified (tab strip wraps; 12 viewports for Dispatch) |
| `/app/agents/dispatch/schedule` | Agent: dispatch | DispatchScheduleScreen | - | Awaiting inspection: needs a dispatchViews:schedule fixture to render |
| `/app/agents/marketing` | Agent: marketing | MarketingOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/marketing/campaigns` | Agent: marketing | CampaignsScreen | - | Awaiting inspection |
| `/app/agents/marketing/campaigns/[campaignId]` | Agent: marketing | CampaignBuilder | - | Awaiting inspection |
| `/app/agents/marketing/content-creative` | Agent: marketing | CreativeStudio | - | Awaiting inspection |
| `/app/agents/marketing/lead-sources` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/performance` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/playbook` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/promotions` | Agent: marketing | redirect | - | Redirect (no screen) |
| `/app/agents/marketing/results` | Agent: marketing | ResultsScreen | - | Awaiting inspection |
| `/app/agents/marketing/playbook` | Agent: marketing | MarketingSetupScreen | interaction | Inspected at 1366 and 390 |
| `/app/agents/prospector` | Agent: prospector | ProspectorOverviewScreen | - | Awaiting inspection |
| `/app/agents/prospector/accounts` | Agent: prospector | ProspectorAccountsScreen | - | Awaiting inspection |
| `/app/agents/prospector/activity` | Agent: prospector | ProspectorActivityScreen | - | Awaiting inspection |
| `/app/agents/prospector/conversations` | Agent: prospector | ProspectorConversationsScreen | - | Awaiting inspection |
| `/app/agents/prospector/playbook` | Agent: prospector | ProspectorStrategyScreen | - | Awaiting inspection |
| `/app/agents/quality` | Agent: quality | QualityOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/quality/cases` | Agent: quality | QualityCasesScreen | visual | Inspected (no change needed) |
| `/app/agents/quality/corrections` | Agent: quality | QualityCorrectionsScreen | visual | Inspected (no change needed) |
| `/app/agents/quality/insights` | Agent: quality | QualityInsightsScreen | visual | Visually verified (fourth pass: flush panels, tray period, ruled proposals) |
| `/app/agents/quality/playbook` | Agent: quality | QualityPlaybookScreen | interaction | Inspected at 1366 and 390 (phone tabs scroll) |
| `/app/agents/quality/reviews` | Agent: quality | QualityReviewsScreen | visual | Inspected (no change needed) |
| `/app/agents/quality/standards` | Agent: quality | QualityStandardsScreen | visual | Visually verified (fourth pass: rebuilt as note, ruled rows, template section) |
| `/app/agents/recruiter` | Agent: recruiter | RecruiterOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/recruiter/applicants` | Agent: recruiter | ApplicantsScreen | visual | Visually verified (stage strip, compact filters, record rows) |
| `/app/agents/recruiter/forms` | Agent: recruiter | FormsHome | - | Awaiting inspection |
| `/app/agents/recruiter/forms/[id]` | Agent: recruiter | FormBuilder | - | Awaiting inspection |
| `/app/agents/recruiter/hiring-needs` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/playbook` | Agent: recruiter | HiringSetupScreen | interaction | Inspected at 1366 and 390 (phone tabs scroll) |
| `/app/agents/recruiter/interviews` | Agent: recruiter | InterviewsScreen | visual | Visually verified (fourth pass: lanes, plain open-time rows) |
| `/app/agents/recruiter/offers-agreements` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/onboarding-readiness` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/playbook` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/screening` | Agent: recruiter | redirect | - | Redirect (no screen) |
| `/app/agents/recruiter/setup` | Agent: recruiter | RecruiterSetupScreen | interaction | Awaiting inspection |
| `/app/agents/retention` | Agent: retention | RetentionOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/retention/continuity-renewals` | Agent: retention | RetentionContinuityScreen | - | Awaiting inspection |
| `/app/agents/retention/needs-attention` | Agent: retention | RetentionAttentionScreen | - | Awaiting inspection |
| `/app/agents/retention/playbook` | Agent: retention | RetentionPlaybookScreen | interaction | Inspected at 1366 and 390 (phone tabs scroll) |
| `/app/agents/retention/re-engagement` | Agent: retention | RetentionReengagementScreen | - | Awaiting inspection |
| `/app/agents/retention/recovery` | Agent: retention | RetentionRecoveryScreen | - | Awaiting inspection |
| `/app/agents/runs` | Agent: runs | RunList | - | Awaiting inspection |
| `/app/agents/runs/[runId]` | Agent: runs | RunDetail | visual | Awaiting inspection |
| `/app/agents/sales` | Agent: sales | SalesOverviewScreen | interaction | Visually verified (brief centred in one column; interaction harness) |
| `/app/agents/sales/book/[draftId]` | Agent: sales | SalesWorkspace | - | Awaiting inspection |
| `/app/agents/sales/booking-forms` | Agent: sales | BookingFormsHome | - | Awaiting inspection |
| `/app/agents/sales/booking-forms/[id]` | Agent: sales | ExperienceBuilder | - | Awaiting inspection |
| `/app/agents/sales/conversations` | Agent: sales | SalesConversationsScreen | - | Awaiting inspection |
| `/app/agents/sales/follow-ups` | Agent: sales | SalesFollowUpsScreen | - | Awaiting inspection |
| `/app/agents/sales/internal-booking` | Agent: sales | InternalBookingScreen | - | Awaiting inspection |
| `/app/agents/sales/new` | Agent: sales | StartDraft | - | Awaiting inspection |
| `/app/agents/sales/pipeline` | Agent: sales | PipelineScreen | visual | Visually verified (one metrics strip; five stages in view) |
| `/app/agents/sales/plans/[planId]` | Agent: sales | PlanDetail | - | Awaiting inspection |
| `/app/agents/sales/playbook` | Agent: sales | SalesPlaybookScreen | visual | Visually verified (tab strip wraps; 12 viewports for Dispatch) |
| `/app/agents/sales/quotes-proposals` | Agent: sales | QuotesProposalsScreen | visual | Visually verified (aligned quote table) |
| `/app/agents/sales/setups/[setupId]` | Agent: sales | SetupDetail | - | Awaiting inspection |
| `/app/agents/team-coordinator` | Agent: team-coordinator | PageHeader | - | Awaiting inspection |
| `/app/agents/team-coordinator/[tab]` | Agent: team-coordinator | redirect | - | Redirect (no screen) |
| `/app/workflows` | Company: workflows | WorkflowsHub | interaction | Inspected at 1366 and 390 (no change needed) |
| `/app/agreements` | Agreements | AgreementsOverview | - | Awaiting inspection |
| `/app/agreements/[id]` | Agreements | AgreementGuard | - | Awaiting inspection |
| `/app/agreements/all` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/archive` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/awaiting-signatures` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/new` | Agreements | NewAgreement | - | Awaiting inspection |
| `/app/agreements/renewals` | Agreements | Library | - | Awaiting inspection |
| `/app/agreements/templates` | Agreements | Templates | - | Awaiting inspection |
| `/app/agreements/templates/[id]` | Agreements | AgreementGuard | - | Awaiting inspection |
| `/app/approvals` | Approvals | DecisionsScreen | visual | Visually verified (fourth pass: one column, tray filters, inline facts) |
| `/app/calendar` | Calendar | Skeleton | visual | Visually verified (attention rail only where the week stays readable) |
| `/app/chat` | Chat | ChatBoundary | visual | Visually verified (centred empty state like a chat app) |
| `/app/chat/[id]` | Chat | ChatBoundary | - | Awaiting inspection |
| `/app/chats` | Chats | ChatBoundary | - | Awaiting inspection |
| `/app/cleaners` | Cleaners | CleanersScreen | visual | Visually verified (overview strip) |
| `/app/cleaners/[id]/[[...section]]` | Cleaners | CleanerProfileScreen | - | Awaiting inspection |
| `/app/cleaners/crews` | Cleaners | CrewsScreen | - | Awaiting inspection |
| `/app/cleaners/import` | Cleaners | ImportScreen | - | Awaiting inspection |
| `/app/cleaners/onboarding` | Cleaners | TemplateScreen | - | Awaiting inspection |
| `/app/cleaners/onboarding/setup` | Cleaners | OnboardingSetupScreen | - | Awaiting inspection |
| `/app/cleaners/subcontractors` | Cleaners | SubcontractorsScreen | - | Awaiting inspection |
| `/app/clients` | Clients | ClientsScreen | visual | Visually verified (column collision at 1366 fixed) |
| `/app/clients/[id]/[[...section]]` | Clients | ClientProfileScreen | - | Awaiting inspection |
| `/app/customers` | Customers | redirect | - | Redirect (no screen) |
| `/app/decisions` | Decisions | redirect | - | Redirect (no screen) |
| `/app/departments/[department]` | Departments | DepartmentScreen | visual (schedule tool) | Inspected (Operations schedule tool only); no changes necessary |
| `/app/finance` | Finance | FinanceScreen | visual | Visually verified (phone chart, 320 overflow, money strip) |
| `/app/finance/setup` | Finance | PaymentsSetup | - | Awaiting inspection |
| `/app/first-work` | First-work | IssueCards | - | Awaiting inspection |
| `/app/founding` | Founding | FoundingClaim | - | Awaiting inspection |
| `/app/founding-partner` | Founding-partner | FoundingPartnerActivation | - | Awaiting inspection |
| `/app/help` | Help | HelpWorkspace | - | Awaiting inspection |
| `/app/help/requests/[id]` | Help | HelpRequestPage | - | Awaiting inspection |
| `/app/inbox` | Inbox | ConversationsScreen | visual + inbox checks | Inspected; Phase 1 layout kept (fluid columns, no fourth column) |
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
| `/app/settings/activity` | Settings | SectionPage | visual | Inspected (no change needed) |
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
| `/app/settings/connected-apps` | Settings | SectionPage | visual | Visually verified (header redesigned: status summary, filter chips) |
| `/app/settings/connected-apps/google-sheets` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/connected-apps/highlevel` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/connected-apps/quickbooks` | Settings | Skeleton | - | Awaiting inspection |
| `/app/settings/connected-apps/quo` | Settings | QuoSetupScreen | - | Awaiting inspection |
| `/app/settings/jobber` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/messaging` | Settings | SectionPage | - | Awaiting inspection |
| `/app/settings/notifications` | Settings | SectionPage | visual | Visually verified (notice subjects wrap on phones) |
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

