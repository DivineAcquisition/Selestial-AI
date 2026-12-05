# UX simplification program

Started December 5, 2026 from `main` at `de1f300`, on the branch `claude/ux-simplification`. This file is the
record that lets the work resume in a later session without repeating anything: what the interaction model is,
which shared pieces exist, what each phase has done, what was measured, and what is still open.

The brief: make everyday use much easier without removing capability. The owner should be able to say "Selestial
prepared this using what it knows about my business. I can review it, adjust it, and see what happens next."

## Evidence labels

The same discipline as `docs/platform-review/README.md`.

- **Run here**: executed in this session (pure logic under Node with a small vitest-compatible shim; see
  "Verification").
- **Written, not run**: a vitest or convex-test case in the repository's style that this session could not execute,
  because package installs were blocked (the npm registry was unreachable). Run `npm test` before merging.
- **Inspected**: source traced; behavior not exercised.
- **Not started**: on the checklist, nothing done yet.
- **Needs a decision**: the code is consistent; what it should do is a product choice.

Nothing in this program was checked in a browser, against a real backend, or at mobile sizes in a running app.

## Interaction model

Every screen is organized into three layers.

| Layer | Shows | Built from |
| --- | --- | --- |
| **Daily work** | What needs the owner, what agents are doing, what is done, the next useful action. No setup controls, no long explanations. | Existing overviews and work tabs; `WorkStatus` for persisted work. |
| **Guided changes** | A goal, what is already known, short questions for what is missing, an editable preview, a short review of consequences, then the existing save / approve / publish action. | `WorkflowSequence`, `MessagePreview`, `SourceTag`, `ChangeReview`, `DraftState`. |
| **Detailed controls** | Timing and limits, conditions and exceptions, permissions, per-workflow overrides, history, connection diagnostics. Labeled, on the page, never only through Chat. | `DetailedControls` (a labeled native `<details>`). |

### Shared pieces (`src/components/app/guided`)

| Piece | What it does | Rules it keeps |
| --- | --- | --- |
| `WorkflowSequence` | A prepared workflow read top to bottom. A step with real settings has **Edit**; a step that only shows a message has **Preview**; a step fixed by the implementation shows why, with no control. One step open at a time. | Every editable step maps to a validated backend field. No empty canvas. Icon + words for every step kind. |
| `MessagePreview` | A message exactly as the template writes it, for a sample customer, labeled "not sent". | Previews never send. Real templates, not paraphrases. |
| `SourceTag`, `RestoreShared` | Where a value comes from: company settings, an approved service or agreement, a suggestion, or customized here; and the one way back from an override. | One vocabulary: `Source` in `src/components/ui/selection/assist.tsx`, extended with `company`, `service`, `agreement`, `custom`. `FieldSource` is the same words as a quiet line. |
| `ChangeReview` | What will change, what it affects (including work in progress), who hears about it, a known cost, what still needs approval. | Facts come from the caller. An unknown cost says "Not known", never $0. Adds no approval step. |
| `DraftState` | Saved, not saved, saving, changed elsewhere (stale), or blocked by a problem. | Status in words and an icon, `role="status"`. |
| `WorkStatus` | Queued, running, waiting on information, waiting on approval, completed, failed, partly completed. | Shows only a state read from a record. No simulated progress. |
| `DetailedControls` | The third layer, titled "Detailed controls" (or a more exact title such as "Connections"). | Built on the shared `Disclosure`. |

Pure helpers, testable without a DOM: `src/lib/app/checklist.ts`, `src/lib/app/follow-up.ts`,
`src/lib/app/sales-playbook.ts`; on the server, `templateSources` in `convex/lib/dispatch/templates.ts`.

### Where a value comes from

Shared facts keep one authoritative home; screens link to it rather than copying it. When a workflow overrides a
shared value it is tagged **Customized here** and offers **RestoreShared** with the shared value named. Prices, pay,
guarantees, refunds, discounts, taxes, messaging permission and ad budgets are never invented or approved by a
screen; an unknown cost stays unknown.

### Dependencies

No dependency was added. shadcn/ui AI Elements and React Flow were considered as references only. React Flow (MIT)
is not needed while every workflow Selestial runs is a vertical sequence; revisit it only if a workflow with real
branching is built, and check the licence of any Pro feature before use. AI Elements components are copied source
(MIT) in the shadcn model, so patterns can be borrowed without a package; none were copied, because the existing
Chat thread, composer and artifact workspace already cover them.

## Phases

| Phase | Status |
| --- | --- |
| 1. Audit, interaction architecture, reusable components | **Components built; audit checklist below.** Shared guided pieces exist and are used by the Dispatch and Sales slices. |
| 2. Services and Recruiter as reference implementations | **Not started.** Recruiter's guided setup already follows most of the model (questions as controls, live previews, "Decide later", source chips); its `SourceChip` should move onto `SourceTag`. |
| 3. Sales, Internal Booking, Booking Forms, Agreements | **Sales Playbook done** (below). Internal Booking, Booking Forms and Agreements not started. Booking Forms already has preview, undo/redo, versions and stale handling. |
| 4. Dispatch, Retention, Quality, Care, Marketing | **Dispatch checklists done** (below). The rest not started. |
| 5. Shared workspaces, integrations, Settings, navigation, copy | **Navigation: one name for every agent's rules done** (below). The rest not started. |
| 6. Regression testing, visual verification, final fixes | **Not started.** Needs `npm test`, `npx tsc --noEmit`, `npx eslint`, `npm run build` and a signed-in visual pass at desktop and mobile. |

## Done

### Dispatch: checklists as rooms and tasks (Phase 4)

`src/components/app/screens/dispatch/checklists.tsx`, replacing the textarea editor in the Dispatch Playbook.

- Rooms with task rows and a **Require photo** switch on each task; add, rename, reorder and remove rooms and tasks.
  Nobody types `Kitchen: Wipe counters [photo]` any more.
- Stored checklists load unchanged: a list already grouped by room round-trips exactly; interleaved rooms are grouped
  in first-appearance order; items saved before `requiresPhoto` existed read as "no photo".
- Each list says where it comes from: **From the service's included tasks** (edited in Services) or **Customized in
  Dispatch**, and which one new visits use, decided exactly as `currentTemplate` decides.
- **Customize for Dispatch** starts from the service's tasks; **Use the service's checklist again** restores the
  shared list (it retires the customization, which stays listed and can be used again). A review says what changes,
  that scheduled visits keep their checklist, and that no one is notified.
- `setChecklistTemplate` takes an optional `expectedVersion`; a save from an out-of-date copy, or a "new" checklist
  under a name that already has one, is refused with a recovery message. Older callers are unaffected.
- `checklistTemplates` now also returns `source`, `nameKey`, `serviceRef`, `inUse`, `customizedBy`, `customizes` and
  `customizing`.

### Sales: the Playbook as workflows (Phase 3)

`src/components/app/screens/sales-agent/playbook.tsx`.

- **How Sales works**: three prepared workflows (New inquiry, Quote, Booking), each a vertical sequence. Every reminder
  says how long it waits after the message before it and roughly which day that lands on; **Edit** opens the wait,
  the real message preview, the stop conditions the server enforces, and the permission that governs it.
- The Booking workflow shows its reminders read-only with the missing-details timing, because that is what the server
  uses (finding UX-003).
- **How Sales sounds**: tones described by what they actually change, a live preview from the real template, and the
  signature tagged **From company settings** or **Customized here** with **Use your company name** to restore.
- **Pricing and booking** (discount band, reasons, deposit, agreement, quote validity, review threshold) stays in
  view. **Detailed controls** holds who Sales handles, hold time, notice, terms and hand-over words.
  **Connections** holds readiness and the advertising permission note.
- Before saving: a review of every change in words, how planned reminders are treated, and that saving sends
  nothing. The save still checks the revision; a refused save keeps the owner's edits and says how to recover.

### Navigation: one name for every agent's rules (Phase 5)

Care Setup, Hiring setup and Marketing Setup are now each agent's **Playbook**, like Sales, Retention, Dispatch and
Quality. Tab ids and addresses are unchanged (`care-setup`, `hiring-setup`, `setup`), so deep links, bookmarks and
browser history keep working. In-app references now read "Care's Playbook", "Recruiter's Playbook" and "Marketing's
Playbook" (about 40 files, including server messages, tutorials and three tests). `docs/foundation/01-navigation.md` updated.
Older docs still use the old names historically.

## Findings

| ID | Where | Problem | Status |
| --- | --- | --- | --- |
| UX-001 | Dispatch checklist editor | The old parser split a line at the first ": ", so a task such as "Note: ring the bell" was saved as a task "ring the bell" in a room called "Note". | **Fixed** by removing the syntax; `src/lib/app/checklist.test.ts` (run here). |
| UX-002 | `dispatchOps.setChecklistTemplate` | No stale check: two managers editing the same checklist silently replaced each other's version. | **Fixed** with `expectedVersion`; `convex/dispatchCore.test.ts` (written, not run). |
| UX-003 | Sales Playbook, "A booking step" sequence | `followUp.bookingHours` was editable but no code reads it: `sequenceHours` uses it only for the `agreement` and `deposit` purposes, which nothing plans. Booking-detail reminders are planned as `missing_info` (`convex/lib/sales/agent.ts`) and use the missing-details timing. | **Control removed; stored value kept.** **Needs a decision**: give booking reminders their own timing (plan them under `agreement`/`deposit`, with matching stop conditions) or drop the field. |
| UX-004 | Sales Playbook timing | "Reminder 2 after 120 hours" read as 120 hours from the start; the server waits 120 hours after reminder 1 (~day 7, not day 5). | **Fixed** in copy; `src/lib/app/follow-up.test.ts` (run here). |
| UX-005 | Sales Playbook editor | The editor was keyed by revision, so any save elsewhere (or approving a proposed answer) remounted it and silently discarded the owner's unsaved edits. | **Fixed**: edits are kept, a banner explains, and loading the latest is an explicit choice. Inspected only. |
| UX-006 | Service checklists vs Dispatch checklists | A list saved by name in Dispatch and a published service's own list compete by "saved last", with no indication of which new visits use. | **Fixed** with source labels and restore; `convex/lib/dispatch/templates.test.ts` (run here). |

## Audit checklist

What to reuse, simplify, consolidate or build, per area. Status is per the labels above. "Inspected" rows were read
in this session; the rest come from file and title scans and should be re-read before work starts.

| Area | Reuse | Simplify | Consolidate | Build | Status |
| --- | --- | --- | --- | --- | --- |
| Sales Playbook | permissions, readiness, proposed answers | numbered panels → workflows + detailed controls | timing words in `follow-up.ts` | follow-up workflows, change review | **Done** |
| Sales workspace / Pipeline | `sales/workspace.tsx` sections and live summary | lead with opportunities needing attention | — | `WorkStatus` for agent runs | Not started |
| Internal Booking | section workspace, `use-draft.ts`, summary | reveal property questions and payment/agreement only when relevant | — | — | Not started |
| Booking Forms | builder preview, undo/redo, versions, stale choice | prepare from approved services and branding | — | — | Not started (already strong) |
| Agreements | `agreements/new.tsx`, document, question, review | start from purpose and known context | — | — | Not started |
| Dispatch Playbook | numbers form, permissions, message samples, health | five tabs → workflows for offers and coverage | — | assignment and escalation as `WorkflowSequence` | **Checklists done**; rest not started |
| Retention Playbook | permission rows, rules form | four permission panels + rules → recovery workflow with message previews | — | recovery workflow | Inspected; not started |
| Quality Playbook | rules, evidence sources | move connection maintenance and conversation linking out of the policy editor | — | standards and evidence builder | Scanned; not started |
| Care Playbook | `clientCare.setup`, authority list, readiness | tone and escalation through previews | linked shared settings (hours, quiet hours) already linked, not copied | hand-off map to Dispatch / Sales / Retention / a person | Inspected; not started |
| Marketing Playbook | prefilled setup, claims confirmation | lead with an outcome; acquisition-cost target optional | — | campaign brief preview | Scanned; not started |
| Recruiter | guided setup (`recruiter-setup/*`), live previews | separate connection diagnostics from hiring work | `SourceChip` → `SourceTag`; `STATUS_WORDS` → shared statuses | — | Inspected; not started |
| Services | prepared cards, studio, versions, review | separate essential configuration from cost and margin modeling | — | — | Scanned; not started |
| Chat and artifacts | `chat/workspace.tsx` drafts, versions | — | — | page- and record-aware starters, resume, open the record | Scanned; not started |
| Clients, Cleaners | directories, profiles | relationship and readiness summaries first | — | — | Not started |
| Calendar, Inbox | existing interaction models | — | — | contextual assistance on a selection | Not started |
| Finance and Billing | existing screens | balances and actions first; setup moved to setup views | — | — | Not started |
| Integrations and Settings | readiness, diagnostics | "what it enables, whether it works, next repair" first | — | ask for setup inside the blocked task | Not started |
| Navigation | `navigation.ts` | — | one name for agent rules | — | **Done** |

## Before and after

Measured from the code, not from users. Counts are controls visible on first load with no step opened.

| Journey | Before | After | Kind |
| --- | --- | --- | --- |
| Require a photo on one checklist task | Open, find the line in a textarea, type ` [photo]` at its end, save. Knowing two syntax rules was required, and a task with ": " was misfiled. | Edit, switch **Require photo** on that row, save. No syntax. | Measured (steps); error class removed |
| Sales Playbook, first screen | 26 inputs (excluding approved answers) across 8 numbered panels, plus permissions and connections, all expanded; one of three timing sequences had no effect. | 10 inputs in view; 10 under Detailed controls; reminder waits open per step. Nothing removed. The ineffective control is gone. | Measured (count) |
| Adjust a follow-up sequence | Edit raw hour numbers in a row of fields; no preview; timing words ambiguous. | Open the reminder, set the wait in days or hours, see the exact message and the day it lands on, review the change. | Measured (copy and controls); time-to-complete not measured |
| Override and restore a checklist | Not visible which list applied; no restore. | **Customize for Dispatch** and **Use the service's checklist again**, each with a review. | Measured (capability) |
| Find an agent's rules | Seven agents, four names (Playbook, Care Setup, Hiring setup, Marketing Setup). | One name, Playbook, always the last tab. | Measured |

## Acceptance journeys

| Journey | Status |
| --- | --- |
| Create and publish a service using existing company context | Not started |
| Configure Recruiter and publish an application | Not started (existing guided setup unchanged) |
| Create a recurring booking | Not started |
| Edit a checklist and require a photo without typing syntax | **Built.** Logic run here; UI test written, not run; no browser check. |
| Adjust a follow-up sequence | **Built.** Logic run here; UI test written, not run; no browser check. |
| Prepare and review an agreement | Not started |
| Prepare a marketing campaign without launching it | Not started |
| Handle a failed agent task and retry safely | Not started (`WorkStatus` exists; no screen uses it yet) |
| Open advanced controls, make an intentional override, and restore the inherited value | **Built** twice: a Dispatch checklist (service list ↔ customized) and the Sales signature (company name ↔ customized). Browser check outstanding. |
| Resume a saved draft on mobile | Not started |

Server-side enforcement is unchanged by this work: permissions (`managerMutation` for checklists, `ownerMutation`
for the Sales Playbook), plan gates (`fullPlan: true` on both), messaging consent and billing paths, and the event log
(`company.checklist_template_saved`, `sales.playbook_changed`) were not touched except for the added stale check.

## Verification

Run here (Node 22 with type stripping, a vitest-compatible shim outside the repository):

- `src/lib/app/checklist.test.ts`, `src/lib/app/follow-up.test.ts`, `src/lib/app/sales-playbook.test.ts`,
  `convex/lib/dispatch/templates.test.ts`: 20 tests, all passing.
- Strict `tsc` (no project config) on the pure modules `checklist.ts`, `follow-up.ts`, `sales-playbook.ts`: clean.

Written, not run (need `npm install`):

- `convex/dispatchCore.test.ts` (stale checklist saves), `src/components/app/screens/dispatch/checklists.test.tsx`,
  `src/components/app/screens/sales-agent/playbook.test.tsx`, and the updated `src/lib/app/navigation.test.ts`,
  `care.test.tsx` and `marketing.test.tsx` expectations.
- Typecheck, lint and build of every changed `.tsx` file.

Not verified at all: rendering in a browser, keyboard and screen-reader passes, reduced motion, mobile layouts of the
workflow steps and the room editor, and the sticky save bar with the change review above it.

To reproduce the Node run without installing packages: create a `vitest` shim exporting `describe`, `it` and `expect`
and a module-resolution hook that maps `@/` to `src/` and adds `.ts` to relative imports, then run
`node --experimental-strip-types run.mjs <files>`. Prefer `npm test` wherever installs work.

## Next steps, in order

1. Run the full checks (`npx eslint`, `npx tsc --noEmit`, `npm test`, `npm run build`) and fix anything they find.
2. Signed-in visual pass of the Dispatch Playbook (Day-of tab) and the Sales Playbook at 375px and 1280px.
3. Decide UX-003 (booking reminder timing).
4. Phase 2: move Recruiter's `SourceChip` onto `SourceTag`; apply the model to Services (essential configuration
   first, cost and margin modeling under Detailed controls).
5. Phase 4: Retention recovery workflow and Care hand-off map with `WorkflowSequence`; Quality's connection and
   conversation-linking panels out of the policy editor.
6. Use `WorkStatus` on agent runs and Chat runs, with retry only where the backend is idempotent.
