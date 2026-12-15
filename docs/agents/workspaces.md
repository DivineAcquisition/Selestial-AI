# Agent workspaces · implementation and preservation

Discovery base `24bd2750` (main, #341), refreshed to `8eab61e4` (#340 and #328) before final verification. No matching overlapping open PR in the GitHub agent search. The registry, sidebar, lock gate and real route files take precedence over the old foundation diagram. No route changes. The named agent link already navigates and its sibling disclosure only toggles. SidebarStateProvider stores expansion per user and business. Shared Home, Chat, Inbox, help, contextual panels, badge facts and upgrade prompts stay in the shell.

## Checklist

- [x] Inspect registry, shell, overviews, guided setup, application builder, approvals, chat, runtime and permissions. Compare both references and read Next client/navigation guides.
- [x] Start clean baseline tests. First run had 33 failing files including loopback denials and 5s timeouts. All 278 tests in those files passed in isolation with local sockets and a 30s timeout.
- [x] Reference briefing, embedded conversation, history, operations and Recruiter application
- [x] Recruiter journey and responsive visual review
- [x] Six remaining live agents, gate and feature regression
- [ ] Type check, lint, tests, browser evidence and isolated production build
- [ ] Rollout notes and draft PR

## Preservation ledger

Each former root below moves intact to **Operations** on the same root. This also retains readiness fixes, measured outcomes and knowledge controls. Existing tabs and their nested URLs stay at their old entry points. Every row inherits the company's entitlement and area checks. Office, manager and owner keep their existing reads. Manager and owner actions, owner-only settings, approvals and plan-specific restrictions stay in their original components and server procedures. The lock gate still offers historical records read-only. The navigation contract, browser workspace checks and the listed domain suites cover these paths.

| Agent and work tabs | Preserved root actions, nested work and exceptions | Controls and tests |
| --- | --- | --- |
| Recruiter · Applicants, Interviews, Application forms, Playbook | Onboarding, setup progress and objectives, pipeline stage counts, search, list/board, Everyone, Needs a decision, Offers, Onboarding, import, applicant details, briefs, files, messages, interviews, offers, agreements, readiness. Hiring mailbox runs and repair, business email, possibly hiring, findings, prepared sends, edit/dismiss/bulk, reminders, scheduled follow-ups, staffing tasks, outcomes and Ask. Roles, hiring answers, screening, messages, automation, workflows, changes, guided setup, form builder, versions, preview, publish and sharing. | Recruiting area, Recruiter-only plan, manager edits, owner settings and publish, human hiring decisions. recruiterBoundary, recruiterForms, recruiterSetup, recruiterFindings, agent configuration and workspaceTools. |
| Sales · Pipeline, Internal Booking, Quotes & Proposals, Follow-ups, Conversations, Booking Forms, Playbook | Readiness fixes, objectives, pause, inquiry and import, held messages and review, opportunity drawer, customer replies, current work, bookings, finished tasks, period measures. Booking drafts, proposal, service setup, recurring plans, booking form editor, preview, tests and versions. | Existing review, recipient, consent, pricing and booking checks. Sales inquiries, booking, import and Playbook tests. |
| Dispatch · Dispatch Board, Schedule, Offers & Coverage, Live Jobs, Action Links, Playbook | Pause, readiness, objectives, approvals, tasks by actor, today/tomorrow coverage buckets and visit detail, staffing, compliance, live progress, offers, cleaner eligibility, assignment and activity. | Dispatch authority, access and compliance checks. Dispatch views, assignment and action-link tests. |
| Retention · Needs Attention, Recovery, Continuity & Renewals, Re-engagement, Playbook | Pause, read records, remedies, approvals, overdue commitments, case details, corrections, renewals, recent closed cases, performance and unavailable sources. | Consent, timing, suppression and discount checks. Retention and Playbook suites. |
| Care · Requests, Follow-ups, Playbook | Pause, urgent requests, decisions, approvals, conversations, open work, promised updates, failed steps, recovery and completions. | Care, delivery and escalation policy. clientCare and care screen suites. |
| Quality · Reviews, Cases, Corrections, Standards, Insights, Playbook | Pause, connections, decisions, reviews of eligible visits, evidence, checklists, case detail, correction, running and finished work, insights. | Evidence access, inspection and permissions. Quality screen, standards and review tests. |
| Marketing · Campaigns, Creative Studio, Results, Playbook | Pause, opportunities, campaign creation and detail, weekly reviews, seven stages, versions, copy and creative edits, approval, launch package, manual launch and reporting, content calendar, results, traces and retry. | Owner launch and spending controls. Marketing, creative and Playbook suites. |
| Prospector · Accounts, Conversations, Activity, Playbook | Coming-soon root and existing notices only. Retired Team Coordinator redirects and links stay separate. | Availability and navigation tests. |

Agent chat uses agentChat.agents, threads/thread, unread/read, openFeed, remove, send/stop, uploadUrl/registerUpload and the existing user-bound runs. Tool wrappers, permission ceilings, person checks, metering, inspection, consent and inline approvals own execution. Company Chat, customer messages and the hiring inbox remain distinct. An agent result can only use the native display types or authorized domain records.
