# Selestial Workflows: implementation ledger

A short record so a later session can resume accurately. Newest entry first.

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
