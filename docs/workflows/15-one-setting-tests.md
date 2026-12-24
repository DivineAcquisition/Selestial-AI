# One-setting tests

On every workflow screen, below **Results**, is a panel called **Test one change**. It is for Owners and Managers.
The Owner can take a tested draft that changes one setting and run it on half of new records. The other half
follow what is live. This takes the place of publishing the draft. Nothing live is rewritten. The change goes live
only if the Owner makes it the draft and then publishes that draft.

Code:
- `convex/workflowsTests.ts`: `state`, `start`, `stop`, `promote`, and the daily `guard`.
- `convex/lib/workflows/tests.ts`: assignment.
- `convex/lib/workflows/measure.ts#measureTest`: results.

## Life of a test

1. **Ready.** A draft is ready to test when all of these hold:
   - Workflows are on.
   - A revision is live, and the workflow is not paused.
   - No test is running on it.
   - The draft is up to date with live.
   - The draft changes exactly one setting, and that setting can be tested.
   - The draft's latest Test run passed.

   Otherwise, the panel says which of these is missing.
2. **Start.** Only the Owner can start a test. Starting is bound to the draft version they reviewed, its passing Test
   run, and the live revision they saw. These are the same checks as publishing (`store.publishable`).
   - Starting approves no message. Everything the workflow waits on a person for still waits.
   - What is live and the draft both stay as they were.
3. **Assignment.** Each new record is assigned a side when it is pinned:
   - "a" follows live; "b" follows live with the one setting changed.
   - The side comes from a stable hash of the test and the record (FNV-1a with MurmurHash3's finalizer), so the
     split is half and half. The finalizer matters: plain FNV-1a's lowest bit would split every test the same way.
   - The side is pinned with the rule (`test: { id, arm }` on the pin). A record is pinned once, so it is in one
     test, on one side, for good.
   - With no test running, records are pinned exactly as before.
4. **Stop.** Whoever may pause, hold and stop workflows can stop a test at any time (an Owner or Manager, unless the Owner
   chose otherwise). New records then follow live. Records already on a
   side finish on it.
5. **Ending by itself.** A daily job (`workflowsTests.guard`, 09:43 UTC) ends a test when any of these happen:
   - A new revision is published, the workflow is deleted, or Workflows are switched off.
   - It reaches 60 days (`MAX_DAYS`).
   - Its **guardrail** trips. Once each side has 20 finished starts, it trips when either of these is clear at 95%:
     - the change does worse on the workflow's outcome;
     - more of the change's records stop early (opt-outs, declines, cancellations).
6. **Promote.** Only the Owner can do this, with **Make the change the draft**:
   - The tested settings become the draft, bound to the draft version they had open.
   - A running test ends.
   - Nothing goes live until they test and publish that draft.
   - It is refused if a newer revision is live than the one the test ran against.

## What can be tested

A setting can be tested only if it acts on one record at a time. A setting that decides who is in at all, or that
limits the whole company, would make the two sides different groups.

| Workflow | Testable | Not testable |
| --- | --- | --- |
| Callout cover | Answer window, when the cover steps apply, attempts, Care's update | none |
| Quote follow-up | Reminders, reminder wording | Which quotes: it decides which quotes follow the workflow at all |
| Application reminders | Reminder times, reminder wording | none |
| Complaint handling | Updates to the client, serious concerns | none |
| Return offers | Follow-up | Who is invited (it decides eligibility before a side could be given); how many a week (one company-wide limit) |

## Results

Each side is counted as Results counts a revision ([14-results-and-rollout.md](14-results-and-rollout.md)), using
only the records pinned to the test.
- Below 20 finished starts on either side, the counts are shown and nothing is compared.
- Because records were split at random while both sides ran, a clear difference is put down to the change, within
  its interval. An unclear one is called unclear.

## Records

- `workflowTests` (table): the test, its one change in words, the draft's whole settings, its draft version and Test
  run, who started and ended it, why it ended, the guardrail's words, and whether it was promoted.
- `companies.workflowTests`: the tests running now, as `{ key, testId, revision, rule }`. Here `rule` is the "b"
  side's rule, as JSON in the shape of that workflow's company rule. Only `workflowsTests.ts` writes it.
- Events: `workflow.test_started`, `workflow.test_ended`.

## Tests

| Test | What it checks |
| --- | --- |
| `lib/workflows/tests.test.ts` | The same side every time, about half and half, a different split per test; side "b" replaces the rule whole; no test without a key or on another revision |
| `lib/workflows/measure.test.ts` | Only the test's own records counted, per side; nothing said under the sample size; a clear difference; the guardrail on outcome and on stopping early |
| `workflowsRetention.test.ts` | End to end: what can't be tested; Owner-only start bound to the revision; the customer pinned to a side with that side's follow-up; a Manager's stop; Owner-only promotion to the draft with nothing published; the guard ending a test when a new revision is published |
| Harness, "workflow tests" | Start only after the confirmation, sent once with the draft version and revision; a running test's two sides; Stop and Make the draft sent as asked |

## From chat

Agents can draft the change from chat, as before, and can **stop** a running test: `stop_test_<workflow>` (for
example `stop_test_quote_follow_up`), for an Owner or Manager, entitled to the workflow's own agent.

- `read_workflow` with a workflow names the running test as `oneSettingTest`, with the `testId` stopping needs.
- The stop waits on the chat approval card and is carried out only from its exact preview, bound to that test. A
  different or ended test is refused with the reason; nothing in a model's reply counts as approval.
- It calls the same path as the Stop button (`workflowsTests.stopTest`): new work follows what is live, work already on
  a side finishes on it, the results are kept, nothing is published and the change doesn't become the draft.

Starting a test and making its change the draft are **not** chat tools. They stay signed-in Owner buttons in the
Workflows section, like publishing from the screen, because each one commits the company to a change.

Tested in `workflowsChat.test.ts` ("stops a one-setting test from chat …").
