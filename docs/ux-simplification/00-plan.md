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
5. **Entry points for agent rules use four names**: Playbook, Care Playbook, Hiring Playbook and Marketing Playbook.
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
- See the progress log

### Phase 3–5
- See the progress log

## Rules kept (don't regress)

- No new settings store. Every editor here writes through the existing mutation with `expectedRevision` where one exists.
- No price, pay, guarantee, refund, discount, tax, messaging permission or ad budget is invented or approved by the UI.
- A step that the backend fixes is explained, not offered as an editable control.
- Previews never send anything.
- Server-side permissions, plan gates, consent and audit events are unchanged. Only the screens change.

## Progress log

(newest last)
