# Selestial Workflows: capability map

What each of the eight agents already does, so every workflow is built on the code that runs today and every side
effect has one owner. Read at branch `claude/gracious-lovelace-69pl73`, 12 December 2026.

**How far each entry was checked.** *Traced* means the path was followed through the code and exercised by tests in
this work. *Located* means the module, permission and schedule were found and named, but the path was not followed
end to end in this session. Dispatch's callout cover, Sales' quote follow-up and Recruiter's application reminders are
traced. Treat every *located* line as unverified until a later phase traces it.

**Status words.** **Existing**: the domain behaviour is there and runs today. **Partial**: some of it is there; the
gap is named. **New**: added by Selestial Workflows. **Not located**: nothing found; it needs building or the
dependency needs reporting before a template can offer it. Dispatch, Sales and Recruiter have a Workflows section in
their Playbook; no other agent has one yet.

## The boundaries this keeps

Three things already exist, and Selestial Workflows keeps them apart:

- **Readable steps** (`src/components/app/agentic/workflow.tsx`, `WorkflowSteps`, and the map in
  `workflow-map.tsx`) describe what an agent does. They run nothing.
- **Configuration plans** (`convex/configurationPlans.ts`, `convex/lib/plans/engine.ts`) carry reviewed changes to
  business settings. Approving one approves a settings change, never the future actions those settings allow.
- **Agent tools and domain functions** (`convex/lib/*`, `convex/agents/tools/*`) do the operational work, each gated
  by its permission in `convex/lib/permissionCatalog.ts` at the moment it acts.

A published workflow is a settings change (reviewed, versioned, owner-published). Every action it leads to is still
decided action by action by the agent's own permission: Off, Ask first, Act and tell me, Act. Publishing the callout
rule does not approve a single offer; with cover on Ask first, each offer still waits in Approvals.

## Shared pieces every agent uses

| Concern | Where it lives |
| --- | --- |
| Authority per action | `convex/lib/permissionCatalog.ts` (93 actions over 8 agents), `convex/lib/authority.ts#authorityFor`, `convex/lib/approvalQueue.ts#requestApproval`, `crons: approvals.expireDue` (15 min) |
| Person-only decisions | `PERSON_ONLY` in the permission catalog: no level grants them |
| Events and history | `convex/lib/events.ts#recordEvent`, `convex/lib/playbookHistory.ts#keepVersion` |
| Notices to members | `convex/lib/notify/fromEvents.ts` → `route.ts#notifyMembers` → `messages` (purpose `member_notice`) |
| Texts and email | `convex/lib/messaging/outbox.ts#queueMessage`, `policy.ts` (quiet hours, consent, suppression), provider callbacks, `messaging.sweepStuck` (5 min) |
| Cross-agent handoffs | `convex/lib/dispatch/handoffs.ts#handOff` (tasks), `convex/intelligence/handoffs.ts` |
| Plan and agent access | `convex/lib/billing/access.ts#agentMayAct`, `PLAN_FEATURES` in `convex/lib/billing/catalog.ts` |
| Export and deletion | `convex/lib/trust/exportTables.ts`, `convex/lib/trust/companyDeletion.ts` |
| Message wording and AI writing | **New**: `convex/lib/workflows/messageDesign.ts` (modes, merge fields, checks, browser-safe), `messageWriter.ts` (the model path, `follow_up_draft` pricing), `convex/workflowWriting.ts` (Recruiter's and Sales' reminders), the designer and inspector in `src/components/app/workflows/message-designer.tsx`. See [06](06-communication-designer.md) |
| AI credits | `convex/lib/billing/executions.ts#openExecution` / `finishExecution`, `reserve.ts#reserveExecution`, `rateCards.ts` (`follow_up_draft`: 1 credit on `2026-12w`, in force once `BILLING_RATE_CARD` names it) |
| Workflows from chat | **New**: `convex/lib/actions/workflows.ts` (`read_workflow`, the scoped `draft_*` edits, `explain_sales_follow_up`), one `WorkflowAuthoring` entry per workflow (`convex/lib/workflows/authoring.ts`), reached by Company Chat, the Dispatch, Sales and Recruiter chats and configuration plans through the shared action adapters. Drafts, and with a person's approval of the exact preview: publish (Owner), pause (Manager), resume and delete (Owner). See [07](07-chat-authoring.md) and [08](08-running-work.md) |
| Running work | **New**: `companies.pausedWorkflows`; `pauseWorkflow`, `resumeWorkflow`, `deleteWorkflow` in `lib/workflows/store.ts`; `pause`, `resume`, `remove` on each workflow module; `RunningControls` on the three Workflows sections. Paused: new work follows the Playbook, pinned work keeps its revision. See [08](08-running-work.md) |
| The builder | **New**: a drag-and-drop canvas per workflow with the agent's own palette, compiled to its existing settings: `src/lib/app/builder/*`, `src/components/app/workflows/builder/*`. See [11](11-builder-canvas.md) |
| Finding workflows and the work under them | **New**: `convex/workflowsActivity.ts#overview`, `/app/agents/workflows` (`src/components/app/workflows/all-workflows.tsx`). Each record's control is its agent's own mutation (`dispatch.takeOver`/`handBack`, `applications.takeOver`/`handBack`, `salesFollowUps.cancel`). See [10](10-all-workflows.md) |

`PLAN_FEATURES.advanced_workflows` ("Advanced workflow customization", Expand only, `built: false`) exists in the
billing catalog. Built-in workflows don't read it: the owner decided they are on every plan with the agent; it is
kept for custom workflows, which are not built.

## Contract

Each workflow is described once in `convex/lib/workflows/catalog.ts`: its trigger event and the function that
records it, its entitlement, where each setting is stored, and for every step the owner, the permission that gates
it, the existing function that performs it, the evidence it leaves, how it recovers and what it can cost.
`catalog.test.ts` checks the contract against the code: every handler is a real export, every permission is in the
catalog, every highlighted and every simulated step has an owner.

## Dispatch

| | |
| --- | --- |
| Triggers | Visit created or changed (`dispatch.cover`), a cleaner's answer or drop-out (`api.links.*`, `dispatchReplies`), crons `dispatch.sweep` (15 min), `assignments.expireDue` (5 min), `dispatchOps.monitor` (5 min) |
| Settings | `companies.dispatch` (offer window, buffer, look-ahead), `companies.dispatchPolicy`, **new** `companies.coverRule` and `companies.workflows` |
| Handlers | `lib/dispatch/workflow.ts#coverJob` (one level-triggered, idempotent sequence), `offers.ts#placeOffer`, `assignmentState.ts#answerOffer`, `delivery.ts#expireOffer`, `coverage.ts`, `live.ts` (day of service) |
| Authority | 17 actions, `dispatch.*` |
| Records | `jobs`, `assignments`, `coverageRequests`, `actionLinks`, `tasks`, `messages` |
| Delivery | Offer, confirmation, reminder and day-of texts through the messaging outbox; links from `lib/dispatch/links.ts` |
| Stops | Acceptance re-checked; visit cancelled, completed or past; manual assignment; agent paused; company suspended |
| Route | `/app/agents/dispatch/playbook` (sections, now with **Workflows**), `offers-coverage`, `dispatch-board`, `live-jobs` |
| Tests | `dispatch*.test.ts`, `reviewDispatch.test.ts`, **new** `workflowsOakStreet.test.ts`, `workflows.test.ts`, `lib/workflows/*.test.ts` |

| Workflow in the brief | Status | Notes |
| --- | --- | --- |
| Assignment and acceptance | Existing (located) | `coverJob` + `dispatch.request_acceptance` |
| **Callout coverage** | **Existing + New (traced)** | Owner's rule: window, ask limit, exact expiry, owner alert, Care draft. See [03-callout-cover.md](03-callout-cover.md) |
| No response | Existing (traced) | Expiry then the next cleaner; `dispatch.send_replacement_offer` |
| Late check-in | Existing (located) | `dispatchOps.monitor`: text, then a person, then no-show (`dispatch.declare_no_show`, Ask first) |
| Day-of reminders | Existing (located) | `dispatch.send_reminder`, `reminderLeadMinutes` |
| Incomplete checklist | Partial (located) | Checklist and photo counts block submitting; no recovery sequence |
| Missing photo recovery | Partial (located) | Quality's `request_cleaner_evidence`; nothing Dispatch-owned |

**Who owns each callout side effect.** Dispatch owns every offer, expiry and assignment (one `coverJob`, no second
engine). Selestial owns the owner's alert (an event and a member notice). Care owns the customer update, as a task
for a person; nothing reaches the customer on its own. Recruiter owns an urgent hire task. A person owns every
manual fill. Before this rule, Dispatch already covered lost places; the rule changes how, not who.

## Recruiter

| | |
| --- | --- |
| Triggers | Hiring inbox reads (`recruiterInbox.sweep`, 10 min), application forms, crons `recruiter.followUps` (30 min), `recruiter.interviewReminders` (15 min), `applicantBriefs.sweep` (5 min), Gmail push |
| Settings | `companies.recruiter`, hiring needs, forms (`lib/recruiter/settings.ts`, `formDefinition.ts`) |
| Handlers | `lib/recruiter/*` (intake, invitations, interviews, offers, onboarding, act.ts), `recruiterAutomation.ts` |
| Authority | 16 actions, `recruiter.*`; `send_offer` and `advance_candidate` are capped at Ask first |
| Delivery | `lib/recruiter/outbox.ts`, Gmail when connected |
| Route | `/app/agents/recruiter/{playbook,hiring-setup,applicants,interviews,…}` |
| Tests | `recruiter*.test.ts` (14 files) |

| Workflow | Status |
| --- | --- |
| Intake from permitted sources, interview reminders, onboarding | Existing (located) |
| Application link and incomplete-application reminders | Existing, traced; reminder timing **New** as a workflow ([05-application-reminders.md](05-application-reminders.md)) |
| Document extraction for review | Existing (located): `applicantBriefs`, `documentReading.ts` |
| Human-reviewed offer | Existing (located): capped at Ask first |
| Interview no-show recovery | Partial (located): no-show is recorded in `interviews.ts`; no recovery sequence found |
| Stop nudges when a form completes | Existing, traced: the sweep skips a submitted application and `outbox.ts#sendProblem` refuses a queued reminder at claim time (`workflowsApplicationReminders.test.ts`) |

## Sales

| | |
| --- | --- |
| Triggers | Inquiries (`salesInbound`, `salesIntake`), quotes and bookings, crons `pipeline.sweep` (30 min), `salesAgent.sweep` (5 min), `bookings.sweep` (10 min), `proposals.sweep` (1 h) |
| Settings | `companies.sales` (`lib/sales/settings.ts`), follow-up waits (`salesInquiries.playbook`) |
| Handlers | `lib/sales/actions.ts`, `agentFollowUps.ts` (`planFollowUp`, `stopFollowUps`), `agentBooking.ts`, `agentQuotes.ts` |
| Authority | 10 actions, `sales.*`; out-of-band discounts capped at Ask first |
| Route | `/app/agents/sales/{playbook,follow-ups,quotes-proposals,…}` |
| Tests | `sales*.test.ts`, `reviewSalesCare.test.ts` |

| Workflow | Status |
| --- | --- |
| New inquiry, missing details, booking confirmation | Existing (located) |
| Quote follow-up | Existing, traced; timing by kind of work **New** as a workflow ([04-quote-follow-up.md](04-quote-follow-up.md)) |
| Stop follow-ups on reply or booking | Existing, traced: a reply stops the pending reminder (`workflowsQuoteFollowUp.test.ts`) |
| Commercial proposal follow-up | Partial (located): proposal expiry sweep |
| Deposit request | Partial (located): deposit settings and words |
| Missed inquiry recovery, abandoned booking, welcome, recurring invitation | Not traced |

## Customer Care

| | |
| --- | --- |
| Triggers | Customer replies (`retentionInbox.sweep`, 10 min), `clientCareWork.sweep` (5 min), handoffs from Dispatch and Quality |
| Handlers | `lib/clientCare/*` (intake, requests, steps, outbox, approvals) |
| Authority | 15 actions, `customer-care.*`; verified answers and acknowledgments start on Act (Owner's decision, 25 Nov 2026) |
| Route | `/app/agents/customer-care/{care-setup,requests,follow-ups}` (Setup, not Playbook) |
| Tests | `clientCare.test.ts`, `careScreens.test.ts`, `careListTool.test.ts` |

Client reply, reschedule, complaint acknowledgment: Existing (located). Service recovery and refund review sit with
Retention's `remedy_within_limit` and `refund_above_limit`: Partial. Care's draft for the callout: **New (traced)**,
as a task for review.

| Workflow in the brief | Status | Notes |
| --- | --- | --- |
| **Complaint handling** | **Existing + New (traced)** | The Owner's update schedule and serious-concern check, pinned per request, on the canvas in Care Setup. See [12-complaint-handling.md](12-complaint-handling.md) |

## Quality

Triggers: completed visits, `qualityWork.sweep` (10 min), `qualityComms.sweep` (10 min). Handlers: `lib/quality/*`
(review, evidence, cases, corrections). Authority: 9 actions. Route: `/app/agents/quality/{playbook,standards,…}`.
Tests: `qualityAgent.test.ts`, `qualityScreens.test.ts`, review suites. Review every visit, verify checklist and
photos, request evidence, open a case, coordinate and verify a correction: Existing (located).

## Retention

Triggers: `retentionWork.sweep` (10 min), signals and cases, `cancellation.sweep` (1 h). Handlers:
`lib/retention/*` (cases, continuity, recovery, planChanges). Authority: 12 actions. Route:
`/app/agents/retention/{playbook,…}`. Recurring invitation, renewal (`continuity.ts`), cancellation recovery,
approved win-back: Existing (located). Holding an offer while a concern is open: **Done (traced)** across Retention
and Care, at preparing, submitting and sending (`openConcernsFor`; [09](09-cross-agent.md)). Inactive check-in and declining frequency: Not located.

| Workflow in the brief | Status | Notes |
| --- | --- | --- |
| **Return offers (win-back)** | **Existing + New (traced)** | Retention prepares each offer daily under the Owner's rule; every offer and the one follow-up wait for approval; pinned per case, on the canvas in Retention's Playbook. See [13-return-offers.md](13-return-offers.md) |

## Marketing

Triggers: setup, research, `marketingReviews.readSweep` (6 h). Handlers: `lib/marketing/*`. Authority: 7 actions.
Campaign, content plan and performance review drafts: Existing (located). Ad launch stays manual by design:
`lib/marketing/launch.ts` builds a package a person sets up; Selestial never touches an ad account.

## Prospector

Built and tested but not released (`RELEASED` in `lib/billing/catalog.ts`, Owner's decision of 7 Dec 2026). Triggers:
`prospectorWork.sweep`, `prospectorSend.tick` (5 min), `prospectorInbox.sweep`. Authority: 7 actions. Route:
`/app/agents/prospector/strategy` (Strategy, not Playbook). Any Prospector workflow is **Blocked** on release.

## Before a new trigger is added

1. Name the agent whose domain function performs the effect; a workflow never sends, assigns or charges itself.
2. Find the existing scheduler or event that already reaches the record; reuse it.
3. List what else can act on the same record (old reminders, other agents, people) and how the new path yields.
4. Add the workflow to `catalog.ts` and let `catalog.test.ts` check it.
