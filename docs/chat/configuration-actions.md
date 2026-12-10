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
| Services: drafts and review submission in Chat; publishing only in the workspace | `convex/lib/chat/serviceTools.ts` (`submit_service_for_review`), `convex/services.ts` (`publish`, owner) |
| Booking forms: create and edit in Chat; `publish_booking_experience` is `unavailable` | `convex/lib/chat/bookingTools.ts` |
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
| Services | Publish | ✅ Owner | ⛔ | — | — |
| Booking | Create / edit form | ✅ | ✅ | — | ✅ `configure.ts` |
| Booking | Publish checklist / preview | ✅ | 🟡 (readiness words) | — | — |
| Booking | Publish | ✅ Owner | ⛔ `unavailable` | — | — |
| Agreements | Draft, answer, revise | ✅ | ✅ | — | ✅ `configure.ts` |
| Agreements | Approve terms | ✅ | ✅ approval | — | — |
| Agreements | Send for signature | ✅ | ✅ approval | — | — |
| Communications | Branding, signatures, templates, schedules | ✅ | 🟡 (Recruiter wording only) | — | — |
| Dispatch | Assignment, reminder, escalation settings | ✅ | — | — | — |
| Knowledge | Propose company knowledge | ✅ | ✅ draft | — | — |
| Quality | Job standards | ✅ | — | — | ✅ `configure.ts` |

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
background origins may not change anything, the agent is one the action names, the role, the access area and the
plan all allow it.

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
| 3 | Durable configuration plans, selected-step approval, visual execution workspace | Not started |
| 4 | Services and Booking through publishing in Chat | Not started |
| 5 | Communications, Dispatch, Knowledge; recovery and production readiness | Not started |

### Phase 3 design notes (for the next step)

- Reuse before adding: a plan is a new `configurationPlans` table (company, member, conversation, goal, version,
  state) with `configurationPlanSteps` (action id, frozen input, revision seen, preview with effects, depends-on,
  responsible agent, state, idempotency key `plan:<planId>:<stepKey>`, result link, verification).
- Approval binds to `{ planVersion, steps: [{ actionId, inputHash, revision }] }`; the approver must pass `authorize`
  for every selected step. Executing re-runs `authorize`, `preview` and the revision check per step.
- Execution is a scheduled mutation per step (a lease on the plan, bounded retries), so completed steps are never
  re-run and partial completion is recorded step by step. Setup actions are internal and transactional per step.
- The execution workspace reads only these rows: no simulated progress.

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

Existing suites for the setup workspace, Company Chat, agent chat, the runtime, the catalog and controls pass unchanged.
