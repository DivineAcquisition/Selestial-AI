# 01 · Current state (audit, December 16, 2026)

## What exists

- **Billing**: Autumn over Stripe. Plans in `convex/lib/billing/catalog.ts`. Recruiter costs $39 with 650 credits, Launch $129 with 1,500, Operate $299 with 5,000 and Expand $499 with 10,000 (provisional, not on sale). Only Operate is on sale. Credit packs: $10/185, $25/480, $50/1,000 and $100/2,090.
- **Rate cards**: versioned and immutable in `convex/lib/billing/rateCards.ts`; `BILLING_RATE_CARD` selects one, the newest being `2026-12w`. Credits are reserved before work and settled after, through Autumn.
- **Cost record**: `aiUsage`. It holds one row per model call or media job, with an estimate from verified rates that is null when a rate is unknown. Staff › Account economics (`convex/economics.ts`) reads it on a cash-month basis.
- **Routing**: `convex/lib/ai/routing.ts` holds per-task policies behind `AI_ROUTING`. The agent runtime's four levels live in `convex/intelligence/router.ts`.
- **Simulator**: `convex/lib/billing/simulator.ts` models monthly workloads and produces `docs/billing/07-plan-simulation.md`.

## Gaps found, and what was done

| # | Gap | Effect | Status |
| --- | --- | --- | --- |
| 1 | Prompt-cache writes made metered agent calls' cost **unknown** | Agent costs went missing from economics | Fixed: cache writes are now priced at the published 5-minute write rate |
| 2 | Chat and the agent runtime counted cache reads and writes as plain input | Cache reads over-priced about 20×, writes under-priced | Fixed: separate counts and rates (`convex/lib/chat/claude.ts`, `convex/agents/runtime/provider.ts`) |
| 3 | Agent runtime turns were **not written to `aiUsage`** | Account economics missed the largest modeled cost | Fixed: every real turn writes a row (agent, task `agent_run`) |
| 4 | The runtime's own budget counted unknown rates as zero | A run on an unknown model looked free | The budget still counts only the known part. The cost record now keeps the unknown as unknown |
| 5 | Haiku 5.5's cache and long-context prices were missing | Above 100K prompt tokens, cost was under-priced 5× | Fixed: rates read December 16, 2026 |
| 6 | Daily Sales and Retention sweeps start a model run for every company every day, work or not | Cost (and a credit) for runs that find nothing | Flag built, off: `AGENT_SWEEP_PRECHECK` |
| 7 | Several tasks run with **no rate**: Quality readings, Care reading, retention assessments | Cost with no credits charged (Expand: about $44 of a simulated month) | Proposed rates in the draft card (05) |
| 8 | Agent runs are charged 1 credit and cost about $0.06 (SIMULATED) | The largest margin risk | Lever and proposed rate (04, 05) |
| 9 | Prospect briefs and Growth replies do not write to `aiUsage` | Missing cost | Open (from the earlier audit, docs/billing/06) |
| 10 | Media per-image and per-second rates unknown | Creative costs ASSUMED | Open: needs the provider's price |
| 11 | No per-company margin budget or early warning | Overuse seen only after the month | Cost governor built, off by default (07) |
| 12 | The simulator counted support inside gross margin | Owner wants it excluded | The new simulator shows gross margin without support, and support apart |

## What could not be measured

- **Production AI usage**: the Convex access token was rejected (401 "Access Token could not be decoded"). No real `aiUsage` months were read, so every AI cost in these docs is **SIMULATED**.
- **Convex plan and usage**: blocked by the same token.
- **Stripe fees**: the live Stripe account has no balance transactions since June 2026. Fees stay ASSUMED.
- **Clerk and Autumn bills**: UNKNOWN. clerk.com, stripe.com and resend.com were not reachable from the build environment.
