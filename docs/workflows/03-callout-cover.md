# Cover a cleaner callout

The first Selestial workflow: **Dispatch › Playbook › Workflows › Cover a cleaner callout**. It is built end to end
(saved settings, Test run, owner review and publish, history, live behaviour and browser checks), but it runs for a
company only after Selestial staff switch Workflows on for that company. Every company starts with it off.

## What the owner gets

> If a cleaner cancels within 24 hours of a visit, ask someone who has cleaned that home before. Give each person
> five minutes. Try three people, then alert me. Keep the customer's appointment time. Have Care draft a message
> for the customer once someone accepts.

| Setting | Where it is stored | What it changes |
| --- | --- | --- |
| Which drop-outs get these steps (every drop-out, or within N hours, 1 to 168) | `companies.coverRule.withinHours` | Earlier drop-outs are offered like any open visit: regular window, no ask limit, no alert |
| Time each cleaner has to answer (5 to 240 min) | `companies.dispatchPolicy.backupOfferWindowMinutes` | Each cover offer expires at exactly this time, to the minute |
| Cleaners asked before you're alerted (everyone, or 1 to 10) | `companies.coverRule.maxAttempts` | After that many different cleaners, Dispatch stops and emails the owner |
| Customer update once covered | `companies.coverRule.careUpdate` | Care gets one task with a drafted message for a person to review |

Always, whatever is set: the customer's usual cleaner comes first, then cleaners who have cleaned this home (this
property, not just this customer), then those who have cleaned for the customer elsewhere, then Dispatch's usual
ranking, and never someone who already said no; hard eligibility (skills, availability, travel buffer, crew size, pay, exclusions)
is never bent; the visit keeps the time the customer booked; acceptance is checked again and a late answer is
refused; quiet hours hold texts and a held offer gets its full time from when it is sent; a manual assignment stops
everything.

## It is not a second engine

Publishing writes two settings Dispatch already reads. `lib/dispatch/workflow.ts#coverJob` stays the one owner of
every offer, expiry and assignment. The rule only changes:

- the ranking for a lost place: someone who has cleaned this home moves ahead of someone who has only cleaned for
  the customer elsewhere (`JobFacts.preferSameHome` in `lib/dispatch/eligibility.ts#rankCleaners`). It reorders the
  eligible; it never adds anyone hard eligibility left out;
- the answer window for a cover offer (`rules[0].offerMinutes`, pinned per request) and an exact expiry, with a
  wake-up at the deadline (`assignments.expireOne`) and the 5-minute sweep as the fallback;
- an ask limit (`lib/dispatch/coverRule.ts#askLimit`): different cleaners asked, where an offer that could not be
  sent does not count;
- what happens when Dispatch stops: a `dispatch.cover_alerted` event becomes a `cover_unresolved` notice to the
  owner naming each cleaner asked, when, and what came of it (`lib/notify/compose.ts#coverUnresolved`);
- after a verified acceptance: one Care task with the draft (`prepareCareUpdates`, once per request via
  `careUpdateAt`). Care sends nothing by itself; without Care on the plan the draft goes to a person.

**Pinning.** A coverage request copies the rule in force when the place is lost (`coverageRequests.rule`: revision,
window, asks, Care, answer time). A place being covered finishes under that revision even if a new one is published
or the answer time changes in Coverage & Escalations. Switching Workflows off stops the rule at once, pinned or not.

The ownership of every step is written down in `convex/lib/workflows/catalog.ts` and checked against the code by
`catalog.test.ts`.

## Draft, test, review, publish

All in `convex/workflows.ts`:

| Function | Who | What it does |
| --- | --- | --- |
| `callout` (query) | Any member with operations access | Live settings, the draft and its changes, the last Test run, revisions, notes, recent outcomes |
| `saveDraft`, `discardDraft` | Owner, Manager (full plan) | One draft per company; `expectedVersion` refuses a save over someone else's |
| `keepDraftOnLive` | Owner, Manager | When live changed since the draft started (stale), keeps the draft on top of today's live settings |
| `restoreRevision` | Owner, Manager | Starts a draft from an earlier revision; nothing goes live until tested and published |
| `testRun` | Owner, Manager | Runs every case on the saved draft (or on what is live), stores the result |
| `publish` | Owner only | Needs Workflows on, the reviewed draft version, a non-stale draft, a passing Test run of that exact draft and version, and a real change |
| `setEnabled`, `staffStatus` | Selestial staff admin | The per-company switch, with a reason, recorded as `workflow.enabled` / `workflow.disabled` |

Publishing writes the answer time through `dispatchOps.saveDispatchRules` (with its own history entry) only when it
changed, sets `companies.coverRule`, keeps a `workflowRevisions` row with the changes, note, author and the Test run
it passed, deletes the draft and records `workflow.published`.

## Test run

`lib/workflows/simulate.ts` walks fictional visits on a virtual clock with the functions the live sequence uses:
eligibility and ranking, the rule's deadlines and ask limit, the offer text, quiet hours and segment counting. It
reads and writes no record, sends, schedules, charges or calls a model, and shows links as `[secure link]`.

Cases (`lib/workflows/scenarios.ts`): Mia accepts (Oak Street), nobody answers, nobody eligible, late-night drop-out
in quiet hours, texting isn't ready, you assign someone yourself, the drop-out is reported twice, Priya answers too
late, drop-out days ahead. A case also fails when it breaks a rule: a cleaner asked twice, more cleaners asked than
allowed, an offer open past the visit's start, someone asked after the place was filled, Care asked more than once
or without confirmed cover, nobody asked and nobody alerted, or an ending the case does not expect.

`convex/workflowsOakStreet.test.ts` runs the same Oak Street visit through the real Convex functions (links,
offers, expiry, acceptance, Care task) and checks the simulator tells the same story: Priya at 4:00 PM, expiry and
Mia at 4:05 PM, verified coverage at 4:08 PM, then a Care draft for review.

## Data

| Table / field | Purpose | Export | Deletion |
| --- | --- | --- | --- |
| `workflowDrafts` | One editable draft per company and workflow | yes | yes |
| `workflowRevisions` | Every published revision, never edited | yes | yes |
| `workflowTestRuns` | Each Test run and its cases, apart from business analytics | yes | yes |
| `companies.coverRule`, `companies.workflows` | The live rule and the staff switch | with the company | cleared on the tombstone |
| `coverageRequests.rule`, `.careUpdateAt` | The pinned rule; Care prepared once | with the request | with the request |
| `assignments.windowMinutes` | The exact window an offer was given | with the assignment | with the assignment |

All new fields are optional and every table is new, so no migration runs. A company without the switch behaves
exactly as before.

## Running it

**Demo workspace.** In the staff console (Companies › pick the company › Selestial Workflows) an admin enters a
reason and chooses *Switch on*. The owner opens Dispatch › Playbook › Workflows, edits, saves, runs the test and
publishes.

**Shadow check without sending anything.** Before anything is switched on, the owner presses *Test what is live*
(today's behaviour), then drafts the change and presses *Test this draft*: the same cases on both, each step with
the time it happens and every text a person would get. Nothing is sent, scheduled or charged.

**Cut over one pilot company.** Switch on for that company only. Places lost before publishing finish as they
started; the next drop-out uses the published revision. Watch *Recent callouts* on the same screen.

**Stop.** Staff choose *Switch off* (with a reason): the rule, the exact expiry, the ask limit, the alert and the
Care draft stop at once, and Dispatch covers as it did before. The answer time the owner last published stays in
Dispatch's own settings (it is an ordinary Dispatch setting, also editable in Coverage & Escalations). Drafts and
revisions are kept. To undo a published change without stopping, the owner restores an earlier revision as a draft,
tests it and publishes it as a new revision; nothing already sent is retracted.

## Changes to existing behaviour found on the way

- **Fixed for every company:** when quiet hours held an offer text, `windowStillOpen` moved the offer's deadline but
  not its link's expiry, so the text was refused at 8 AM with "The link was closed before the text went out."
  `lib/dispatch/delivery.ts` now extends the offer link with the deadline.
- **Left as it was (no rule):** an offer held by quiet hours keeps Dispatch's 15-minute floor, and repeated holds
  can lengthen its window. Under a published rule the window is exact.

## Known limits

- "Has cleaned that home before" is a preference, not a requirement: when nobody who has cleaned the home is free,
  Dispatch asks the next best eligible cleaner rather than leave the visit uncovered. It counts accepted visits at
  the same property (`lib/dispatch/facts.ts#jobHistory`) and applies only to places lost under the rule; every other
  offer ranks by customer, as before.
- A place filled by hand gets no Care draft; a person who filled it is already handling it.
- The plan feature `advanced_workflows` (Expand only) is not read; who may publish workflows by plan is an open
  decision.
- Only this workflow exists. The shared catalog, other agents' templates, chat authoring and Activity mode are later
  phases (see the ledger).

## Tests

`convex/workflowsOakStreet.test.ts` (9), `convex/workflows.test.ts` (9), `convex/lib/workflows/simulate.test.ts`
(23), `convex/lib/workflows/catalog.test.ts` (5), `src/lib/app/dispatch-flows.test.ts` (11),
`src/components/app/agentic/playbooks.test.tsx` and the browser check *dispatch Workflows* in
`tests/interaction/run.mjs`.
