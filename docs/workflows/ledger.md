# Selestial Workflows: implementation ledger

A short record so a later session can resume accurately. Newest entry first.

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
