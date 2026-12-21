# 09 · Release and rollback

Nothing in this work changes a price, a rate card in force, an entitlement, a subscription, live routing or a public page. Every new behavior is off.

## Release order

| Step | What | Who decides | Rollback |
| --- | --- | --- | --- |
| 1 | Deploy (no behavior change: cost recording is more accurate) | engineering | revert the deploy |
| 2 | Governor observes for a month: the default since December 16, 2026, with no variable set (the production key could not be read to set it) | done in code | `COST_GOVERNOR=off` |
| 3 | Read real `aiUsage` months in Staff › Platform economics; replace ASSUMED shapes in `simulatorAssumptions.ts`; regenerate 06 | engineering | n/a |
| 4 | `AGENT_SWEEP_PRECHECK=on` | owner | unset |
| 5 | `AGENT_LEVEL2_ECONOMICAL=on` after its evaluation (03) | owner | unset |
| 6 | Build and evaluate economical-first chat | owner | `AI_ROUTING` without the policy |
| 7 | Price unpriced tasks (Quality, Care, retention) | owner, with customer notice | new card; old card stays selectable |
| 8 | Agent-run pricing (flat 3, or per level) | owner, with customer notice | `BILLING_RATE_CARD` back to `2026-12w` |
| 9 | `COST_GOVERNOR=enforce` | owner | `observe` |

## Schema

Additive only:

- `aiUsage.units.cacheWriteTokens` (optional).
- Two new internal tables: `costGovernorMonths` and `costGovernorEvents`.

No migration, no backfill. Old rows without cache counts remain valid.

## What must never happen

- A proposed card becoming active by a setting. It cannot: proposed cards are outside `RATE_CARDS` (tested).
- Credits already bought losing value, or an existing subscription being repriced without notice.
- The governor refusing paid or requested work. Tested for every mode and spend level.
