# Configuring Selestial from chat: shared actions

Owners describe an outcome; Selestial reads what is already set up, prepares real changes, shows them for review,
carries out what was approved and checks the result. The journey is **Request → Inspect → Prepare → Review →
Approve → Execute → Verify**, and it ends in real records, never in instructions or a link to a settings page.

This page is the Phase 1 audit and design, and records what each later phase delivered.

## 1. Audit (main at 7d9bb1ee, verified again on this branch)

Every finding of the earlier audit holds:

| Claim | Verified in |
| --- | --- |
| Recruiter setup tools work in Company Chat, publishing with exact-preview approval | `convex/lib/chat/recruiterSetupTools.ts` |
| Setup controls and Chat share business functions | `convex/lib/recruiter/setupWork.ts`, `convex/recruiterSetup.ts` |
| Services: drafts and review submission in Chat; publishing only in the workspace (before Phase 4) | `convex/lib/chat/serviceTools.ts` (`submit_service_for_review`), `convex/services.ts` (`publish`, owner) |
| Booking forms: create and edit in Chat; `publish_booking_experience` was `unavailable` (before Phase 4) | `convex/lib/chat/bookingTools.ts` |
| Agreements: drafting, revisions, approval, signature requests | `convex/lib/chat/agreementTools.ts` |
| Approvals bind to the preview | `convex/lib/chat/steps.ts` (`decideStep` re-runs the preview, compares `bindsTo`) |
| Delegation opens a separate agent conversation | `convex/lib/chat/agentTeamTools.ts` (`hand_to_agent`) |
| Agents have their own, narrower registry | `convex/agents/runtime/registry.ts` |
| The gate governs every runtime call | `convex/agents/runtime/gate.ts` |
| Background drafts with dependencies, retries and owner-edit protection | `convex/configure.ts` |
| Structured cross-agent contracts | `convex/intelligence/handoffs.ts` |

Found in addition:

- **Agent runs carried no person.** A message in Recruiter's chat became a run with no record of who asked, so the
  runtime could not safely run setup functions that need the Owner's authority. Fixed in Phase 2
  (`agentRuns.requestedBy`).
- **`set_role_paused` skipped the plan check** that every other setup tool made. Fixed.
- Recruiter's runtime tools were all applicant work (read, score, send). None could prepare its own setup.

## 2. Coverage matrix

UI = the workspace's own controls. Company Chat = Selestial AI (including the setup chat beside the Recruiter
workspace). Agent chat = a person talking to one agent on the runtime. Background = an agent working on its own, or
`configure.ts`.

Legend: ✅ available · 🟡 partial · ⛔ manual-only (says "do it in the workspace") · — not offered · 🆕 added on this branch

| Domain | Operation | UI | Company Chat | Agent chat | Background |
| --- | --- | --- | --- | --- | --- |
| Recruiter | Read setup state | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Save role draft | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Set pay | ✅ Owner | — (by design) | — (by design) | — |
| Recruiter | Edit application draft | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Message wording | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Reminder timing | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Preview messages | ✅ | ✅ | 🆕 ✅ | — |
| Recruiter | Publish application | ✅ Owner | ✅ approval | 🆕 ✅ Owner approval | — (refused: no person) |
| Recruiter | Change open role | ✅ Owner | ✅ approval | 🆕 ✅ Owner approval | — |
| Recruiter | Pause / resume role | ✅ | ✅ | — | — |
| Recruiter | Undo a role change | ✅ | — | — | — |
| Recruiter | Workforce onboarding configuration | ✅ | 🟡 (`prepare_onboarding_reminders`) | — | — |
| Services | Create / edit draft | ✅ | ✅ | — | ✅ `configure.ts` |
| Services | Submit for review | ✅ | ✅ approval | — | — |
| Services | Publish a draft | ✅ Owner | 🆕 ✅ Owner approval (`publish_service`) | — (by design) | — |
| Services | Approve a submitted change | ✅ Owner | 🆕 ✅ Owner approval (`approve_service_change`) | — (by design) | — |
| Booking | Create / edit form | ✅ | ✅ | — | ✅ `configure.ts` |
| Booking | Publish checklist / preview | ✅ | 🟡 (readiness words) | — | — |
| Booking | Publish | ✅ Owner | 🆕 ✅ Owner approval (`publish_booking_experience`) | — (by design) | — |
| Agreements | Draft, answer, revise | ✅ | ✅ | — | ✅ `configure.ts` |
| Agreements | Approve terms | ✅ | ✅ approval | — | — |
| Agreements | Send for signature | ✅ | ✅ approval | — | — |
| Communications | Quiet hours, weekly limits, sender name | ✅ Owner | 🆕 ✅ Owner approval (`set_messaging_rules`) | — (by design) | — |
| Communications | Business email team names and signature | ✅ Owner | 🆕 ✅ Owner approval (`set_email_names_and_signature`) | — (by design) | — |
| Communications | Texting number, from address, reply routing, senders, sending limit | ✅ | — (by design: registration, verification, staff ceiling) | — | — |
| Communications | Recruiter message wording and timing | ✅ | ✅ | ✅ | — |
| Communications | Client Care tone and signature (Care Playbook) | ✅ Owner | — (not yet) | — | — |
| Dispatch | Offer window, travel buffer, look-ahead, backup offers, reminders, check-in escalation, photos | ✅ Owner | 🆕 ✅ Owner approval (`set_dispatch_rules`) | — (by design) | — |
| Dispatch | Crew pay rules | ✅ Owner | — (by design: pay is never set from chat) | — | — |
| Knowledge | Propose company knowledge | ✅ | ✅ draft | — | — |
| Knowledge | Approve a waiting version | ✅ Owner / Manager | 🆕 ✅ approval of the exact words (`approve_company_knowledge`) | — | — |
| Quality | Job standards | ✅ | — | — | ✅ `configure.ts` |
| Workflows | Read a workflow, or which workflows can message whom | ✅ | 🆕 ✅ (`read_workflow`) | 🆕 ✅ Dispatch, Sales, Recruiter | — |
| Workflows | Edit a workflow's draft and run its Test run | ✅ Manager | 🆕 ✅ scoped edit on the read draft version (`draft_callout_cover`, `draft_quote_follow_up`, `draft_application_reminders`) | 🆕 ✅ the workflow's own agent, gated by its configure permission | — |
| Workflows | Publish a draft | ✅ Owner, after a passing Test run of exactly that draft | 🆕 ✅ Owner approval of the exact preview (`publish_*`) | 🆕 ✅ the workflow's own agent, Owner approval | — |
| Workflows | Pause, resume, delete | ✅ Pause: Manager; resume and delete: Owner | 🆕 ✅ approval of the exact preview (`pause_*`, `resume_*`, `delete_*`) | 🆕 ✅ the workflow's own agent | — |
| Workflows | Why Sales did or didn't follow up | ✅ (the record) | 🆕 ✅ (`explain_sales_follow_up`) | 🆕 ✅ Sales | — |

Who may do what in Recruiter setup, the same in the controls, Company Chat and Recruiter chat (decision 2, below):

| | Owner | Manager (Recruiting access) | Office |
| --- | --- | --- | --- |
| Read setup, preview messages | ✅ | ✅ | — |
| Role draft, application draft, invitation wording | ✅ | ✅ | — |
| Undo a draft role change | ✅ | ✅ | — |
| Reminder and interview wording, reminder timing (live at once) | ✅ | — | — |
| Pay | ✅ | — | — |
| Publish, change an open role, pause or resume | ✅ | — | — |

## 3. The shared action contract

`convex/lib/actions/contract.ts`. One action is one named business operation. It declares:

| Field | Meaning |
| --- | --- |
| `id`, `domain`, `tool` | Stable id, owning domain, and the one tool name both chats show |
| `input` | One `Field`: the JSON Schema a model sees and the check every input passes |
| `minimumRole`, `entitlement`, `area` | Role, plan (via `agentVerdict`) and access area |
| `agents`, `companyChat` | Which agents' chats offer it; whether Company Chat does |
| `connections` | Integrations it needs (setup needs none: Gmail and texting are optional) |
| `risk` | `read`, `draft`, `live` (sends and money stay with their agents' own tools) |
| `approval` | `none` or `exact_preview`; `live` must be `exact_preview` (enforced by `defineAction`) |
| `catalogAction` | The permission-catalog action whose level the runtime gate reads; required for every change |
| `revision` | The current revision of what it changes |
| `preview` | Summary, lines, **effects** (becomes public, sends messages, spends money, affects, irreversible) and `bindsTo` |
| `execute`, `verify` | The change, then a read-back of what was saved |
| `idempotency`, `reversal` | How a repeat is recognized; what undoing means |

`authorize()` runs at every execution, including after an approval: the member belongs to the company and is active,
a background origin (an agent working on its own) may only read and prepare drafts a Manager could (the Owner's
direction of December 10, 2026: `prepare_draft` in `agents/tools/workspace.ts`), the agent is one the action names,
the role, the access area and the plan all allow it.

What the contract never allows: a generic database write, calling an internal function by name, or browser automation.

### Adapters

- **Controls**: `convex/recruiterSetup.ts` keeps calling `setupWork.ts` directly (the same functions the actions wrap).
- **Company Chat**: `convex/lib/actions/chatAdapter.ts` turns an action into a chat tool. Step cards, idempotency and
  exact-preview approval stay in `lib/chat/steps.ts`.
- **Agent chat**: `convex/agents/tools/configuration.ts` turns an action into a runtime tool for the agents it names.
  Changes are `internal_write` **with a catalog action**, so the gate's levels apply. `live` actions are always held
  for the Owner's approval (`review.propose`, `ownerOnly`), whatever the level.

### Identity

- `agentRuns.requestedBy` records the person whose message (or whose task, handed over by Selestial AI) a run works on.
- The runtime adapter acts as that person, re-reading their role and access at each call. For an approved step it
  acts as the approver (`ToolCtx.approvedBy`, set in `agents/runtime/approvals.ts`).
- A run with no `requestedBy` (an event, a schedule) acts for nobody: every change is refused there.
- `recruiterSetupChanges` records `via: "agent"` and `agentRunId`; `actor` is still the person.

### Freshness

- Company Chat: the revision on screen when the message was sent (`staleChat`), or an explicit `revision`.
- Agent chat: `revision` is required for every change and comes from `recruiter_setup_state` (or the previous change's
  result). An approval is carried out only while the revision is unchanged. A run's own earlier change never makes it
  stale.

### New catalog actions

| Action | Standard | Ceiling | Why |
| --- | --- | --- | --- |
| `recruiter.prepare_setup` | Act | Act | Drafts only, only on a person's request, only what that person may do. The Owner can set Ask first or Off. |
| `recruiter.publish_application` | Ask first | Ask first | Makes the role public. Always the Owner's exact-preview approval. |

### Billing

Reading and deterministic setup changes are not separately charged. A Recruiter-chat message is one Recruiter agent
run. When that run finishes and every tool it used was a setup action (its own memory aside), and a person asked for
it, it is paid from the free initial Recruiter setup instead of credits (decision 1): the credit hold is released, the
`aiExecutions` row is marked `allowance: "recruiter_setup"` with what it would have cost, and one of the same 40 answers
is used. It is one allowance shared with the setup conversation, not a second one. A run that also did applicant work,
or that an agent started on its own, is charged as usual, and so is every run once the 40 are used.
(`agents/tools/configuration.ts` `isSetupRun`, `lib/billing/executions.ts` `payWithSetupAllowance`.)

## 4. Phases

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Coverage audit and shared-action design | Done (this page) |
| 2 | Recruiter configuration through both Company Chat and Recruiter chat | Done: actions, both adapters, identity, catalog, tests |
| 3 | Durable configuration plans, selected-step approval, visual execution workspace | Done: plans, executor, both chats, plan panel, tests |
| 4 | Services and Booking through publishing in Chat | Done: shared publish actions, Company Chat, plans, tests |
| 5 | Communications, Dispatch, Knowledge; recovery and production readiness | Done: four live actions, activity trail, pause switch, rate limit, idle expiry, tests |

### Phase 3: configuration plans

A plan is one reviewable package of shared actions, prepared in Company Chat or in an agent's chat with
`prepare_configuration_plan` (`lib/plans/tool.ts`; Company Chat `lib/chat/planTools.ts`, agent chat
`agents/tools/configuration.ts` `runtimePlanTool`). Each step names one action and gives that action's own input, so
the model sees the same schema and the same checks apply. Records: `configurationPlans` and `configurationPlanSteps`
(`lib/plans/schema.ts`); rules: `lib/plans/engine.ts`; the panel's API and the executor: `convex/configurationPlans.ts`.

**Preparing** changes nothing outside the plan. Every step is checked as it will be when it runs (the action exists
in the registry and is not a read; this person, this company, this agent's lane, area and plan; valid input), except
that a Manager may put a step in the plan that only the Owner can approve. Each step gets a preview read from the
records now: before → after for drafts (each action's `describe`), the exact preview for a live step with nothing
before it, and for a live step that depends on earlier steps (publishing after the drafts) a note that its exact
preview is shown once they are done. Each domain's revision is recorded. Open decisions are questions with 2–5
choices; a plan with an open question is *Needs information* and can't be approved. Asking again with the planId
makes a new version: steps not done are replaced, approvals are cleared, done steps stay.

States: Preparing, Needs information, Ready for review, Approved, Running, Paused, Partially completed, Completed,
Blocked, Failed, Canceled. Step states: proposed, approved, running, done, blocked, failed, canceled, skipped.

**Approval** (`configurationPlans.approve`, only from the panel, by a signed-in member; Selestial Support can't)
names the plan version and the selected step keys. It is refused if the version moved, a question is open, a step's
dependency is neither selected nor done ("Select it too"), the approver may not do a selected step themselves (role,
area, plan, lane), a domain's revision changed since preparing, or an exact preview changed. Stored: who, their role,
when, the version, the steps, and a binding hash of the version with each step's action, input hash and preview
binding. A model saying a person approved is never an approval.

**Carrying out**: an internal action claims one approved step at a time (a lease), then applies it in its own
mutation. Applying reads the approver again with their current role and authorizes again; for a plan from an agent's
chat it checks the agent isn't paused and the Owner hasn't switched the action off; it checks the domain's revision
is still the plan's (each of the plan's own steps moves it forward, so anyone else's change in between blocks the
rest); it recomputes an exact preview and compares its binding; then it executes and verifies against what was
saved. Anything short of that throws, so the step's writes roll back with it, and the reason is recorded separately:
a refusal blocks the step, a failed verification fails it, an unexpected error is retried with backoff up to 3 times
and then fails. A done step is never claimed again. Steps depending on one that didn't finish are blocked with that
reason. When nothing approved is left, a live step whose dependencies are now done gets its exact preview and the
plan returns to *Ready for review* as a new version, so publishing is always approved from its exact preview. A cron
(every 2 minutes) puts a lapsed step back and restarts a plan whose executor stopped answering.

**Pause** stops between steps (a claimed step sees it and is put back). **Cancel** cancels everything not done and
lists what was done and stays in effect, each with how to undo it. Changes recorded in the Recruiter setup log carry
`via: "plan"` and the planId; the actor is the approver.

**Billing**: carrying out steps uses no AI credits (saved settings); preparing the plan was the chat's answer. In
Recruiter's chat, a run that only prepared setup (including a plan) still counts against the free 40 setup answers.

**The panel** (`src/components/app/plans/plan-workspace.tsx`) opens beside the conversation on a wide screen (the
same column as a draft) and as a full-screen sheet on a phone; in Recruiter's chat it opens as a sheet from the plan
card. It shows each step's change, what it affects, whether it becomes public, sends messages or spends money, who
approves it, what it needs first, and once running, each step's real state, verified result and link. Actions:
Review changes (the card), Approve selected, Edit (sends what to change to the chat), Pause, Resume, Cancel plan.
Decision chips send the person's answer as their next message.

**Hiring agreement**: `draft_hiring_agreement` (`lib/actions/agreements.ts`) starts the agreement a new hire signs as
a draft in Agreements with the existing `createAgreement`. Contractor and employee documents are the Owner's to draft;
pay, classification and legal terms are never filled in; nothing is sent for signature. Recruiter's chat offers it
as a tool; in Company Chat, `start_agreement` stays the standalone tool and this action is used inside plans.

### Phase 4: Services and Booking Forms through publishing

Three live actions and one read, in `lib/actions/services.ts`, each calling the function the workspace's own Review &
publish calls, so every check it makes still applies:

| Action (tool) | Who | Calls | Preview shows | Refuses |
| --- | --- | --- | --- | --- |
| `publish_service` | Owner | `services.ts` `publishServiceDraft` (submit → approve for the exact hash → publish or schedule, one transaction) | what changes, prices before → after, the live version it replaces, the effect on quotes, booked visits, proposals, recurring customers, property prices, booking forms, agreements; the reason; whether customers should be told or agreements reviewed | no draft, illustrative template amounts or another blocker, same as live, no reason, archived |
| `approve_service_change` | Owner | `services.ts` `approveServiceChange` (publish: true) | the submitted change's reason, changes, prices, impact and concerns | not in review, the live version or the draft moved since it was submitted |
| `list_service_changes` | Owner, Manager | read | open changes and their ids | — |
| `publish_booking_experience` | Owner | `bookingExperiences.ts` `publishDefinition` | the public address, services offered (prices from Services), instant or request, payment and agreement from the booking rules, the version it replaces, checklist warnings | anything the publish checklist blocks, already live as drafted, archived |

- Nothing is published until the Owner presses Approve on the exact preview; the preview is computed again at that
  moment and the approval applies only while its binding (service, draft revision, live and latest versions, reason
  and notice flags; for a form its draft revision, live version, status and address) is unchanged. An edit made after
  the preview expires it.
- No agent is offered these (`agents: []`, checked by a test). They need a full plan, like the workspace, so on the
  Recruiter-only plan they are refused, and Recruiter's hiring setup conversation keeps its plans to Recruiter's setup.
- Managers keep drafting and submitting (`submit_service_for_review`); the Owner approves the exact submitted change.
- In a plan, each service and each form has its own revision (`scope`), so a plan can publish a service and then the
  booking form that offers it: the form's step names the service step in `dependsOn`, waits, and gets its exact
  preview, for its own approval, once the service is live.
- Publishing is recorded in the service's history as approved in chat (`service.approved` with `inChat`), with the
  approving Owner as the actor; rollback is unchanged (Services › history; Booking Forms › versions).
- No AI credits: publishing is deterministic code.

### Phase 5: Communications, Dispatch, Knowledge, and running it in production

Live actions in `lib/actions/operations.ts`, offered in Company Chat (`lib/chat/operationsTools.ts`) and in plans, to no
agent. Each changes something people feel at once, so each shows the exact before → after and changes nothing until it
is approved; each calls the function the workspace's own screen calls:

| Action (tool) | Who | Calls | Refuses |
| --- | --- | --- | --- |
| `set_messaging_rules` | Owner | the compliance profile helpers `compliance.updateMessaging` uses | a bad time or limit (the same words), nothing changing |
| `set_email_names_and_signature` | Owner | `managedEmail.ts` `emailIdentityPatch`, shared with `managedEmail.update` | email not on, HTML, a name that says Selestial or is an address, nothing changing |
| `set_dispatch_rules` | Owner, full plan | `dispatchOps.ts` `saveDispatchRules`, shared with `dispatchOps.setRules` (history kept) | out of range, escalation out of order, nothing changing |
| `approve_company_knowledge` | Owner or Manager; Owner-only entries the Owner | `lib/knowledge/store.ts` `approveVersion` | [FILL IN], empty, already decided, archived, a reader who may not approve |
| `list_knowledge_reviews` | Owner, Manager | read | — |

Left out on purpose: the texting number and from address (a change resets carrier registration), reply routing and
custom senders (verified domains), the daily sending limit (a staff ceiling), and crew pay (never from chat). The
Client Care Playbook (tone, signature, notice) is the next candidate.

**Running plans in production** (`lib/plans/engine.ts`, `convex/configurationPlans.ts`):

- **Activity trail.** Every plan writes to Settings › Activity: prepared, revised, approved (how many steps), each step
  carried out (as the person who approved it), a step stopped and why, finished, paused, resumed, canceled, closed.
  Words in `lib/eventWords.ts`, titles in `src/lib/app/activity.ts`.
- **Pause switch.** `SELESTIAL_CHAT_CONFIGURATION=paused` on the deployment stops every change from Company Chat, agent
  chat and plans (reads still answer; the workspace's own screens are unaffected). Approved plan steps wait, with a note
  on the plan, and carry on by themselves once it is lifted (the 2-minute sweep).
- **Rate limit.** One person prepares or revises at most 30 plans an hour.
- **Idle plans close.** A plan waiting 14 days for an answer or a review is canceled by the sweep, with what it already
  did listed; an old card can no longer change setup.
- **Recovery, as before:** leases, the stalled-plan sweep, bounded retries with backoff, all-or-nothing steps, never twice.

## 5. Product decisions

Decided by the Owner on December 10, 2026:

1. **Free setup allowance in Recruiter chat: keep the free 40.** Setup done in Recruiter's own chat draws on the same
   40 free setup answers as the setup conversation. Done (see Billing).
2. **Managers can draft.** Owners and Managers with Recruiting access prepare the role, the application and the
   invitation wording, in every channel. Reminder and interview wording and reminder timing take effect for
   applicants as soon as they are saved, so they stay the Owner's, with pay, publishing, changing an open role and
   pausing. Done.
3. **Publishing services from Chat: left to judgment.** The decision for Phase 4:
   - The Owner's approval of the exact preview in Chat *is* the publish decision. The Owner is not sent to Services ›
     Changes to approve the same unchanged effect again.
   - Underneath, the change still goes through the same versioning: a reviewed version is created and published with
     the existing functions, so history, rollback and the Changes page stay true.
   - A Manager's chat request submits the change for review as today; the Owner can then approve and publish that
     exact submitted version from Chat or from the workspace.
   - The preview states the effect on future bookings, and lists separately whether customers must be told and
     whether agreements need review. Visits already booked and signed agreements keep their prices; nothing changes
     them unless a later, separate, supported action does.
   - Only the Owner publishes, as in the workspace. Template amounts still need the Owner's confirmation first.

## 6. Tests

`convex/agents/configuration.test.ts`:

- the same action names are offered in Company Chat and Recruiter's chat, and to no other agent;
- a Manager drafts from Recruiter chat and from the controls, but timing, live wording, an open role, pay and
  publishing are refused; an office member changes nothing;
- setup work in Recruiter's chat is paid from the free setup answers, other runs are charged, and setup runs are
  charged once the 40 are used;
- Recruiter chat prepares the same role draft the workspace shows, recorded as the person who asked;
- the same validation as the controls (an ID question is refused with the same words);
- an edit made after the agent read the setup is never overwritten; a change without a revision is refused;
- a background run and another company's member are refused;
- publishing waits for the Owner's approval of the exact preview, then verifies the role is open and the version live;
- an approval is not carried out after the setup changed or the plan stopped including Recruiter;
- `authorize` refuses another agent's lane, background origins, a lower role and a missing plan.

`convex/configurationPlans.test.ts`:

- the first acceptance request becomes one plan (role, application, invitation, agreement, publish); preparing
  changes nothing; approving the drafts carries them out, verified, recorded as the approver; publishing then shows
  its exact preview as a new version, an approval of the old version is refused, and approving it opens the role;
  nothing is sent to anyone;
- a plan with an open decision can't be approved;
- a dependency must be selected too; a manual edit after preparing refuses approval;
- a change made while the plan runs blocks the rest, rolled back, and a finished step is never run again;
- an error is retried 3 times, then the step fails with nothing applied, and can be approved again;
- cancel stops pending steps and lists what stays in effect; pause puts a claimed step back and resume finishes;
- a plan whose executor stopped is picked up by the sweep and its step runs once;
- the approver's role is read again when each step runs; a Manager can't approve the Owner's step;
- Recruiter's own chat prepares the same plan as the person who asked; pausing the agent stops its plan.

`src/components/app/plans/plan-workspace.test.tsx`: the panel shows before → after, effects, the Owner's steps without
a checkbox, publishing waiting for its exact preview, real progress and verified results, and decision chips.

`convex/publishingChat.test.ts`:

- a service is published only after the Owner approves the exact preview, and is live, verified, recorded as in chat;
- an edit after the preview expires the approval; illustrative amounts and a draft the same as live are refused;
- a Manager submits and the Owner approves that exact change from chat; Managers are not offered publishing or
  approving and are refused if they call it;
- the Recruiter-only plan is refused, and the hiring setup conversation can't plan a publish;
- a booking form the checklist blocks is refused; a ready one shows its public address and is published on approval;
- a plan publishes a service, then shows the booking form's exact preview and publishes it on its own approval;
- a draft edited after the plan's approval blocks the step and publishes nothing.

`convex/operationsChat.test.ts`:

- messaging rules change only from the Owner's approved before → after; bad times and no-op requests are refused;
- Dispatch's rules: escalation order enforced, exact before → after, history and events kept, crew pay not offered,
  Managers refused;
- email names and signature: refused while email is off and for HTML, saved on approval;
- knowledge: templates with [FILL IN] refused, office members not offered approval, a Manager approves the exact words;
- a plan leaves a readable activity trail, recorded as the approver;
- the pause switch refuses changes, holds an approved plan step, and the plan finishes once it is lifted;
- a plan nobody decided on closes after 14 days and can't be approved after.

Existing suites for the setup workspace, Company Chat, agent chat, the runtime, the catalog and controls pass (two
assertions that Chat never publishes were updated to the new rule: publishing needs the Owner's approved preview).
