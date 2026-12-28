# Platform economics

How Selestial measures, models and protects gross margin per plan. Started December 16, 2026.

| Doc | What it covers |
| --- | --- |
| [01-current-state.md](01-current-state.md) | The audit: what was measured, what was missing, what was fixed |
| [02-provider-cost-registry.md](02-provider-cost-registry.md) | Every price and bill, with its label and source; infrastructure at scale |
| [03-model-routing.md](03-model-routing.md) | Routing tiers and the quality gate any routing change must pass |
| [04-agent-cost-analysis.md](04-agent-cost-analysis.md) | Levers, deterministic-first, event-driven work, prompts, agent-by-agent review |
| [05-credit-economics.md](05-credit-economics.md) | Formulas, margin status, what a credit earns, task costs, the proposed rate card |
| [06-plan-margin-simulation.md](06-plan-margin-simulation.md) | Generated simulation report (do not edit by hand) |
| [07-cost-governor.md](07-cost-governor.md) | Cost governor, flags, Staff › Platform economics |
| [08-pricing-recommendations.md](08-pricing-recommendations.md) | Every offer, whether the target is reachable, and recommendations |
| [09-release-and-rollback.md](09-release-and-rollback.md) | Order of release, owner decisions, rollback |
| [10-creative-rates.md](10-creative-rates.md) | What each finished ad would have to charge, what decides it, and what must be known first |
| [progress.md](progress.md) | What was done, what is blocked |
| [owner-report.md](owner-report.md) | The owner's 20 questions, answered |

Every figure carries one label:

- **MEASURED**: read from a bill or from Selestial's own records.
- **ESTIMATED**: a verified list price applied to usage.
- **SIMULATED**: simulator output.
- **ASSUMED**: a planning number with no source yet.
- **UNKNOWN**: no number, and never counted as zero.
