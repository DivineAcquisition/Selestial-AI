# 08 · Offers and pricing recommendations

Code: `convex/lib/economics/offers.ts`, `convex/lib/economics/platformSimulator.ts`. Every margin is **SIMULATED**; none has been achieved. Nothing here changes a price, an allowance, a card in force or a subscription.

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
