# Selestial Workflows: implementation ledger

A short record so a later session can resume accurately. Newest entry first.

## 23 December 2026, Phase 5 (last part): editing and skipping one reminder

- **Done:** in the Workflows hub's running records (`hub/running-row.tsx`), a person changes the words of one waiting
  reminder, or skips it, for quote follow-up and application reminders. See
  [10-all-workflows.md](10-all-workflows.md#editing-one-waiting-reminder).
  - Sales: `salesFollowUps.editWording` and `salesFollowUps.skip`; `salesFollowUps.personWording`.
  - Recruiter: `applications.skipReminder`; `applications.remindersSkipped`; `nextReminderAttempt`. Editing uses
    Recruiter's existing `recruiterFindings.saveDraft`.
  - These are a person acting by hand, so they stay open whichever path owns the record
    (`lib/workflows/ownership.ts`).
- **Fixed:** an applicant reminder a person edited ahead of time went in the standard words. The test fails without
  the fix.
- **Not done:** editing or skipping steps of Dispatch's cover, Care's updates or Retention's offers; retrying a failed
  step.

## 22 December 2026: the Workflows workspace, and workflows a company makes itself

- **Owner's choices:** broad workflows across all eight agents; AI may build and publish in one request; the Owner sets
  each person's permissions; Pause keeps its meaning, with Hold and Stop beside it; released to all eligible companies.
- **Done:** [16-workspace-build.md](16-workspace-build.md). The page and the editor, workflows run on the server,
  building by asking in every chat, Hold and Stop on the five built-in workflows, 15 ready templates, results by version.
- **Off by default:** nothing runs until staff switch a company on, or `WORKFLOWS_DEFAULT=on` is set. Nothing was deployed.
- **Merged with main at `3a125ee`** (results by revision, one-setting tests and the platform stop for the built-in
  workflows). Both are kept. What had to be joined:
  - `WORKFLOWS_STOPPED` also stops the workflows a company made itself, before a step and again before a message goes;
  - `companySwitchOn` is the company's own switch, so staff see it apart from the platform stop;
  - Results and one-setting tests follow the permissions the Owner set. Starting a test stays with the Owner;
  - stopping return offers kept no record of which side of a test a customer was on. It does now.
- **Fixed on the way, found by the new tests:**
  - a workflow that handed a business to Sales ended itself before its own next step;
  - a client's reply or opt-out ended a waiting workflow only at its next look. It now ends at once;
  - the review before publishing didn't say that finding cover texts cleaners, or that those texts cost money.
- **Tests, on stand-ins for every provider:**
  - Full vitest on the merged code, in four shards: 717 files passed and 2 skipped; 6,377 tests passed and 25 skipped.
  - Browser checks: 106 of 106 (14 for the new page and editor). They run the real screens without signing in.
  - Lint: 0 errors, 15 warnings. Both typechecks pass. The production build passes.
- **Next:** one test company with a test phone and mailbox, and the Recruiter reminder once for real. It sends, so it needs
  the Owner's go-ahead.

## 21 December 2026, Phase 6 (part 3): stopping a test from chat

- **Choice:** chat can stop a running test; starting and promoting stay Owner-only buttons. This was my
  recommendation, taken when the user said "continue".
- **Done:** `stop_test_<workflow>` for all five workflows (`lib/actions/workflows.ts`), approved from its exact
  preview, Manager or Owner. `read_workflow` shows `oneSettingTest`. `workflowsTests.ts` exports `runningTestOf` and
  `stopTest`, which the screen's `stop` now uses too. Docs: [15-one-setting-tests.md](15-one-setting-tests.md#from-chat).
- **Tests:** one new test in `workflowsChat.test.ts`; `chatToolCoverage.test.ts` classifies the five new tools.
- **Not done:** per record, editing an unsent message and skipping an optional step.

## 15 December 2026, Phase 6 (part 2): one-setting tests

- **Owner's choice:** one setting at a time, records split half and half, each record keeps its side, a guardrail,
  and the Owner promotes the winner as a draft.
- **Done:** [15-one-setting-tests.md](15-one-setting-tests.md).
  - `workflowsTests.ts`: `start` (Owner only), `stop`, `promote` and `state`, plus a daily `guard` cron.
  - `lib/workflows/tests.ts`: stable assignment. All five pin sites now carry `test: { id, arm }`.
  - `measureTest`: results per side and the guardrail.
  - A "Test one change" panel on all five workflow screens. The staff diagnostics show a running test.
- **Fixed along the way:**
  - The return offers reader counted a case waiting on its own offer's approval as "came to a person". It is now
    "still running".
  - The first assignment hash (plain FNV-1a) split every test the same way. The new test caught it before commit;
    the hash now uses MurmurHash3's finalizer.
- **Not done:** starting, stopping or promoting a test from chat. Also, per record, editing an unsent message and
  skipping an optional step.
- **Off by default:** a test needs Workflows switched on, a published revision, and the Owner's start.
- **Tests:**
  - New: `tests.test.ts` (2), `measure.test.ts` (+2), the one-setting test in `workflowsRetention.test.ts`, and two
    harness checks.
  - Updated: the export, deletion and tombstone classifications now cover `workflowTests`. The screens fixture was
    regenerated.
  - Full vitest: 5,475 tests passed, 25 skipped. Lint: 0 errors, 14 warnings. Both typechecks and the build pass.
    Harness: 88 of 88.

## 15 December 2026, Phase 6 (part 1): results by revision, platform stop, diagnostics, rollback rehearsal

- **Base:** `38701e9` on main. Branch `claude/gracious-lovelace-69pl73`.
- **Done:** [14-results-and-rollout.md](14-results-and-rollout.md).
  - Results by revision: `lib/workflows/measure.ts` (pure) and `workflowsResults.results`, with one reader per
    workflow. A **Results** panel is on all five workflow screens for Owners and Managers. Rates are withheld below
    20 judged starts. A comparison of two revisions gives a 95% interval and never claims a cause.
  - Platform stop: the deployment setting `WORKFLOWS_STOPPED=on`, read by `workflowsOn`. It stops every company's
    published workflows without changing their switches.
  - Staff diagnostics: `workflowsStaff.diagnostics`. The staff console lists each workflow, why it does or doesn't
    run, the live revision, the draft, the last Test run and what is running, plus a banner when the platform stop
    is on.
  - Rollback rehearsal test: restore 1 is published as 3, work under 2 stays on 2, and the platform stop halts and
    lifts.
  - Runbook: demo, shadow (the Test run), pilot cut-over, stop, rollback, migration.
- **Not done:**
  - Controlled tests (stable assignment, guardrails, promotion with the Owner's approval). The owner needs to
    decide their scope.
  - Per record, editing an unsent message and skipping an optional step.
- **Off by default:** unchanged. Nothing runs until staff switch a company on and its Owner publishes.
- **Tests:**
  - New: `measure.test.ts` (4), results checks in `workflowsRetention.test.ts`, the rollback rehearsal in
    `workflowsOakStreet.test.ts`, and the harness check "workflow Results". The screens fixture was regenerated
    with the Results answer.
  - Full vitest: 637 files passed, 2 skipped; 5,470 tests passed, 25 skipped.
  - Lint: 0 errors, 14 warnings. Both typechecks pass.

## 15 December 2026, Phase 5 (part 5): Retention's return offers on the canvas

- **Owner's choice:** Retention drafts each return offer for approval, with an optional single follow-up.
- **Done:** [13-return-offers.md](13-return-offers.md).
  - "Invite former customers back" in Retention's Playbook → Workflows, on the canvas. It compiles to
    `companies.returnOfferRule` `{ afterDays, perWeek, followUpDays }`.
  - A daily `return_offers` run prepares offers for eligible former customers, oldest first, within the weekly
    limit. Each case is pinned (`retentionCases.returnOfferRule`).
  - Every offer and the follow-up go to Approvals whatever the permission says. A reply stops the follow-up and
    brings the case to a person.
  - Eligibility, the never-offered check and the hold over an open concern are unchanged.
  - Also added: a Test run with 7 fictional cases, the chat tool `draft_return_offers`, and All workflows rows
    with Take over and Hand back. Retention is no longer listed as Playbook-only.
  - Builder canvas: the canvas grows with long workflows and opens at a readable zoom (`a834ad1`). A step with two
    ways forward now puts each way over the side its next step is on, so the joins don't cross.
- **Off by default:** nothing is prepared until staff turn on Workflows and the Owner publishes.
- **Tests:**
  - New: `workflowsRetention.test.ts` (5), a catalog contract, builder (2), return-offer-flow (2), and three harness
    checks.
  - Updated, without weakening: the chat and quote follow-up workflow lists, the notWorkflowsYet wording, and the
    screens fixture (Retention's answer added).
  - Full vitest: 545 files passed, 2 skipped; 4,748 tests passed, 25 skipped. Lint: 0 errors, 16 warnings.
    Typecheck and build pass. Harness: 62 of 62.
- **Next:** per record, editing an unsent message and skipping an optional step. Then Phase 6.

## 14 December 2026, Phase 5 (part 4): Customer Care's complaint workflow on the canvas

- **Owner's choice:** the palette has only real steps, with no "Coming soon" items. Care's complaint workflow comes
  first, then Retention's.
- **Done:** [12-complaint-handling.md](12-complaint-handling.md).
  - "Handle a client's complaint" in Care Setup → Workflows, on the canvas. It compiles to
    `companies.complaintRule` `{ waits, seriousHours }`.
  - Each request is pinned to its revision (`careRequests.complaintRule`, `complaintCheckIns`). After the last
    check-in's wait, the request comes to the Owner.
  - Care's wording, the never-said list and permissions are unchanged. So are Retention's review and the hold on
    return offers.
  - Also added: a Test run with 7 fictional cases, the chat tool `draft_complaint_handling`, and All workflows rows
    with Take over and Hand back.
  - `complaintPinValidator` and `CARE_DEFAULTS` moved into their own modules so the screen doesn't load Care's
    server schema.
- **Off by default:** nothing is pinned until staff turn on Workflows and the Owner publishes.
- **Tests:**
  - New: `workflowsCare.test.ts` (4), `complaintSim.test.ts` (6), a catalog test, builder (2), complaint-flow (2),
    and three harness checks.
  - Updated, without weakening: the chat and quote follow-up lists, and the screens fixture, which was regenerated
    and had been stale.
  - Full vitest: 542 files passed, 2 skipped. 4,737 tests passed and 25 skipped.
  - Two `companyDeletion.test.ts` tests hit the 5-second timeout under full-suite load. The file passes on its own
    (10 of 10).
  - Lint: 0 errors, 16 warnings. Typecheck and build pass. Harness: 59 of 59.
- **Next:** Retention's return-offer workflow. Then, per record, editing an unsent message and skipping an optional
  step. Then Phase 6.

## 14 December 2026, Phase 5 (part 3): the builder redone around a drag-and-drop canvas

- **The owner's request:** the builder should act as drag and drop, with palette items (Actions, Comms and so on)
  holding the essential actions relevant to each agent.
- **Done:** [11-builder-canvas.md](11-builder-canvas.md).
  - The three Workflows sections edit on a canvas in place of the form. Each has a palette per agent (Triggers,
    Actions, Comms, Timing, Endings), drop-to-insert, join by dragging, Delete, and Tidy up.
  - Beside the canvas, the selected step's settings, including where each way forward leads.
  - An Outline of the same steps, for phones, keyboards and screen readers.
  - Each drawing compiles to the settings the agent already runs. What it can't run is listed in words and blocks
    saving.
- **Off by default:** unchanged. The builder only edits a draft's settings; nothing new runs.
- **Not done:** step positions aren't saved; the canvas lays the steps out again on the next visit.
- **Tests:**
  - `src/lib/app/builder/builder.test.ts` (8).
  - Three new harness checks, one dragging from the palette and one on a phone.
  - The three existing Workflows checks now edit through the Outline and send the same drafts.
  - Full vitest: 540 files passed, 2 skipped; 4,724 tests passed, 25 skipped.
  - Lint: 0 errors and the same 16 warnings.
  - Typecheck and build pass. Harness: 56 of 56.

## 13 December 2026, Phase 5 (part 2): All workflows, and per-record intervention

- **Done:** [10-all-workflows.md](10-all-workflows.md).
  - `/app/agents/workflows`, backed by `workflowsActivity.overview`. It lists every workflow's state and the work
    under way, and links to each Playbook.
  - A Running now list per workflow, with each record's own control: take over or hand back a visit or an
    application, and cancel a quote reminder. These are the existing domain mutations, which recheck themselves.
  - The agents without workflows are listed with what their Playbook governs.
  - Each Workflows section links to the page from its work-under-way line.
- **Off by default:** unchanged. The page only reads, and its controls are the agents' existing ones.
- **Tests:** three new Convex tests (see the doc) and three new harness checks, one on a phone. Full vitest: 539
  files passed, 2 skipped; 4,716 tests passed, 25 skipped. Lint: 0 errors, 16 warnings (baseline). Typecheck, build
  and the harness (53 of 53) pass.
- **Next in Phase 5:** workflows for Care and Retention; editing an unsent message and skipping an optional step
  per record.

## 13 December 2026, Phase 5 (part 1): a complaint holds a return offer through resolution

- **Done:** [09-cross-agent.md](09-cross-agent.md).
  - `openConcernsFor` counts both open Retention cases and complaints Care is still handling. It is checked when an
    offer is prepared, submitted and sent.
  - A held offer goes back to *proposed*, so after resolution the same offer is submitted again. Before, it was
    blocked and then dead for 90 days.
- **Demonstration:** `retentionComplaintHold.test.ts` runs from complaint to resolution to a single send. It fails
  without the Care check. The test has a 20-second limit, the repository's convention for a long journey.
- **Next in Phase 5:**
  - workflows for the other agents, starting with Care and Retention;
  - one place to find every workflow;
  - per-record intervention;
  - the mobile view of running work.

## 13 December 2026: the price of AI-written follow-ups

- **The owner's decision:** "you set the price for AI written follow-ups". The price is 1 credit per
  `follow_up_draft`, matching `hiring_reply_draft` and `prospector_message_draft`.
- **Done:**
  - A new production card, `2026-12w`: `2026-12r` with this one change.
  - The proposed `2026-12p` carries the same rate.
  - `lib/billing/followUpRate.test.ts` checks both cards.
  - The quote test that charges for AI's line now runs on `2026-12w` and records the card and 1 credit.
- **Rollout:** the price applies once `BILLING_RATE_CARD` is `2026-12w`, a deployment setting this branch doesn't
  change.
- The open decision about this price, recorded earlier in this ledger, is settled.

## 13 December 2026, Phase 4 (part 1): running work, and agents run the whole builder

- **The owner's decisions:**
  - Pausing hands new work back to the Playbook.
  - Agents can pause, resume and delete a workflow.
  - "Agents should have complete control over the workflow builder and be able to build for users."
- **Done:** [08-running-work.md](08-running-work.md).
  - Pause, resume and delete on the store and on each workflow module, alongside its publish.
  - `companies.pausedWorkflows`. The rule readers send new work to the Playbook while a workflow is paused, and
    pinned work keeps its revision.
  - The `RunningControls` panel on the three Workflows sections.
  - Twelve agent tools: `publish_`, `pause_`, `resume_` and `delete_` for each of the three workflows. Each is a
    live action approved from its exact preview, gated by the workflow's agent and its configure permission.
- **How this meets the brief:** the brief requires publication through a control bound to the reviewed revision.
  The chat approval card is that control: it re-runs the preview, checks it is unchanged, and then carries the
  action out as the approving person. Publishing still needs a passing Test run of exactly the draft, and the
  rollout switch.
- **Off by default:** unchanged.
- **Tests:**
  - `workflowsChat.test.ts`: 8, 1 new, the full lifecycle.
  - `lib/workflows/pause.test.ts`: 2, new.
  - The workflow, agents and playbook-screen suites: 25 files, 240 tests.
  - The new harness check ("sales Workflows, running"), with `INTERACTION_ONLY` added to run one check.
- **Also done:**
  - **Work under way.** The screen and every control's preview show the work under way on a published
    revision before anyone pauses, deletes or publishes (brief: "Show active-run impact before pausing").
  - **Zero external effects.** `workflowsNoEffects.test.ts` reads every table and the scheduler. Testing
    every workflow, AI wording included, writes only the drafts, their Test runs and "draft saved" history
    notes.
  - **Cutover.** Work started before the first publish stays on the Playbook (`pause.test.ts`).
  - **Deletion.** A company deletion clears `pausedWorkflows`.
  - The rollback rehearsal (the staff switch off) is documented in 08.
- **Checks at commit:** full vitest 4,710 passed, 25 skipped, 0 failed; tsc for both projects; lint at baseline
  (0 errors, 16 warnings); build exit 0; interaction harness 50 of 50.
- **Scenario library:** callout 9 cases, quote follow-up 9, application reminders 10. Together they cover the
  brief's cases: nobody answers, nobody eligible, quiet hours, an invalid sender, manual assignment, a duplicate
  wake, a late answer, an opt-out, a takeover and a closed role.
- **Not built in Phase 4:**
  - stepping through a Test run one step at a time;
  - comparing the draft's run with what is live, side by side;
  - pausing or cancelling one record's run (that is Phase 5's per-record intervention).

## 13 December 2026, Phase 3: Workflows from chat (on top of `868679b`)

- **Branch:** PR #310 merged into `main` as `b0ddd26` at Phase 1. The Phase 2 work after the merge was rebuilt on
  `main` as `570a46e` (Sales and Recruiter workflows) and `868679b` (the designer). It is on
  `claude/workflows-designer-17971204493139`, pull request #314. Phase 3 continues there.
- **Done:** [07-chat-authoring.md](07-chat-authoring.md).
  - `read_workflow`, the scoped `draft_callout_cover`, `draft_quote_follow_up` and `draft_application_reminders`
    edits, and `explain_sales_follow_up` (`convex/lib/actions/workflows.ts`).
  - One `WorkflowAuthoring` entry per workflow beside its screen functions (`convex/lib/workflows/authoring.ts`).
  - All of it reaches Company Chat, the Dispatch, Sales and Recruiter chats and configuration plans through the
    shared adapters.
  - An edit names the draft version it read. A draft saved in between is never overwritten. Unnamed settings and
    earlier edits are kept. The workflow's own checks run, the free Test run follows, and the answer shows:
    - this edit and the whole change from live;
    - the changed steps with their owners and permissions;
    - who the workflow can message;
    - hand-offs, costs and who approves.
  - There is no publish tool. The screens say "from chat" on a chat draft.
  - The contract gains `reaches` (who each workflow can message).
- **Retention:** a return offer waiting for approval is now held at sending if the customer has an open concern
  (`lib/retention/actions.ts#carryOut`). Before, only preparing checked it, so approving the offer after a complaint
  sent it. The new test fails without the check.
- **The brief's four requests:** demonstrated in `convex/workflowsChat.test.ts` with the mock model. This includes
  the second edit that keeps the first, and "no evidence" for a customer with no follow-ups.
- **Off by default:** unchanged. A chat draft changes nothing live. No company is switched on, nothing was deployed,
  and no paid model was called.
- **Tests:**
  - `workflowsChat.test.ts`: 7, new.
  - `retentionAgent.test.ts`: 42, 1 new.
  - `npm run lint`: 0 errors, 16 warnings, none in files this work touches.
  - `tsc --noEmit` for the site and for `convex/`.
  - `npx vitest run`: 537 files; 4,730 tests, 4,704 passed and 25 skipped.
    - The one failure was the new Retention test counting an email the test before it sent. It now counts only
      emails sent after the approval: 42 of 42 pass, and the test still fails without the hold.
  - `npm run build` with `CONVEX_DEPLOY_KEY` unset (site only).
  - `node tests/interaction/run.mjs`: 49 of 49.
- **Phases:** Phase 3 done, except pausing and resuming a single workflow, which needs the owner's decision.
  Phases 4 to 6 not started.
- **Owner's decisions for Phase 4 (asked after Phase 3):**
  - **Pausing one workflow means "back to Playbook".** New work follows the agent's own Playbook as if nothing
    were published. Work already started finishes on the version it started with. Resuming brings the published
    revision back for new work.
  - **Agents can pause, resume and delete a workflow** (the owner's correction of an earlier reading). This works
    from the agents' chats and from the Playbook's Workflows section. The Playbook is how people reach the workflow
    builder.
    - Plan for Phase 4:
      - Each of these runs through the shared action contract, gated by the agent's catalog permission and the
        person's role.
      - Resume brings back only a revision that was already published and approved.
      - Delete ends the workflow, which falls back to the Playbook. Its revision history is kept, so it can be
        restored.
      - Publishing a new draft still needs the Owner's control, bound to the reviewed revision.
- **Open decision:** a credit price for `follow_up_draft`.

## 12 December 2026, Phase 2: the communication designer (on top of `4f14fab`; rebuilt on `main` as `868679b`, see above)

- **Owner's decisions (asked in this session):** edited wording is **part of the workflow** (drafted, tested,
  reviewed, published and pinned with it; the agent's standard wording stays the default; publishing Recruiter's
  wording also updates Recruiter's reminder template), and the **AI writing modes are built too** ("Personalize this
  template", "Write from instructions"), through the existing model path, metered as `follow_up_draft`, with
  protected facts and the words shown before any required approval.
- **Done:** [06-communication-designer.md](06-communication-designer.md). The message inspector (opened from the
  message's step in the list or map), the four writing modes, the merge-field picker with fallbacks, email and text
  previews with fictional examples and segment counts (no in-app preview: neither message goes in-app), a record preview that sends nothing, and the
  same checks in the browser and on save (`convex/lib/workflows/messageDesign.ts`). Wired for Recruiter's application
  reminder and Sales' quote reminder: pinned per sequence, back to the standard words when Workflows are switched
  off, the Test run showing labeled AI fixtures and counting `aiWrites`. AI writing: `messageWriter.ts`,
  `convex/workflowWriting.ts` (Recruiter: the sweep starts it; Sales: the due reminder's run writes, then `apply`
  prepares the reminder and settles the charge in one transaction). AI's words pass code checks (no figures, links,
  promises, pressure or hiring decisions that weren't approved) or are not used and not charged; the fallback words
  go and the reason is kept.
- **Billing:** `follow_up_draft` is now marked available on the rate cards; its credit price stays `null` on every
  production card, so `pricing()` answers *not approved* and AI writing doesn't run in production. The screens and the
  review say so. **Open decision for the owner: approve a credit price for `follow_up_draft`.**
- **Off by default:** unchanged. No company is switched on; nothing was deployed; no paid model call was made (tests
  use the mock writer).
- **Tests:** `messageDesign.test.ts` (8, new); `workflowsQuoteFollowUp.test.ts` (9, 5 new: own words pinned across a
  revision and back to standard when switched off, an AI line charged once with no name, phone, price or link in the
  model input, failing words neither used nor charged, Test run fixtures with no executions, the record preview);
  `workflowsApplicationReminders.test.ts` (11). `npm run lint` (0 errors, 16 warnings, none in files this work
  touches); `tsc --noEmit` for the site and for `convex/`; `npx vitest run` (536 files: 533 passed, 2 skipped, 1
  failed; 4,722 tests: 4,696 passed, 25 skipped, 1 failed). The failure is the first test of `billing.test.ts`
  timing out at 5 seconds while `tsc` ran beside it: the same convex-test cold import as `dispatchFlow.test.ts`
  below (4.4 seconds alone); the file passes alone, 52 of 52. No timeout was raised. `npm run build` with
  `CONVEX_DEPLOY_KEY` unset (site only); `node tests/interaction/run.mjs` (49 of 49; the *sales Workflows* and
  *recruiter Workflows* checks now drive the designer: a typed price and a missing `{link}` refused, the field
  picker, AI modes saying they aren't set up, and what the save sends).
- **Phases:** Phase 2 is done: the Sales and Recruiter workflows, the suppression demonstration and the communication
  designer. Phases 3 to 6 not started.
- **Blockers:** none.

## 12 December 2026, Phase 2: Sales and Recruiter workflows (on top of `eb7ff5f`)

- **Owner's decision (asked in this session):** built-in workflow templates are on **every plan that includes the
  agent**, the Recruiter-only plan included for Recruiter. Expand's `advanced_workflows` is kept for custom workflows,
  which are not built. *This settles the open plan question of the earlier entries.*
- **Done:** the shared draft/test/publish store (`convex/lib/workflows/store.ts`, used by Dispatch, Sales and
  Recruiter); **Sales › Follow up a sent quote** ([04-quote-follow-up.md](04-quote-follow-up.md)) and **Recruiter ›
  Remind applicants to finish** ([05-application-reminders.md](05-application-reminders.md)), each with its
  contract in `catalog.ts`, simulator, real-path test, map, Workflows section, review and revisions. Both compile
  into one setting the agent already reads (`companies.quoteRule`, `companies.applicationReminderRule`) and pin each
  sequence to the revision it started under. The Playbooks say when a published rule is in force.
- **Suppression shown through the real functions:** a customer's Saturday reply stops the quote reminder pending for
  Monday (`workflowsQuoteFollowUp.test.ts`); an applicant finishing on Sunday stops the reminder queued for Monday's
  sending hours, refused at the last safe point with "The application was already submitted."
  (`workflowsApplicationReminders.test.ts`). The Test run shows both.
- **Off by default:** unchanged. No company is switched on; nothing was deployed.
- **Tests:** `npm run lint` (0 errors, the same 18 warnings, none in files this work touches); `tsc --noEmit` for the
  site and for `convex/`; `npx vitest run` (520 files and 4,609 tests passed, 2 files and 25 tests skipped; the one
  failure, `areas.test.ts`, asked for `workflowsRecruiter` in the area catalog, added and passing since); the
  Recruiter suites (16 files, 249 tests) unchanged and passing; `npm run build` with `CONVEX_DEPLOY_KEY` unset (site
  only); `node tests/interaction/run.mjs` (49 of 49, 2 new: *sales Workflows*, *recruiter Workflows*).
- **Phases:** Phase 2's Sales and Recruiter workflows and the suppression demonstration are done. Still open in
  Phase 2: the communication designer (message inspector, writing modes, merge-field picker, record preview). The
  owner decided (this session) that edited wording is **part of the workflow** (drafted, tested, published and
  pinned with it; publishing also updates Recruiter's own reminder template) and that the two **AI writing modes are
  built too**, not only exact words. Phases 3 to 6 not started.
- **Blockers:** none.

## 12 December 2026, same home first (on top of `e0f7648`)

- **Done:** the brief's "prefer someone who has worked at the property". Under a published callout rule, a lost
  place asks the customer's usual cleaner, then whoever has cleaned this property, then whoever has cleaned for the
  customer elsewhere, then Dispatch's usual ranking (`lib/dispatch/eligibility.ts#rankCleaners`, counts from
  `lib/dispatch/facts.ts#jobHistory`). A preference only: hard eligibility is never bent, and with nobody from the
  home free the next eligible cleaner is asked. Companies without a rule rank exactly as before. The Test run and
  the map's "Find who can take it" step say the same.
- **Tests:** `eligibility.test.ts` (new case: order with and without the rule, a busy same-home cleaner is still
  left out, the usual cleaner still first); `dispatch-flows.test.ts` (new case); the dispatch, workflow and Oak
  Street suites; `tsc --noEmit` for both projects; ESLint on the changed files; `npx vitest run` (514 files and
  4,571 tests passed, 2 files and 25 tests skipped, 1 failed: below).
- **Baseline, not a regression:** on this 4-core machine the first test of `dispatchFlow.test.ts` takes 5.8 to 6.0
  seconds at the PR's base (`4a17aa6`) and 6.2 to 6.4 here, against vitest's 5-second default, so it can time out;
  `dispatch.test.ts` sometimes does the same beside other heavy files. The time is convex-test importing the Convex
  modules on the file's first call (`tests/harness.ts` passes a lazy `import.meta.glob`); the other 13 tests take
  about 100 ms each. CI passed on `e0f7648`. Left as it is: no timeout was raised.
- **Open decisions:** whether publishing workflows needs the Expand plan (`PLAN_FEATURES.advanced_workflows`).
- **Blockers:** none.

## 12 December 2026, Phase 1: callout cover, end to end (on top of `7b51992`)

- **Owner's decisions (asked in this session):** rollout is a **staff switch per company** (owners can draft and
  test; only a switched-on company can publish or run a rule); a drop-out earlier than the window is **offered like
  any open visit**; work stays on **PR #310**.
- **Done:** the audit ([02-capability-map.md](02-capability-map.md)); the shared contract
  (`convex/lib/workflows/catalog.ts`, checked by `catalog.test.ts`); and "Cover a cleaner callout" through real
  persistence, the Test run, owner review and publish, revisions and restore, the staff switch, live behaviour in
  `coverJob` and the Playbook screen ([03-callout-cover.md](03-callout-cover.md)). The Oak Street scenario runs
  through the real Convex functions, including a duplicate drop-out and a late acceptance
  (`convex/workflowsOakStreet.test.ts`), and matches the simulator.
- **Off by default:** nothing changes for a company until Selestial staff switch Workflows on for it
  (`companies.workflows`). No company is switched on; nothing was deployed.
- **Fixed on the way (all companies):** a quiet-hours offer text was refused at 8 AM because the link expired at the
  old deadline. Offer links now move with the deadline.
- **Tests:** `npm run lint` (0 errors, 18 warnings, none in files this work touches); `tsc --noEmit` for the site
  and for `convex/`; `npx vitest run` (515 files and 4,570 tests passed; 2 files and 25 tests skipped, the existing env-gated evals); `npm run build` with `CONVEX_DEPLOY_KEY` unset
  (site only); `node tests/interaction/run.mjs` (47 of 47, 1 new) with `PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium`
  because this machine's Playwright expects a different headless build. Signed-in journeys (`tests/e2e`) were not
  run here.
- **Phases:** Phase 1 complete for Dispatch's first workflow. Not started: a general step catalog and graph editor
  (Phase 1 contract covers one workflow), the communication designer and Sales and Recruiter templates (Phase 2),
  chat authoring (3), Activity mode, per-run intervention and legacy cutover beyond this rule (4 and 5), outcome
  measurement and experiments (6).
- **Open decisions:** whether publishing workflows needs the Expand plan (`PLAN_FEATURES.advanced_workflows`,
  `built: false`); whether "has cleaned that home before" should be a requirement rather than a preference (ranking
  is by customer, not property). *Settled in the next entry: a preference, by property.*
- **Blockers:** none.

## 12 December 2026, AI Elements map

- **Decision:** the owner chose AI Elements for the visual builder. Recorded in
  [00-visual-builder-evaluation.md](00-visual-builder-evaluation.md).
- **Done:** a list-or-map view of one workflow definition, shipped for Dispatch's cover sequence in the Dispatch
  Playbook (Coverage & Escalations). Read-only; it describes what `coverJob` already does and runs nothing new. See
  [01-workflow-map.md](01-workflow-map.md).
- **Dependencies added:** `@xyflow/react` 13.1.0 and `@dagrejs/dagre` 3.1.5, both exact and MIT. AI Elements'
  canvas, node, edge and controls copied into `src/components/ai-elements` (Apache-2.0, licence kept).
- **Tests:** `npm run lint` (0 errors; 18 warnings, all in files this change does not touch), `npm run typecheck`,
  `npx vitest run` (511 files and 4,519 tests passed; 2 files and 25 tests skipped, the existing env-gated evals and
  dry runs), `npm run build` (no backend, deploys nothing), and `node tests/interaction/run.mjs` (46 of 46 in
  Chromium, 2 of them new). The signed-in browser journeys (`tests/e2e`) were not run here; CI runs them.
- **Phases:** Phase 1 is still open: the capability map, the shared action catalog, persistence of definitions,
  test runs and the Oak Street scenario have not started. No execution was added, so there is nothing to flag off.
- **Blockers:** none.

## 12 December 2026, base revision `4a17aa6`

- **Branch:** `claude/gracious-lovelace-69pl73`.
- **Done:** visual builder and engine evaluation, see
  [00-visual-builder-evaluation.md](00-visual-builder-evaluation.md). Recommendation: React Flow (`@xyflow/react`)
  plus dagre for an expanded, lazy-loaded canvas; the existing `WorkflowSteps` list stays the default view; our own
  transition function on the existing Convex scheduler as the engine.
- **Phases:** none of the six implementation phases is complete. Phase 1 (audit, capability map, Dispatch callout
  slice) has not started beyond this evaluation.
- **Tests:** none run. This entry changed documentation only. The baseline (lint, typecheck, vitest, build) has not
  been captured: `node_modules` was not installed in this session.
- **Dependencies added:** none.
- **Open decisions:** approve adding `@xyflow/react` and `@dagrejs/dagre` after the one-day spike described in the
  evaluation.
- **Blockers:** none.
