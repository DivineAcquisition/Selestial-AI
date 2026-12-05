# UX simplification: guided changes and agent Playbooks

The aim is for an owner to be able to say: "Selestial prepared this using what it knows about my business.
I can review it, adjust it, and see what happens next."

This file records what was audited, what was built and changed, what was measured, and what is still
open. Read it before continuing the work, so nothing finished is done twice.

## The interaction model

| Layer | What it holds | Where it lives |
|---|---|---|
| **Daily work** | What needs the owner, what agents are doing, what finished, the next action | Agent overviews, Inbox, Calendar (unchanged in this pass) |
| **Guided changes** | Goal → what is already known → short questions → editable preview → review of consequences → save, approve or publish | The everyday sections of each Playbook; chat-led builders (Recruiter setup, Agreements, Services) |
| **Detailed controls** | Timing and limits, conditions and exceptions, permissions, per-workflow overrides, version history, connection diagnostics | The "Detailed controls" group of each Playbook, always labelled and set apart |

## Shared components

All of these live in `src/components/app/agentic`, with their pure logic in `src/lib/app/agentic.ts`.

| Component | What it does | Rules it keeps |
|---|---|---|
| `PlaybookSections` | Everyday sections first, then a "Detailed controls" divider and the detailed sections. The open section is in the address (`#id`), works with Back, and supports arrow, Home and End keys. Hidden sections stay mounted, so an edit in progress is not lost. | Old anchor deep links (`#inbox`, `#roles`, `#associations`) still open their section. |
| `HowItWorks` | Two short lists: what the agent does, and what always comes to the owner. | |
| `WorkflowSteps`, `StepFact`, `StopConditions`, `MessagePreview` | A workflow as a vertical sequence of steps, one open at a time. | Steps the code fixes carry a "Fixed" chip and an explanation, never a control. A preview is labelled "nothing is sent from here". |
| `ChangeReview` | What changes (before and after), what it affects, who hears about it, the cost, and what needs approval. | An unknown cost reads "Not known yet", never $0. It adds no approval step. |
| `InheritedField`, `OriginChip` | Where a value came from (company settings, approved, suggested, customized), with "Customize here", "Use the shared value" and "Change for everything". | The shared value is edited only on its own page. |
| `RunBadge`, `RunCard` | Background work shown from its stored state, with an icon and words, never colour alone. | "Try again" appears only when the caller passes a retry that is safe to repeat. |
| `FocusedQuestion` | One question, with "Decide later" only when it is optional, saying what an unanswered question prevents. | |
| `PlaybookHistory` | A Playbook's "Change history": the latest saves, who made each, and each setting before and after it, in words. Owner only. | It changes nothing: to go back, the owner sets the earlier value and saves through the usual review. |
| `ChecklistEditor` | A checklist as rooms and tasks, with a "Require photo" switch on each task. Rooms can be reordered, and a list can be pasted in. | Saves the same stored shape (`{label, section?, requiresPhoto}`), within the server's limits. |
| `useRetryKey` (`src/lib/app/retry-key.ts`) | Reuses the same `clientKey` across retries of the same request. | A send that reached the server before the connection dropped is found again, not repeated. |

**Dependencies.** Nothing was added. The vertical workflow is built in-house on the existing design
system. shadcn AI Elements and React Flow were not needed: the sequences are linear, and a node canvas
would add a library and licence review for no gain.

## Done

**Navigation and copy**
- Every agent's rules tab now reads **Playbook**. The addresses are unchanged (`care-setup`,
  `hiring-setup`, `setup`), so links keep working. In-product mentions now read "Recruiter's Playbook",
  "Care's Playbook" and "Marketing's Playbook". Growth / Operations / Team is unchanged.

**Sales** (`screens/sales-agent/playbook.tsx`)
- Everyday sections: Follow-ups, Voice & answers, Pricing & booking.
- Detailed sections: Timing & limits, Who Sales handles, Permissions, Connections.
- Each of the three follow-up sequences is drawn as steps, using the stored waits and the real message
  templates. Each step shows its stop conditions and who is involved (from `sales.follow_up`).
- A change review appears while there are unsaved edits. Saving is protected against a stale revision.

**Recruiter** (`screens/recruiter/hiring-setup.tsx`)
- Everyday sections: Roles, What Recruiter sends, Hiring answers.
- Detailed sections: Application & messages, Hiring inbox (inbox diagnostics, forwarding, recent reads).
- The five automations are one ordered sequence. Two fixed "a person decides" steps sit in it: who moves
  forward, and the offer or decline.
- The page opens on the inbox section when Gmail returns with `?mailbox=`.

**Dispatch** (`screens/dispatch/playbook.tsx`)
- Checklists are edited as rooms and tasks with a photo switch, replacing the `Room: task [photo]`
  syntax. Pasting that old text still works.
- The no-check-in ladder is shown as steps, and Preferred / Offered / Confirmed are defined on the
  assignment section.
- The Playbook now uses the shared sections, which gives it deep links and keyboard support.
- Pay and authority are unchanged.

**Retention, Quality, Care, Marketing**
- **Retention:** policies first; one save covers every section; the guarantee shows "Not set", never an
  invented one.
- **Quality:** connection upkeep and conversation linking are under Detailed controls, apart from policy.
  The "Always a person" list is kept in full.
- **Care:** request types show where each kind is routed (traced from `convex/lib/clientCare/workflows.ts`).
  Operating hours show their origin, Business & hours. Added stale-save protection and a change review.
- **Marketing:** outcome first. Budget and cost targets are optional and say what happens when they are
  left blank. It still never launches or spends.

**Services** (`services/setup.tsx`)
- "Where you work" follows company coverage (Business & hours) unless the owner customizes it, with
  "Use the shared value" to go back. Coverage stays the one source of truth for bookings.

**Message previews** (from the same code the server sends with)
- The words Quality sends a cleaner, and the first-feedback text Retention sends, moved into pure modules
  (`convex/lib/quality/messages.ts`, `convex/lib/retention/messages.ts`). The server and the Playbooks both
  use them, so a preview cannot drift from what is sent. The existing Quality and Retention tests pass
  unchanged.
- **Retention**, Your policies: the first-feedback text, shown while that policy is on.
- **Quality**, Timing & evidence: the request for missing photos and the one reminder.
- **Care**, Voice & timing: a first reply and a hand-off email, in the chosen tone and with the signature,
  built with `convex/lib/clientCare/words.ts`.
- Each preview is labelled "nothing is sent from here" and names what its link opens.

**Playbook versions and change history** (`convex/lib/playbookHistory.ts`, `convex/settings.ts` `playbookHistory`)
- Every Playbook save now keeps the agent's stored settings before and after it, in a new
  `playbookVersions` table. This covers Sales (including approving or discarding a proposed answer),
  Retention, Quality, Care, Dispatch (rules and policy) and Recruiter. A save that changed nothing
  keeps nothing.
- The table is included in the company data export and in company deletion.
- A "Change history" section under Detailed controls on those six Playbooks shows each save:
  - who saved and when
  - each changed setting, before and after, in the Playbook's own words ("Customer link open for
    (days): 10 → 12"), compared field by field, with bookkeeping such as revision left out
  - values in plain words: On/Off, money, clock times and weekdays; ids shown as "2 chosen"; long
    text shortened; code words such as `skip_visit` turned into words
- Saves made before versions were kept are still listed from their events: who, when, and the
  settings the save sent where it recorded them.

**Recruiter guided setup** (`recruiter-setup/guided.tsx`)
- Now uses the shared `FocusedQuestion`. Its own `Shell` is gone.
- "Decide later" is not offered on the one required question (the kind of role).
- Openings, pay and text use the design system's number, money, percent and text fields.
- The contractor / employee choice is two described cards instead of a dropdown.

**Audit fixes** (from a read-only audit of the areas not yet changed; each one verified in the code first)
- **Nothing invented**
  - Booking Forms' "Add a payment policy" no longer fills in a 25% deposit and its terms: the owner
    enters them, and the server already refuses a policy without them.
  - Finance's starter pay tiers now give only the names. They no longer suggest 35/40/45%.
  - The cleaner onboarding preview no longer shows "45% of each job's price" as the company's pay.
  - The Recruiter intro price is taken from the billing catalog, not typed into the screen.
  - The website button snippet uses the company's brand colour, not Selestial purple.
- **Status from stored state only**
  - Integrations that need attention (Quo degraded, HighLevel needs attention, Stripe restricted) and
    Google connections waiting for a choice no longer fall through to "Being set up".
  - The reason for a status is shown as text in the detail sheet, not only on hover.
  - The Settings overview no longer says messaging or agents are "Ready" when their check hasn't run.
  - QuickBooks says "connected" only when the stored connection says so, not from the address bar.
    The confirm step names "the QuickBooks company you just chose" and puts the raw company id in
    small print.
- **Safe retries**
  - "Send payment link / Send reminder" on a booking and "Approve and send" on a pay statement now
    send a client key. The server reuses it as the message's dedupe key, so a retry after a lost
    answer sends once. There is a test for the booking reminder.
  - Duplicating a booking experience is guarded against double clicks and shows its error.
- **Not by colour alone, and named controls**
  - Inbox: messages say "Received" or "Sent"; open tasks have a heading; assigning a conversation now
    takes an explicit "Assign" button, so arrowing through a dropdown no longer reassigns it.
  - Calendar: each item's accessible name includes its layer.
  - Booking: the handoff retry reads as a warning, not success green.
  - Client documents: a renewal that's coming soon also says "soon".
  - Finance: expense flags are shown as text, not only in an icon's label.
  - Booking: the colour code fields, Internal Booking's billing and site contact fields, and Finance's
    Hide/Show buttons now have names.
- **Tabs that weren't tabs**
  - The Booking Forms Edit/Preview switch uses the design system's segmented control.
  - Finance's section bar drops its tab roles: it is buttons with `aria-current`, and "Soon" sections
    are plain text.
- **Code words removed**
  - Visit, walkthrough, agreement and supporting-document states are shown in words.
  - Integration abilities are no longer drawn as code.
- **Phones:** the Booking Forms builder shows its save status on small screens.

**Agreements and Sales chat hand-offs**
- "Build with Selestial", "Ask Selestial" on an agreement, and Sales' "Ask Chat" now reuse one `clientKey`
  across retries, so a retry cannot open a second conversation.
- The "How to start" choice on New Agreement used tab roles without tab behaviour. It now uses toggle
  buttons.

**Consolidation**
- Marketing's run header uses the shared `RunBadge`.
- Quality's checked / found / next view is renamed `RunSummary`, so it is no longer confused with the
  Dispatch step trace (`run-trace.tsx`).
- These three show different things and were deliberately not merged.

## Backend findings fixed

1. **`bookingHours` was saved but never used.** After an accepted quote, booking-detail reminders used
   `missingInfoHours`. They now use `bookingHours` (`convex/lib/sales/agentFollowUps.ts`, with tests in
   `followUpTiming.test.ts`). Both default to `[24, 72]`, so default companies see no difference.
2. **A wrong comment.** `recoveryDueHours` was commented as days; the code uses hours
   (`convex/lib/retention/schema.ts`).

## Measured before and after

**How it was measured**
- Each Playbook was rendered from the same data: real query answers for a sample company, captured by
  `convex/playbookScreens.test.ts` and the existing Quality, Care and Recruiter fixtures.
- "Before" is the base commit `55f42e2`; "after" is this branch. Both use the same built CSS.
- The script measured the page height on open and the number of visible interactive controls, at desktop
  width (1280 px) and phone width (390 px).

| Playbook | Height on open, desktop | Height on open, phone | Visible controls on open |
|---|---|---|---|
| Sales | 4168 → 1024 px (−75%) | 6459 → 2107 px (−67%) | 65 → 25 |
| Recruiter | 4461 → 900 px (−80%) | 6499 → 1591 px (−76%) | 73 → 17 |
| Retention | 3209 → 900 px (−72%) | 4807 → 1303 px (−73%) | 63 → 25 |
| Care | 3113 → 1161 px (−63%) | 5247 → 2030 px (−61%) | 61 → 31 |
| Quality | 4022 → 1919 px (−52%) | 6594 → 3125 px (−53%) | 54 → 29 |
| Dispatch | 983 → 1079 px (+10%) | 1714 → 1850 px (+8%) | 20 → 20 |

- Dispatch already showed one section at a time. Its change is the checklist editor, the explained
  no-check-in ladder, and deep links; the small height increase comes from those explanations.
- No page scrolls sideways at 390 px.
- Every checklist-editor control has an accessible name.

**Estimates, not measured**
- Fewer decisions on first view, and less need to read code-like syntax (the checklist editor).
- These follow from the numbers above but were not tested with owners.

## Verification

- **Checks run:** `npx tsc --noEmit` (app and `convex`), `npx eslint`, the full `npx vitest run`,
  and `npm run build`.
- **New tests**
  - `src/lib/app/agentic.test.ts`: sequence rules matching the backend, the timeline, origins, change
    lines, unknown cost, run states, and checklist round trip and paste.
  - `src/components/app/agentic/playbooks.test.tsx`: the Sales, Dispatch and Retention Playbooks rendered
    from real query answers, plus the shared pieces.
  - `convex/playbookScreens.test.ts`: writes that fixture.
- **Updated tests:** navigation labels, the Care, Quality, Recruiter and Marketing screen tests.
- **Second round**
  - `convex/playbookHistory.test.ts`: only the asked agent's saves, newest first, with who saved and
    what the save sent.
  - `playbooks.test.tsx`: the Retention preview and change history, and the owner-only rule.
  - The Recruiter guided-setup test checks the described cards and that no dropdown is left.
- **Third round**
  - `convex/playbookHistory.test.ts`: before and after per save; nothing kept for a save that changed
    nothing; values and labels in words.
  - `convex/bookingResend.test.ts`: a retried reminder is sent once.
  - The Settings overview test checks that unchecked messaging and agents aren't shown as ready.

## Not verified, or still open

- **Not tested in a signed-in browser against a live backend.** That needs a deployment and auth. Screens
  were checked as static renders with the built CSS; interactions were checked by unit tests only:
  - keyboard movement between sections
  - Back between sections
  - opening a step
  - saving
- **Booking Forms, Internal Booking, Calendar, Inbox, Finance, Clients/Cleaners, Integrations/Settings:**
  audited and the rule-breaking findings fixed (see "Audit fixes" above). Not restructured. Still open:
  - Many hand-rolled number, money, email and phone inputs, and native selects and radios, still need
    to move to the design-system fields.
  - Calendar event and task creation take no client key, so a retry after a lost answer can create a
    duplicate. That needs a stored key and an index.
  - Internal Booking's customer preview is a hand-made dialog with no focus trap, and its cancel
    reason uses `window.prompt`.
  - Long single pages (Finance setup, cleaner onboarding setup, the Booking Forms behaviour panel)
    could fold their advanced parts away.
- **Version history:** before and after values are kept from now on, but there is no one-click restore.
  Going back means setting the earlier value and saving, through the usual review and stale-save
  protection. Also:
  - Saves from before this change show no before and after.
  - Recruiter's automation switches are separate settings, so they don't appear in its history.
- **Marketing** has no change history section: its saves are recorded against the setup record, not
  the company.
- **Heights not re-measured:** the table above predates the previews and the Change history tab.
- **Signed-in browser check:** the preview deployment sits behind Vercel's login, and signing in needs
  a test account in the company's Clerk instance. Neither was set up from here.
