# 07 · Cost governor, flags and Staff › Platform economics

> The governor is optional: it watches margin and can let Selestial's own daily work wait. What actually stops spending is the
> monthly AI limit in [11-ai-ceiling.md](11-ai-ceiling.md), which nothing here can raise or switch off.

## Cost governor (`convex/lib/economics/governor.ts`, `governorStore.ts`)

| Setting `COST_GOVERNOR` | What happens |
| --- | --- |
| `off` | Nothing is recorded or changed |
| unset or `observe` (**default** since December 16, 2026) | Each company's month of AI cost is added up against its budget; thresholds are recorded. Nothing changes for anyone. An unrecognised value also observes |
| `enforce` | As observe; in addition, Selestial's own daily sweeps wait for the next day at 95% of budget or more |

- **Budget**: list price × (1 − 75%) − card fees. For Operate that is $65.78 a month. A company with no paid plan has no budget; its cost is an acquisition subsidy.
- **Thresholds** (reason codes in `REASONS`):
  - 50%: notify.
  - 70%: watch.
  - 85%: prefer the economical model for discretionary work.
  - 95%: defer discretionary work.
  - 100%: budget reached; staff review.
- **Never**: the governor never refuses, slows or downgrades work a person asked for or paid credits for, in any mode (tested at every spend level). Credits and plan limits are the customer's entitlement, and they stay in `lib/billing`. The governor is an internal margin control, kept separate.
- **Records**: `costGovernorMonths` (one row per company per month) and `costGovernorEvents` (one row per threshold crossed and per deferral, deduplicated). Both are internal, deleted with the company, and not exported, because they are not the company's data.
- **Staff alerts** (`usage_cost` check, `convex/lib/operations/detectors.ts`): every hour, a paying company at 85% of its budget opens a staff incident in Operations (medium); past 100% it turns high, and staff are alerted at the default alert level (Staff › Operations alert settings decide who and at what severity). The incident says the month's cost, the budget, and what to do: suggest a credit pack or a larger plan, or check agents and automation repeating work. Staff can then change or update the company's usage. The company is never told and nothing is limited. Staff close it with a note once reviewed; it opens again only at a higher threshold, and the month's end closes it. It runs unless `COST_GOVERNOR=off`.
- **Hook**: every `recordUsage` call (chat, media, metered agent calls, runtime turns) adds its estimate. Unknown costs are counted separately as `unknownCalls`.

## Flags (all off by default; turning one off is its rollback)

| Setting | Effect | Code |
| --- | --- | --- |
| `AGENT_SWEEP_PRECHECK=on` | A daily sweep starts no model run when the records show nothing waiting | `convex/agents/triggers/sweepGate.ts` |
| `AGENT_LEVEL2_ECONOMICAL=on` | Level-2 agent runs (routine sweeps, standard follow-ups) use the economical model; limits and gate unchanged | `convex/intelligence/router.ts` `levelTier` |
| `AI_ROUTING=<policy ids>` | Existing per-task routing policies | `convex/lib/ai/routing.ts` |
| `COST_GOVERNOR=observe` | As above | `convex/lib/economics/governor.ts` |

## Staff › Platform economics (`/staff/platform-economics`)

This is an admin-only page; the server query `convex/platformEconomics.ts` checks the admin role. Its sections:

- **Summary**: targets, how many paid offers are below the floor, and the measured calls and costs for the window.
- **Plans and offers**: each offer's SIMULATED margin and status, today and with every lever on, with support shown apart.
- **Acquisition offers**: cost only.
- **Plans now**: list revenue for the window against MEASURED AI cost per plan, with unknown-cost calls counted.
- **AI cost by agent, model, task and feature**: from `aiUsage`, last 7, 30 or 90 days.
- **Cost governor**: companies at each threshold this month, and the latest events.
- **Data quality**: calls with unknown cost, untagged agent calls, estimates without a rate version, and what is not measured yet.

Provider economics stay internal: nothing here is returned to a company.
