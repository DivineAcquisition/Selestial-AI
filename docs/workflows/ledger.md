# Selestial Workflows: implementation ledger

A short record so a later session can resume accurately. Newest entry first.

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
  is by customer, not property).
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
