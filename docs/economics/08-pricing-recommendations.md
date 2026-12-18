# 08 · Offers and pricing recommendations

Code: `convex/lib/economics/offers.ts`, `convex/lib/economics/platformSimulator.ts`. Every margin is **SIMULATED**; none has been achieved. Nothing here changes a price, an allowance, a card in force or a subscription.

## Decision: Scenario B, moderate repricing (December 16, 2026)

The Owner chose Scenario B from the brief and applied it to every subscription. The only paying company was the
Owner's own test company. Launch has no discount; the early-user price is on Operate only.

| Offer | Before | Scenario B | Baseline margin today → every lever on (SIMULATED) | At full use, every lever on |
| --- | --- | --- | --- | --- |
| Recruiter | $39, 650 credits | **$49, 500 credits** | 59.2% → 80.7% | 83.2% |
| Recruiter first month | $29 | **$39** | | |
| Launch | $129, 1,500 | **$149, 1,500** | 72.5% → 87.7% | 82.7% |
| Operate | $299, 5,000 | **$349, 4,000** | 66.3% → 84.8% | 83.6% |
| Operate early-user (25 places) | $199 × 12, then $299 | **$249 × 12, then $349** | 53.9% → 79.8% | 78.2% |
| Expand (internal) | $499, 10,000 | **$699, 7,500** | 57.4% → 81.0% | 81.0% |

What this buys, and what it does not:

- **With the engineering levers, every plan clears the 75% target**, the early-user price included, even when every
  included credit is used. Before Scenario B, Expand (67.0%) and the early-user price did not.
- **Without the levers, no plan reaches 75%.** Recruiter, Operate, the early-user price and Expand are also below the
  70% floor. The repricing is half of the answer; the levers (03, 04) are the other half, and they need their
  evaluations first.
- **Smaller allowances run out sooner** (docs/billing/07-plan-simulation.md):
  - Operate's 4,000 credits cover the simulated normal month (3,700), but not one with agent runs (4,400) or 25% more
    activity (4,589).
  - Expand's 7,500 runs short even in a normal month (8,760).
  - Beyond the allowance a company buys packs or its AI work pauses. Watch Staff › Platform economics and the
    "AI credits used up" notices in the first months.
- **Credit packs did not change, and are now cheaper per credit than the plans.** A $100 pack is 20.9 credits a dollar,
  against Operate's 11.5 and Recruiter's 10.2. Their margin is unchanged (05). Decide whether packs should follow:
  that is a price change customers see, so it is not made here.
- **All MEASURED cost data is still missing** (01): every figure above is SIMULATED.

The analysis below was written before the decision and keeps the earlier prices.

## Offers, each evaluated on its own

| Offer | Pays | Credits | Kind | Baseline gross margin today → every lever on |
| --- | --- | --- | --- | --- |
| Recruiter | $39 a month | 650 | Paid | 49.4% Critical → 76.5% Target |
| Recruiter first month | $29 | 650 | Discount | 33.0% Critical → 69.4% Optimization required |
| Recruiter free | $0 | 150 | Acquisition | $4.17 a month of cost |
| Launch | $129 | 1,500 | Paid, not on sale | 68.6% Optimization required → 86.2% Exceptional |
| Operate | $299 | 5,000 | Paid, on sale | 61.1% Optimization required → 82.7% Excellent |
| Operate early-user | $199 for 12 months | 5,000 | Discount (25 places) | 43.1% Critical → 75.5% Target |
| Operate trial | $0 for 14 days | 5,000 | Acquisition | $60.23 per trial |
| Holiday trial | $0 for 7 days | 5,000 | Acquisition | $30.11 per trial |
| Founding Partner | $0 for 6 months (1–24) | 5,000 | Acquisition | $643 over 6 months |
| Expand | $499 | 10,000 (provisional) | Paid, internal | 41.5% Critical → 74.6% Acceptable |
| Enterprise | per contract | per contract | Contract | evaluated per contract |

"Baseline" is the normal month plus agent runtime runs (700 a month on Operate, ASSUMED). In a normal month without agent runs, Operate reaches 75.0% today. Annual prepayment is not sold; 06 §7 shows 10–20% discounts as a sensitivity.

## Is the target reachable?

**Not under today's structure.** At today's routing and rate card, no paid offer reaches the 70% floor in a baseline month. At full use of included credits, the simulated margins are:

| Offer | Margin at full use |
| --- | --- |
| Recruiter | 46% |
| Launch | 56% |
| Operate | 50% |
| Operate early-user | 27% |
| Expand | 26% |

A heavy (P90) Operate company that Selestial absorbs runs at 20%.

**Reachable with a specific combination**, all SIMULATED and each needing its evaluation:

1. The engineering levers:
   - Economical-first chat.
   - Level-2 agent runs on Haiku.
   - Prompt caching and shorter context.
   - The sweep precheck.
   - Rules-first Quality.
   - Scans read locally.
2. The proposed rate card (05): agent runs at 3 credits, applicant files at 7, knowledge setup tasks re-priced, and the unpriced tasks priced.
3. Allowances enforced. Work beyond them is bought as packs, never absorbed.

With all three, every paid offer is above 80% at full use (Recruiter 86%, Launch 89%, Operate 86%, Expand 84%), and the early-user price reaches 81%.

## Recommendations

| Offer | Recommendation | Why (SIMULATED) |
| --- | --- | --- |
| Recruiter $39 | **Keep $39**, with the levers and applicant files priced at 7 credits | 75% needs $39.46 at full use with levers alone; 86% with the proposed card |
| Launch $129 | **Keep $129** and 1,500 credits | 86.2% baseline and 80.5% at full use with levers |
| Operate $299 | **Keep $299** and 5,000 credits | 82.7% baseline, 77.5% at full use with levers; 86.3% with the proposed card |
| Expand $499 | **Keep $499 only with the proposed card**. Otherwise cut its allowance to about 7,300 credits, or price it near $680 at 10,000 | At 10,000 credits fully used with levers alone: 67.0%. The 75% allowance is 7,330 |
| Operate early-user $199 | **Honor it (a commitment); open no new places** | 43.1% today; 75.5% baseline with levers, but 67.6% at full use |
| Recruiter $29 first month | Keep as an acquisition cost | One month; 69.4% with levers |
| Credit packs | **Keep prices**; their profit depends on the card | $100 pack on Operate's mix: 38% today, 72.5% with levers, 83.6% with the proposed card |
| Trials and Founding Partner | Keep; track as acquisition cost | $60 per 14-day trial today ($26 with levers); Founding Partner $643 for 6 months |
| Annual prepayment | Not before the levers land | 20% off Operate: 52% today, 79% with levers |

## Prices for each target (every lever on, all included credits used)

| Offer | 70% | 75% | 80% | 85% |
| --- | --- | --- | --- | --- |
| Recruiter (650) | $32.18 | $39.46 | $51.00 | $72.07 |
| Launch (1,500) | $78.93 | $96.79 | $125.09 | $176.78 |
| Operate (5,000) | $216.61 | $265.62 | $343.28 | $485.13 |
| Expand (10,000) | $554.43 | $679.87 | $878.66 | $1,241.74 |

## Included credits each target allows at today's price (every lever on)

| Offer | 70% | 75% | 80% | 85% |
| --- | --- | --- | --- | --- |
| Recruiter $39 | 796 | 642 | 487 | 333 |
| Launch $129 | 2,474 | 2,011 | 1,548 | 1,084 |
| Operate $299 | 6,918 | 5,634 | 4,349 | 3,064 |
| Operate $199 | 4,590 | 3,735 | 2,880 | 2,025 |
| Expand $499 | 8,996 | 7,330 | 5,664 | 3,998 |
