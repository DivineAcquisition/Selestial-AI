# 02 · Provider cost registry

Code: `convex/lib/economics/providerPrices.ts` (`PRICES_VERSION = platform-prices-2026-12-16`), `convex/lib/ai/registry.ts` (`RATES_VERSION = rates-2026-12-16`), `convex/lib/economics/infrastructure.ts`. A new reading is a new version; rows are never edited in place.

## Model tokens (ESTIMATED: verified list price × usage)

Read at platform.claude.com/docs/en/about-claude/pricing on December 16, 2026. Dollars per million tokens:

| Tier | Model | Input | Output | Cache write (5 min) | Cache read |
| --- | --- | --- | --- | --- | --- |
| Economical | Claude Haiku 5.5 (prompt ≤ 100K) | 0.10 | 0.50 | 0.125 | 0.01 |
| Economical | Claude Haiku 5.5 (prompt > 100K) | 0.50 | 2.50 | 0.625 | 0.05 |
| Balanced | Claude Sonnet 5.5 | 2 | 10 | 2.50 | 0.10 |
| Advanced | Claude Opus 5.5 | 4 | 20 | 5 | 0.20 |

Web search is $10 per 1,000 searches. Batch is 50% off (not used). Data residency `inference_geo: "us"` costs 1.1× (not used).

## Infrastructure and payments

| Vendor | Item | Price | Label | Source |
| --- | --- | --- | --- | --- |
| Vercel | Pro and usage | about $21 a month | MEASURED | Billing charges via connector: two 7-day windows billed $4.79 and $4.88 |
| Convex | Professional | $25 a developer a month | ASSUMED | List price verified; the plan actually used could not be read (token rejected) |
| Convex | Overage | $2/M calls, $0.20/GB DB, $0.12/GB egress, $0.30/GB-hour, $0.03/GB files | ESTIMATED | convex.dev/pricing, verified |
| Resend | 50,000 emails a month | $20 a month | ASSUMED | Usage MEASURED: 1,362 of 50,000 this month. Price inferred from the quota |
| Clerk | Authentication | UNKNOWN | UNKNOWN | Not reachable; excluded and named in every total |
| Autumn | Billing platform | UNKNOWN | UNKNOWN | No invoice available |
| Stripe | Card processing | 2.9% + 30¢ | ASSUMED | No live charges to measure; stripe.com not reachable |
| Stripe Billing | Billing fee | 0.7% | ASSUMED | Shown as a sensitivity only; not in margins |

## Infrastructure at scale (`infrastructureMonth`)

Fixed known bills total about **$66 a month** (Vercel, Convex for 1 developer, Resend), plus Clerk and Autumn (UNKNOWN). Per-company use is ASSUMED: 300K function calls, 0.25 GB of database, 1 GB of egress, 2 GB-hours of actions, 0.5 GB of files and 300 emails a month. At 100 companies the total is about $87 (87¢ a company). At 1,000 it is about $1,627 ($1.63 a company), and from about 1,000 companies on it holds near $1.65 a company. The old $6 a company platform assumption was therefore conservative. Full table: 06 §9.

## Revenue

There is **no live revenue** yet on the Stripe account (`balance_transactions` since June 2026 returned 0 rows). Plan revenue in these docs is list price, not collected money. Staff › Account economics holds collected revenue once there is some.
