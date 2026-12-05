# UX simplification: plan, checklist and progress

Started December 5, 2026 on `claude/selestial-ux-simplification-qalzz7`, from `main` at `55f42e2`.
This file is the resume point. Update the progress log at the end of every working session.

## What the audit found (December 5, 2026, against the code, not earlier notes)

Already close to the target. Keep these and reuse them; don't rebuild them:

| Area | Already there |
|---|---|
| Chat | Page-aware context (`useOfferChatContext`, `useDescribeChatPage`), private conversations, artifact drafts with versions, compare, optimistic concurrency (`baseVersion`), approval binding, honest run states, retry without duplicates (`clientKey`, receipts). |
| Services | Prepared drafts lead the page, "What Selestial used", Selestial's draft edits with safe undo, Review & publish, versions. |
| Recruiter | Guided setup with live role, application, message and controls previews (`recruiter-setup/*`). |
| Booking Forms | Builder with desktop and mobile preview, undo and redo, autosave, versions, publish blockers. |
| Selection system | `SelectionCards`, `SegmentedControl`, `ChoiceChips`, `SwitchRow`, `FieldSource`, `FieldSuggestion`, `Consequence`, `Requirement`, `Disclosure`. |
| Execution | `RunTrace` (Dispatch run steps from records), chat run states, `toolRuns`. |

Where the owner still pays the most effort:

1. **Agent playbooks** (Sales, Dispatch, Retention, Quality) are long numbered forms. Each one mixes daily
   rules, timing numbers, permissions and connection diagnostics on one page, with long helper text.
2. **Dispatch checklists** are edited as typed syntax (`Kitchen: Wipe counters [photo]`).
3. **Sales follow-ups** are typed as hour numbers per reminder, with no view of the sequence or its messages.
4. **Quality standards** show internal ids (`after-photos`), and a service standard doesn't show what it inherits
   from the company default. So the owner can't see what an override replaces, or restore it.
5. **Entry points for agent rules use four names**: Playbook, Care Setup, Hiring setup and Marketing Setup.
6. **Contextual Chat** knows the page but offers the same six general starters everywhere.

## Interaction model

| Layer | Contains | Where |
|---|---|---|
| Daily work | What needs the owner, what agents are doing, what is done, the next action | Agent overviews and work tabs |
| Guided changes | Goal, known context, short questions, editable preview, change review, one primary action | Builders and setup flows |
| Detailed controls | Timing and limits, conditions and exceptions, permissions, overrides, version history, connection diagnostics | `DetailedControls` sections, closed by default, named the same way everywhere |

## Shared components (`src/components/app/guided/`)

| Component | Purpose |
|---|---|
| `Workflow`, `WorkflowStep` | A readable vertical sequence. Each step has a plain name, a summary and a kind (shown as an icon plus words, never color alone). It opens into its own focused controls. A step the code fixes is marked "Set by Selestial", with an explanation and no controls. |
| `ValueSource`, `InheritedValue` | Where a value comes from (company settings, an approved service or standard, a Selestial suggestion, or customized here), with Customize and Restore. |
| `ChangeReview` | What changes, what is affected, who gets messages, cost (unknown stays unknown), and what needs approval. |
| `RunStatus` | Queued, running, waiting, completed, failed or partial, taken from persisted state, with a recovery action slot. |
| `SaveState` | Saved, unsaved, saving, or changed elsewhere. |
| `FocusedQuestion` | One essential question as cards or a segmented control, with an optional "Decide later" and what an unanswered question blocks. |
| `DetailedControls`, `DetailSection` | The secondary layer, with standard section names. |
| `AskAbout`, `startersFor` | Contextual Chat: starter actions for the current page, opened in the existing panel with a prefilled message the owner sends themselves. |

## Implementation checklist

Status: ✅ done and verified · 🟡 done, partly verified · ⬜ not started · ⛔ blocked

### Phase 1: foundations
- ✅ Audit and this plan
- ✅ Shared guided components, with tests
- ✅ Contextual Chat starters (page-aware, prefilled, never sent automatically)

### Phase 2: Services and Recruiter
- ✅ Services: already the reference. A draft workspace with the assistant beside it, a customer preview, Review & publish with a stated reason, scheduled publishing and conflict handling. The only change here is an "Ask Selestial" entry on the Services page.
- 🟡 Recruiter › Playbook (`hiring-setup`): "How hiring works" now leads the page. It's built from the saved automation switches (each message says whether it goes by itself or waits for one click, and "paused" overrides both), and hiring decisions are shown as fixed. Connections and recent inbox reads moved into Detailed controls › Connections (`#diagnostics`). Application rules moved to Detailed controls › Application and messages (`#rules`, which opens from a link). The guided role setup (`recruiter-setup/*`) is unchanged.

### Phase 3: Sales, Internal Booking, Booking Forms, Agreements
- 🟡 Sales › Playbook: the path from inquiry to booking, with real message previews. Follow-up sequences are edited as a timeline of waits and reminders, each with a preview built from the same templates the server sends. There's a change review in which money changes are always named, plus undo and save state.
- ✅ Internal Booking: unchanged. It already makes a draft only on an explicit click (under an idempotency key), resumes started bookings, and opens the one booking workspace.
- ✅ Booking Forms: unchanged (builder, previews, autosave, versions, publish blockers).
- 🟡 Agreements: an "Ask Selestial" entry whose prefilled message says not to send. The drafting flow itself is unchanged.

### Phase 4: Dispatch, Retention, Quality, Care, Marketing
- 🟡 Dispatch › Playbook: two workflows ("Covering a visit", "The day of service"), a checklist editor (areas, tasks, Require photo, paste several, move, change review), and detailed controls. The server refuses a checklist save made from an older version (`expectedVersion`, tested).
- 🟡 Retention › Playbook: workflow, policies, Always a person, detailed controls. The save has a change review, undo and save state.
- 🟡 Quality › Standards: a service standard shows each requirement it inherits from the company default, with Customize, Restore and Waive (with a reason). Raw ids are hidden. Pure functions are tested against the server's own validation (`checkedRequirements`).
- 🟡 Quality › Playbook: workflow, Always a person, Conversations to link kept separate from connection diagnostics ("Where evidence comes from").
- 🟡 Care › Playbook: workflow (how a client request is handled), request types, change policy, how Care sounds. Detailed controls hold response times, escalation contacts, permissions, operating hours (read-only, from company settings) and channels. The save still uses `expectedRevision`.
- 🟡 Marketing › Playbook: "How a campaign gets made", with the manual launch shown as fixed (Selestial never publishes, turns on, changes a budget or spends). Prefilled fields show which record they came from, and "Changed from your records" once edited.

### Phase 5: shared workspaces, navigation, copy
- ✅ Every agent's rules tab is named **Playbook**. Care, Recruiter and Marketing keep their old addresses (`care-setup`, `hiring-setup`, `setup`), so deep links and bookmarks still work. Page titles are "Care Playbook", "Hiring Playbook" and "Marketing Playbook". `navigation.test.ts` asserts that all seven agents' last tab is "Playbook".
- 🟡 "Ask Selestial" on Services, Clients, Cleaners, Schedule, Inbox, Agreements and Integrations, plus page-specific starters in the chat panel's empty state.
- ⬜ Finance and Settings copy pass. Not attempted.

## Rules kept (don't regress)

- No new settings store. Every editor here writes through the existing mutation with `expectedRevision` where one exists.
- No price, pay, guarantee, refund, discount, tax, messaging permission or ad budget is invented or approved by the UI.
- A step that the backend fixes is explained, not offered as an editable control.
- Previews never send anything.
- Server-side permissions, plan gates, consent and audit events are unchanged. Only the screens change.

## Open decisions and blockers

- **Sales follow-up timing.** Each reminder is planned when the previous message is sent (`planFollowUp`), so the
  editor shows each value as a wait after the previous message. The server's validation (`settings.ts` `hours()`)
  also requires each value to be larger than the one before. Under wait-after-previous timing, that rule isn't
  needed: "1 day, then 1 day" would be reasonable. No test pins down what the values mean. The owner should decide
  whether the values are cumulative or relative, and the validation should then match. The editor follows the
  server as it is today.
- **No live app run.** This container has no Convex deployment or Clerk keys (`.env.local` is absent), so no
  journey was clicked through in a running app. The screens were checked as static renders in the vitest suites
  and screenshotted with the app's compiled CSS (desktop and 390 px mobile). Interaction logic is covered by pure
  functions with unit tests and by convex-test for the backend.
- **Not attempted:** Finance and Settings copy pass, Sales daily workspace changes, a dedicated Care/Retention
  daily-work redesign.

## Progress log

(newest last)

- **Dec 5, phase 1.** Guided components, page starters in chat, `AskAbout`. Dispatch Playbook with the checklist
  editor, plus a stale-save guard on the server (`expectedVersion`, tested). Sales Playbook with the follow-up
  timeline and message previews. Commit `b9e44b7`.
- **Dec 5, phase 4.** Quality standards inheritance (override, restore, waive), Quality, Retention and Care
  playbooks reorganized into workflow, everyday sections and detailed controls. `DetailSection` keeps its content
  mounted while closed. Marketing and Hiring Playbooks gained workflows and value sources, and connections were
  separated from setup on the Hiring Playbook. One "Playbook" tab name for every agent. Commit `e41005b`.
- **Dec 5, phase 5–6.** "Ask Selestial" on shared pages. Verification: typecheck clean; full vitest suite 336 files and 3,142 tests passed (25 skipped, as before); eslint on changed files has 0 errors (1 warning that was already there, in compliance.tsx). Static renders of the Care, Quality, Hiring and Marketing Playbooks were screenshotted at 1280 px and 390 px with no horizontal overflow. That led to two fixes: the Tone control stretched on Care, and hints repeated the source chip on Marketing.

