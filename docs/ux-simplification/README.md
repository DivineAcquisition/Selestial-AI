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
| **More settings** | Timing and limits, conditions and exceptions, permissions, per-workflow overrides, version history, connection diagnostics | The "More settings" group of each Playbook, always labelled and set apart |

## Shared components

All of these live in `src/components/app/agentic`, with their pure logic in `src/lib/app/agentic.ts`.

| Component | What it does | Rules it keeps |
|---|---|---|
| `PlaybookSections` | Everyday sections first, then a "More settings" divider and the detailed sections. The open section is in the address (`#id`), works with Back, and supports arrow, Home and End keys. Hidden sections stay mounted, so an edit in progress is not lost. | Old anchor deep links (`#inbox`, `#roles`, `#associations`) still open their section. |
| `HowItWorks` | Two short lists: what the agent does, and what always comes to the owner. | |
| `WorkflowSteps`, `StepFact`, `StopConditions`, `MessagePreview` | A workflow as a vertical sequence of steps, one open at a time. | Steps the code fixes carry a "Fixed" chip and an explanation, never a control. A preview is labelled "nothing is sent from here". |
| `ChangeReview` | What changes (before and after), what it affects, who hears about it, the cost, and what needs approval. | An unknown cost reads "Not known yet", never $0. It adds no approval step. |
| `InheritedField`, `OriginChip` | Where a value came from (company settings, approved, suggested, customized), with "Customize here", "Use the shared value" and "Change for everything". | The shared value is edited only on its own page. |
| `RunBadge`, `RunCard` | Background work shown from its stored state, with an icon and words, never colour alone. | "Try again" appears only when the caller passes a retry that is safe to repeat. |
| `FocusedQuestion` | One question, with "Decide later" only when it is optional, saying what an unanswered question prevents. | |
| `PlaybookHistory` | A Playbook's "Change history": the latest saves, who made each, and each setting before and after it, in words. Owner only. | It changes nothing: to go back, the owner sets the earlier value and saves through the usual review. |
| `ChecklistEditor` | A checklist as rooms and tasks, with a "Require photo" switch on each task. Rooms can be reordered, and a list can be pasted in. | Saves the same stored shape (`{label, section?, requiresPhoto}`), within the server's limits. |
| `useReasonPrompt` (`src/components/app/reason-prompt.tsx`) | The branded replacement for `window.prompt` when an action needs a reason: a dialog with one labelled field, a named action and "Go back". | An empty reason cannot be sent; backing out changes nothing. |
| `StoredNumberField`, `CentsField` (`src/components/ui/fields/number.tsx`) | The design-system number and money fields for a form that keeps a number or cents rather than text. | What is typed stays as typed while the field has focus; blank is passed as "not set", never turned into 0 under the cursor. |
| `useRetryKey` (`src/lib/app/retry-key.ts`) | Reuses the same `clientKey` across retries of the same request. | A send that reached the server before the connection dropped is found again, not repeated. |

**Dependencies.** Nothing was added. The vertical workflow is built in-house on the existing design
system. shadcn AI Elements and React Flow were not needed: the sequences are linear, and a node canvas
would add a library and licence review for no gain.

> December 27, 2026: every Playbook now opens on its steps, with a door to each section below
> (docs/design-system/09-one-answer.md, "Playbooks"). The sections, their addresses and their saves are the ones listed here.

## Done

**Navigation and copy**
- Every agent's rules tab now reads **Playbook**. The addresses were kept then; from
  January 1, 2027 each is `/playbook` and the old ones redirect (docs/glossary.md). In-product mentions now read "Recruiter's Playbook",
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
- **Quality:** connection upkeep and conversation linking are under More settings, apart from policy.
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
- A "Change history" section under More settings on those six Playbooks shows each save:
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

**Fourth round: the open items from the audit**
- **Safe retries for Calendar.** Creating an event or a task in Calendar sends a client key. The server
  stores it (`calendarEvents.clientKey`, index `by_company_client_key`; tasks reuse their existing
  `key` and `by_company_key` index), so a retry after a lost answer returns the first event or task
  instead of making a second one. Tested in `convex/calendarEvents.test.ts` and `convex/tasks.test.ts`.
- **Internal Booking**
  - "What the customer sees" now opens in the shared `Modal`: focus is trapped inside it, Escape closes
    it, and focus returns to the button.
  - "Cancel booking" asks for the reason inline, in a labelled field, with "Cancel the booking" and
    "Keep it". It says what happens to the invoice, from what the server does.
- **No more `window.prompt`.** Losing a deal (Pipeline), skipping a visit (recurring plan), asking to
  archive or restore a service, ending a property's own price, and recording marketing permission for
  a photo now ask in the `useReasonPrompt` dialog.
- **Design-system fields**
  - Numbers and money: Booking Forms rules (notice, horizon, arrival window, slot and hold minutes,
    deposit percent and amount, standing answers), the Booking Forms custom-quote size and answer
    limits, property details in Internal Booking, Calendar's move length, Finance payment terms, the
    hours correction in Team pay, Compliance's weekly text limits and the coverage distance.
  - A standing answer that is cleared is now "Not answered", no longer stored as 0.
  - Contacts: Internal Booking's customer name, email and mobile, billing email and site phone, and the
    Quo test-text number use the shared email and phone fields.
  - Choices: cleaner onboarding setup (agreement, supply rule, category, provider, lesson kind),
    property laundry, and Jobber's "assign a visit" use the shared `Select`.
  - Jobber's "link to a cleaner" no longer links when a name is picked from the list: it takes a
    "Link" button, so arrowing through the list changes nothing.
  - Calendar's "Record the result" fields are wrapped in labelled `Field`s.
- **Long pages folded**
  - Finance setup: Team pay and Expense categories sit under "More options", whose summary says what
    they hold now (pay tiers, tips on or off, categories in use).
  - Cleaner onboarding setup: the supplies checklist and each training module's content fold, each with
    a summary. Empty ones start open.
  - Booking Forms: the behaviour panel's office notice, recovery reminders, campaign and footer sit under
    "More options" with a summary; the rules page folds slot and hold minutes into "Time slots and
    holds", with the current values in the summary.

**Fifth round: change history everywhere, and the last plain radios**
- **Recruiter's automation switches** now appear in its Change history, named as on the screen
  ("Remind applicants who haven't finished: Off → On"). A switch is a permission, not a Playbook
  field, so `recruiterAutomation.set` keeps the version itself.
- **Marketing** has a Change history section. Its saves keep before and after like the other
  Playbooks; older saves are read from their events, which Marketing records against its setup record.
- **Radio lists** moved to the design-system `RadioGroup`:
  - the refund's "What the customer owes afterwards" (Finance)
  - a client's relationship
  - a cleaner's one-day availability change
  - how a migration's files write dates
- **Compliance's texting number** uses the shared phone field. A US number typed any usual way is sent
  in the `+1…` form the server requires.

**Sixth round: interactions checked in a real browser**
- **A browser harness** (`tests/interaction/run.mjs`) mounts the real Sales, Retention and Dispatch
  Playbooks, the reason dialog and the preview dialog in Chromium, over the same query answers the
  screen tests use. Saves are recorded, not sent. It needs no sign-in, no backend and no keys, so it
  also runs in CI as "Interactions in a browser".
- **Three problems it found, now fixed**
  - **Back to the first section did nothing.** Back from a section to the address the page opened on
    (no `#section`) left the last section showing. It now returns to the section the page opened with.
  - **Focus was lost when a dialog closed.** In a `Modal` whose field takes focus as it opens, closing
    left the keyboard on the page itself instead of the button that opened it. This affected the reason
    dialog and the Finance, Team pay, Expenses, Add cleaner, Calendar result and staff dialogs. `Modal`
    now notes what had focus before its content mounts and returns there.
  - **"Give a reason first." never showed.** The browser's own "fill out this field" bubble showed
    instead, because the field is marked required. The reason dialog now shows its own message, linked
    to the field.

**Seventh round: the browser checks reach forms that take money and retries**
- The harness now also drives Calendar's "Add a task", Finance's "Record a payment" and "Refund a payment"
  dialogs, and the stored-number, money and phone fields. Four checks were added; nothing new was found
  broken.
- With the `Modal` change from the sixth round undone, the reason-dialog and payment checks fail on
  focus return, so the checks would catch that problem coming back.

**Eighth round: every agent Playbook in the browser**
- The Quality and Care Playbooks joined the browser checks, over the answers their own screen tests
  use. For all five Playbooks (Sales, Retention, Dispatch, Quality, Care): every section opens with
  one panel showing and no error in the browser; Back walks through the sections in order, down to
  the address the page opened on and its first section; nothing scrolls sideways on a 390px screen.
  27 checks, all passing. Nothing new was found broken.

**Ninth round: saving every Playbook in the browser, and two save areas fixed**
- The browser checks now change a setting and save it on every Playbook, not only Sales. Before
  saving, each must say the change is unsaved; the save must send one call to the Playbook's own
  function; afterwards it must say it was saved.
- **Two problems it found, now fixed**
  - **Quality's "Your rules" said "Saved." after later edits.** Once saved, the words stayed while
    the rules were changed again, and Save sent a call even when nothing had changed. Save is now
    off until something changes, the line says "You have unsaved changes." or "Saved." from what was
    last saved, and leaving the page with unsaved rules asks first.
  - **Dispatch's rule sections and field settings never said an edit was unsaved.** Only the Save
    button turning on showed it, and leaving the page lost the edit without a word. Each now says
    "You have unsaved changes." beside its Save and asks before leaving. Dispatch keeps one Save per
    section, each saved on its own; it was not merged into one save bar.
- 32 checks, all passing. With the two screens undone, the two save checks fail.

**Tenth round: Marketing's and Recruiter's Playbooks and pricing setup in the browser, four fixes**
- Marketing's and Recruiter's Playbooks and Services' pricing setup joined the browser checks. Their
  answers come from the same sample company, built through the real backend
  (`convex/playbookScreens.test.ts`). `INTERACTION_PROBE=<screen>` lists any query a new screen
  needs that has no answer yet.
- A save can now change the sample answers the way the real save would, for example by starting a new
  revision. The screens then update, as Convex queries do once a save is in.
- For all seven Playbooks: every section opens; Back returns to the first section; nothing scrolls
  sideways on a 390px screen.
- **Four problems it found, now fixed**
  - **Without a plan, Marketing's Playbook could not be read past its first section.** The whole
    Playbook sat inside one locked form, which also locked its section tabs. This affected companies
    without a plan, where the notice promises the Playbook stays readable. Only the Playbook's own
    answers are locked now. The tabs, Research and the change history stay open.
  - **Marketing's "Saved." never showed.** A save starts a new revision, which restarted the form and
    dropped its "Saved." notice. The notice is now kept above the form, so it survives the restart.
  - **Pricing setup's "Saved." never showed, and it never said an edit was unsaved.** It had the same
    restart. It now says "You have unsaved changes.", then "Saved.", and asks before leaving with
    unsaved answers.
  - **Recruiter's hiring answers never said they were unsaved.** Save was on even with nothing
    changed, and leaving lost the edit without a word. Save now stays off until the answers change.
    The line beside it says "You have unsaved changes." or "Saved.", and leaving asks first.
- 40 checks, all passing. With the three screens undone, the four new checks fail.

**Eleventh round: the same save rules outside the Playbooks**
- The Playbooks' save rules now also apply to the other places an Owner edits and saves:
  - Save stays off until something changes.
  - The words beside Save say "You have unsaved changes.", "Saving…", "Not saved. Your changes are
    still here." or "Saved.". These are words, not a colour.
  - Leaving by an in-app link with unsaved edits asks first.
  - Small forms share one `SaveLine` for those words (`settings/save-bar.tsx`).
- **Where**
  - **Service coverage** (Business & hours). It had a review of the changes but no unsaved words, and
    leaving lost the changes without a word.
  - **Payments setup**: reminders, invoice settings, team pay and expense categories.
    - Before, each Save was always on.
    - "Saved" disappeared after 2.5 seconds, so it could not be read at leisure or by a screen reader
      that was busy.
    - Nothing warned before leaving.
  - **An agreement's key terms** now say unsaved, then "Saved as version N.".
  - **Agreement templates** now say unsaved, then "Saved as version N.". The form restarts on each new
    version, so the notice is kept above it. Before, the "‹ Templates" link dropped unsaved clause edits
    without a word.
  - **Quality's standards editor.**
    - "Save draft" was always on and said nothing; it now follows the same rules.
    - "Discard draft" deleted the draft at once. It now asks first, saying that the published version
      stays.
- **A duplicate, found in the code and fixed.**
  - A new expense category kept its empty id after a save. A second save then made a new copy and hid
    the first one, with any expenses already filed under it.
  - The categories now come back from the server after each save, so the second save keeps the same
    one.
- **Read-only should still be readable.** In the Booking Forms and Recruiter application-form builders,
  someone who cannot edit could not copy the booking or careers link, or change the period on Results.
  The lock covered the whole side panel. Only the editing panels are locked now. Sending stays behind
  its own permission.
- Browser checks were added for:
  - coverage: unsaved words, leaving asks, one save;
  - payments setup: Save off until changed, unsaved, then saved;
  - expense categories: saved twice keeps one category with the server's id;
  - Quality's standards editor: Save off until changed, saved words, Discard asks.
- With the three screens undone, the four new checks fail. 44 checks, all passing.
- In the browser checks, a save can now return what the server would. Logos and icons are served from
  `public/`.
- **Not checked in a browser:** agreement terms and templates, and the two builders' read-only side
  panels. These were checked by type-checking and the unit tests only.

**Twelfth round: signed in, against a backend running this code**
- **Set-up (measured, December 6):** the app ran locally with `next dev`. Sign-in used the development
  Clerk instance (`first-opossum-325`). The backend was a local Convex backend running this branch's
  code, not `terrific-avocet-835`, because that one runs whatever was last deployed to it.
  - Each run makes one `+clerk_test@example.com` person and removes them at the end. Afterwards no
    such person was left in the instance. The companies stay in the local backend only.
  - Locally, the browser had to be given the proxy as raw Chromium flags so that `localhost` skipped it.
    The test files were not changed for that.
- **`tests/e2e/internal-booking.mjs`:** 10 checks, all passing. Two steps were out of date with the app
  and were fixed:
  - the time zone is now a search box, so the test picks the match from the list;
  - "Save and exit" now asks first, so the test confirms "Save and open my workspace".
- **New `tests/e2e/ux-screens.mjs`:** 18 checks, all passing.
  - 14 screens open signed in, each with its heading and no page error:
    - the Sales, Retention, Dispatch, Quality, Marketing and Recruiter Playbooks;
    - Care setup, Marketing setup, hiring setup and Quality standards;
    - pricing setup, payments setup, agreement templates and business settings.
  - Payments setup against the backend:
    - Save is off until something changes;
    - it says "You have unsaved changes.", then "Saved.";
    - the note is still there after a reload.
  - Leaving with an unsaved change asks first, and staying keeps the typing.
  - A new expense category saved twice is one category after a reload.
- **Found while writing it, then fixed:** in expense categories, typing in the short moment while a save
  was running was replaced by the saved list when the save finished.
  - Now a category gets its id when it is added, in the form the server keeps. Typing during a save is
    kept and shows as unsaved, and saving it again updates the same category instead of adding a second.
  - The browser check holds the first save open, types, and checks both of those. It fails without the
    fix. The signed-in run against the backend still passes.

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
| Sales | 4168 → 1024 px (−75%) | 6459 → 2107 px (−67%) | 65 → 26 |
| Recruiter | 4461 → 900 px (−80%) | 6499 → 1591 px (−76%) | 73 → 18 |
| Retention | 3209 → 1038 px (−68%) | 4807 → 1492 px (−69%) | 63 → 26 |
| Care | 3113 → 1161 px (−63%) | 5247 → 2030 px (−61%) | 61 → 32 |
| Quality | 4022 → 1919 px (−52%) | 6594 → 3125 px (−53%) | 54 → 30 |
| Dispatch | 983 → 1079 px (+10%) | 1714 → 1850 px (+8%) | 20 → 21 |

- Re-measured on the fourth round, with the message previews and the "Change history" section in
  place. Each Playbook gained one visible control: the "Change history" entry in its section list.
  Retention grew by about 140 px on desktop and 190 px on phones, because its first-feedback preview
  shows on open while that policy is on. The other previews sit in sections that are closed on open.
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
- **Fourth round**
  - `convex/calendarEvents.test.ts` and `convex/tasks.test.ts`: the same client key returns the first
    event or task; a new key makes a new one.
  - `src/components/app/reason-prompt.test.tsx`: the reason dialog's field is labelled and required, and
    both ways out are named.
- **Fifth round**
  - `convex/playbookHistory.test.ts`: an automation switch is kept in Recruiter's history in its own
    words; switching on twice is one change.
  - `convex/marketing.test.ts`: Marketing's saves keep before and after.
  - `src/components/app/screens/compliance-number.test.ts`: the texting number is sent as `+1…`.

- **Sixth round: in a browser** (`node tests/interaction/run.mjs [screenshot-directory]`; 16 checks,
  all passing, measured on Chromium 1243 at 1280×900 and 390×844)
  - Sections: arrow keys, Home and End move between sections and wrap; focus follows; only the open tab
    is in the Tab order; Tab goes into the open panel; the address follows.
  - Back and Forward return to the sections visited, including the first; an address with a section
    opens it, also after a reload; a link to `#permissions` opens it; an address naming no section
    changes nothing.
  - An edit in one section is kept while another is open.
  - A workflow step opens with Enter and closes with Space, and reports it with `aria-expanded`.
  - Saving: Save stays off until something changes; a changed wait shows "Review your changes"; Save
    sends one `salesInquiries.savePlaybook` with the revision the edit started from and only that wait
    changed. A failed save says so and keeps the edits; Discard sends nothing.
  - Dialogs: focus starts inside; Tab and Shift+Tab stay inside; Escape and the close button close it;
    focus returns to the opener; an empty reason is refused in words; a second opening starts empty;
    the reason sent is trimmed.
  - On a 390px screen, no section of the three Playbooks scrolls sideways.
  - With reduced motion, tabs and steps have no transition.
  - Not covered: anything decided by the real backend, sign-in or Next.js routing.

- **Seventh round: in a browser** (20 checks, all passing)
  - Calendar task: an empty task sends nothing; after a failed add, the retry sends the same
    `clientKey`; the next task gets a new one; 17:00 on the chosen day in Chicago is sent as 23:00 UTC;
    "Done when" left empty is the title.
  - Record a payment: focus starts in the amount and returns to the opening button after Escape and
    after recording; $200 against $180 owed is refused in words and marks the field invalid; Record
    stays off until "I received this money" is ticked; a retry after a failure sends the same key and
    12050 cents for "120.50".
  - Refund: the "What the customer owes afterwards" choices are a named radio group; ArrowDown moves the
    choice and focus; what happens is listed before confirming; Refund stays off until there is a
    reason; the refund sends the choice, the amount, the reason and the preview it was confirmed
    against.
  - Fields: a cleared stored number is kept as nothing, not 0; "12.5" is kept as 1250 cents and shown
    as 12.50; "512.555.0100" becomes "(512) 555-0100"; a folded part says what it holds and opens with
    Enter.

## Not verified, or still open

- **Signed in, partly.** The twelfth round ran signed in against a local backend running this code (see
  above). Every Playbook screen opened there, and payments setup and expense categories saved there.
  - Still not checked signed in:
    - saving the seven Playbooks (Sales, Retention, Dispatch, Quality, Care, Marketing, Recruiter);
    - saving pricing setup;
    - the reason and preview dialogs;
    - Calendar's task form;
    - Finance's payment and refund dialogs.
  - These saves are checked over fixtures in a browser (sixth to eleventh rounds), where the save is
    recorded, not sent.
  - Not checked against production or the preview deployment. Both need sign-in; the preview also sits
    behind Vercel's login.
- **Booking Forms, Internal Booking, Calendar, Inbox, Finance, Clients/Cleaners, Integrations/Settings:**
  audited, the rule-breaking findings fixed (see "Audit fixes"), and the open items from that audit
  done in the fourth round. Still open:
  - Some native radios remain, each inside its label:
    - Card-style choices with a hidden radio: Internal Booking's booking kind and kit, the client
      directory filter, the Recruiter controls preview and campaign permissions.
    - Radios in a list of rows: a crew's lead, a message's channel, business hours mode, Recruiter
      hiring setup, and the public quote, proposal and cleaner pages.
    - These are accessible as they are. They were left because the shared radio group would drop
      their layouts.
  - Nothing here was tried in a signed-in browser (see above).
- **Version history:** before and after values are kept from now on, for every Playbook including
  Marketing and Recruiter's automation switches.
  - There is deliberately no one-click restore. Going back means setting the earlier value and
    saving, so the usual review and stale-save protection still apply.
  - Saves from before versions were kept show no before and after.
- **Required fields:** a field marked required also gets the browser's own `required`. Where a form
  checks the same field itself (for example "Choose when it is due."), an empty field shows the
  browser's bubble instead of the form's words. Nothing goes through empty either way. Each form was
  left as it is, because taking `required` off the shared field would let forms that rely on it submit
  empty values. The reason dialog, whose own message was hidden, was fixed in the sixth round.
  - Decided with the owner on December 6: keep the browser's bubble. Forms are not changed one by one.
- **Signed-in browser check:** run locally in the twelfth round, against the development sign-in instance
  and a local backend. The preview deployment still sits behind Vercel's login, so it was not used.
