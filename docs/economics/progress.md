# Progress

Branch `claude/epic-mendel-s205f4`, from main at 4f6ee3a. The pricing session's `feature/subscription-architecture` branch was not touched.

## Done

| Step | What | Where |
| --- | --- | --- |
| Audit | Billing, routing, cost record, agent runtime, simulator | 01 |
| Data | Vercel bills (MEASURED), Resend usage (MEASURED), Stripe revenue (none), Anthropic and Convex list prices (verified) | 02 |
| Measurement fixes | Cache reads and writes priced at their own rates (chat, metered agents, runtime); Haiku cache and long-context rates; runtime turns written to `aiUsage` | `convex/lib/ai/registry.ts`, `convex/agents/runtime/*`, `convex/chatRuns.ts` |
| Economics core | Integer-money formulas, status bands, labels, price registry, offers, infrastructure scaling | `convex/lib/economics/` |
| Credit economics | Task cost percentiles, net and allowable cost per credit, rate advice, proposed card outside `RATE_CARDS` | `convex/lib/billing/creditEconomics.ts` |
| Simulator | Every offer, scenarios, percentiles, utilization, enforcement, pricing A–E, annual discounts, packs, infrastructure, trials | `convex/lib/economics/platformSimulator.ts`, 06 |
| Cost governor | Off / observe / enforce; never touches requested or paid work | `convex/lib/economics/governor*.ts` |
| Flags | `AGENT_SWEEP_PRECHECK` and `AGENT_LEVEL2_ECONOMICAL` off; `COST_GOVERNOR` observes by default (`off` turns it off) | 07 |
| Staff workspace | `/staff/platform-economics`, admin only | `convex/platformEconomics.ts`, `src/components/staff/platformEconomics.tsx` |
| Docs | 01–09, this file, the owner report | `docs/economics/` |

## Verification

- `npm run typecheck`: passes.
- `eslint .`: 0 errors. 14 warnings, all in files this work did not change.
- `vitest run`: 645 files passed (2 skipped), 5,524 tests passed (25 skipped). An earlier run found 3 regressions, all fixed: classification of the new tables and of the generated report.
- `npm run build`: passes, including `/staff/platform-economics`.
- No real provider funds were spent: every simulation is arithmetic on published prices, and tests use the mock provider.
- `npx convex codegen` was run against the development deployment to regenerate `convex/_generated/api.d.ts`. It uploads code for analysis only and does not deploy.

## Blocked

| What | Why | Fix |
| --- | --- | --- |
| Measured AI usage and Convex usage | Convex access token rejected (401) | Reconnect the Convex credential for this environment |
| Stripe, Clerk, Resend list prices | stripe.com, clerk.com, resend.com not reachable | Allow these hosts in the environment's network settings |
| Card fees | No live charges on the Stripe account yet | Measure after the first live month |
| Model quality evaluations | Would spend real provider funds | Owner approves a small paid sample (03) |

## Not built

- The economical-first chat routing policy: specified and simulated, not implemented.
- Per-level agent-run pricing, which needs new task ids.
- Cost recording for prospect briefs and Growth replies.
- Browser tests of the new staff page. It is typed, linted and covered by a server test; it was not rendered in a browser.
