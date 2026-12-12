# Selestial Workflows: implementation ledger

A short record so a later session can resume accurately. Newest entry first.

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
