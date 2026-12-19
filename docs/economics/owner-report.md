# Owner report: platform economics and AI cost

December 16, 2026. Labels: **MEASURED**, **ESTIMATED**, **SIMULATED**, **ASSUMED**, **UNKNOWN**.

**The short answer.**
- Under today's routing and rate card, no paid plan reaches the 70% floor once agent runs are counted. Operate is at 61.1% (SIMULATED).
- With the engineering levers, the proposed credit rates and enforced allowances together, every plan simulates above 80%.
- **None of this has been achieved.** No lever is on, and no production month could be measured, because the Convex token was rejected.
- Nothing commercial was changed: no prices, no live rate card, no subscriptions, no Stripe or Autumn configuration, no public pages.

## The 20 questions

**1. What does Selestial cost per paying company?** These are SIMULATED baseline months: AI, card fees and variable infrastructure, with support excluded.

| Plan | Cost per company | + support (ASSUMED) |
| --- | --- | --- |
| Recruiter | $19.72 | $21.72 |
| Launch | $40.47 | $44.47 |
| Operate | $116.20 | $128.20 |
| Expand | $291.85 | $321.85 |

Add about $0.66 a company of fixed infrastructure at 100 companies. MEASURED fixed bills are about $66 a month (Vercel MEASURED $21, plus Convex and Resend ASSUMED), plus Clerk and Autumn (UNKNOWN). There are no paying companies on the live Stripe account yet (MEASURED: 0 transactions).

**2. What share is AI inference?** About 92% of Operate's delivery cost (SIMULATED), and 83% when support is counted. Infrastructure is under 1% per company at 100 companies.

**3. Which agent is the most expensive?** The agent runtime as a whole: $41.60 of Operate's $107 (SIMULATED, 700 runs at about $0.06). Its split by agent is UNKNOWN until runtime turns, now recorded, accumulate. Among single agents:
- Recruiter's applicant file reading: $18.58 on Operate, $49.54 on Expand.
- Quality on Expand: $43.74, and charged **no credits** today.

**4. Which tasks have the weakest economics?** The whole credits each task needs at 75% on the $100 pack, where one credit can carry 1.04¢ of cost (SIMULATED):

| Task | Rate today | Credits its cost needs |
| --- | --- | --- |
| Applicant file | 1 | 15 |
| Agent run | 1 | 6 |
| Chat response | 1 | 5 |
| Knowledge draft | 1 | 9 |
| Page reading | 1 | 8 |
| Marketing draft | 10 | 30 |
| Quality reading | unpriced | — |
| Care reading | unpriced | — |
| Retention assessment | unpriced | — |

**5. How much is avoidable?** About 60% of AI cost (SIMULATED): Operate $107.02 → $42.50 a month, and Expand $276.87 → $111.77, with every lever on.

**6. How much was actually reduced?** **$0, MEASURED.** Nothing that changes cost is switched on.
- The work so far made cost **visible and correct**: cache pricing, and runtime turns in the cost record.
- It built the switches (precheck, level-2 routing, governor), all off.

**7. Optimized gross margin per plan?** SIMULATED, baseline month with agent runs:

| Plan | With every lever | At full use, + proposed card |
| --- | --- | --- |
| Recruiter | 76.5% | 86.0% |
| Launch | 86.2% | 88.9% |
| Operate | 82.7% | 86.3% |
| Operate early-user | 75.5% | 81.0% |
| Expand | 74.6% | 83.6% |

**8. Can Recruiter stay $39?** Yes, if the levers land and applicant files are priced at 7 credits. 75% at full use needs $39.46 with levers alone.

**9. Can Launch stay $129?** Yes: 86.2% with levers. 75% would allow a price as low as $96.79.

**10. Can Operate stay $299?** Yes: 82.7% with levers, 77.5% at full use. Heavy (P90) companies need the allowance enforced (77.4% blocked versus 50.0% absorbed today).

**11. Can Expand stay $499?** Only with the proposed card, which gives 83.6% at full use. Otherwise its allowance should be about 7,300 credits, not 10,000, or its price about $680.

**12. Is the $199 early-user price sustainable?** Not today: 43.1%, and −19% for a heavy company that Selestial absorbs. With levers it is 75.5% at baseline but 67.6% at full use. Honor the 25 places, which are a commitment, and open no more.

**13. Are the credit packs profitable?** On Operate's work mix, the $100 pack is at 38.3% today, 72.5% with levers and 83.6% with levers plus the proposed card. Smaller packs are 2–4 points better (SIMULATED).

**14. What should each AI operation cost in credits?** See the revised task pricing table below. The rule is whole credits, `ceil(max(expected, P75) cost ÷ 1.04¢)`, never below today's rate. Cheap readings stay at 1 credit; they could be grouped at 1 per 10.

**15. How many credits should each plan include?** Keep Recruiter 650, Launch 1,500 and Operate 5,000. Expand should be 10,000 only with the proposed card, about 7,300 without it. See the allowances table.

**16. Prices for 70 / 75 / 80 / 85%** (every lever on, full use, SIMULATED):

| Plan | 70% | 75% | 80% | 85% |
| --- | --- | --- | --- | --- |
| Recruiter | $32.18 | $39.46 | $51.00 | $72.07 |
| Launch | $78.93 | $96.79 | $125.09 | $176.78 |
| Operate | $216.61 | $265.62 | $343.28 | $485.13 |
| Expand | $554.43 | $679.87 | $878.66 | $1,241.74 |

**17. How much could Selestial spend at 10–1,000 paying companies?** See the customer volume table below: about **$64 of AI per Operate company a month** at the 75% target.

**18. What do free trials cost?** About $60 per 14-day Operate trial today, or $26 with levers (SIMULATED).

**Update, December 18, 2026:** the Owner retired the Operate trial and ended the holiday trial. That trial cost is now zero: every plan starts with a card on file and a $1.00 hold, released at once, and a paid plan is charged from day one.

| Trial starts a month | Monthly cost | Conversions to recover it in a month |
| --- | --- | --- |
| 100 | $6,023 | 33 |
| 1,000 | $60,230 | 330 |

Free Recruiter is about $4 a month per company. Founding Partner costs about $643 over 6 months ($255 with levers).

**19. What happens under heavy autonomous agent use?** In the "background agents and repeated automation" scenario (SIMULATED):

| Plan | Today | Every lever |
| --- | --- | --- |
| Operate | 40.3% | 74.5% |
| Expand | 16.5% | 64.7% |
| Early-user | 11.7% | 63.1% |

Each company's runtime is capped at $20 a day (MEASURED, from configuration), so the most agent runs can cost is about $600 a month. Agent runs at 1 credit are the main exposure; the precheck, level-2 routing and pricing agent runs at 3 credits (or per level) address it.

**20. What should the owner approve before production release?** In order:
1. Deploy this branch. Recording becomes more accurate; nothing commercial changes.
2. ~~Set `COST_GOVERNOR=observe`.~~ **Done in code (December 16, 2026):** the governor observes by default, since the production key could not be read to set the variable; `COST_GOVERNOR=off` turns it off. Staff are alerted when a company's AI cost reaches 85% of its budget (an Operations incident) or passes it (an alert at the default level), so they can change or update its usage. The company is never told.
3. Reconnect the Convex credential so real months replace the assumptions.
4. Set `AGENT_SWEEP_PRECHECK=on`.
5. Pay for a small evaluation sample and, if it passes, set `AGENT_LEVEL2_ECONOMICAL=on`. **First sample done** (approved up to $5, about $1.50 spent): Claude Haiku 5.5 passed 24 of 24 synthetic level-2 runs with no critical failure; the current model passed 22 of 24. Cost per successful task was $0.0007 against $0.0159 (MEASURED, synthetic). **Sample finished (96 runs per route, December 16, 2026):** Haiku passed 94 of 96 with no critical failure; the current model passed 91 of 96 with 5 critical flags (mostly the over-strict "price list" rule). Both Haiku failures are the same case: a customer asking for a credit was told it was "with our team" without the owner actually being notified. Two of the four passes fail the gate on that, so **the switch stays off** until the agent instructions say a credit or refund request always goes to the owner, and a re-run passes. Total evaluation spend about $2.43 (MEASURED where logged), under the $7 approved. See 03.
6. Build and evaluate economical-first chat.
7. Price the unpriced tasks (Quality 6, Care 1, retention 1), with notice to customers.
8. Price agent runs at 3 credits or per level, with notice.
9. Decide Expand: the proposed card or about 7,300 credits.
10. ~~Close the early-user offer at 25 places.~~ Kept at 25 places: $199 for 12 months, then $349 (the Owner's choice of December 17, 2026; Scenario B had $249).
11. Set `COST_GOVERNOR=enforce` only after a month of observation.

## Comparison tables

### Current vs optimized economics (baseline month, SIMULATED)

| Plan | Price | AI today | Margin today | Status | AI optimized | Margin optimized | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Recruiter | $39 | $18.08 | 49.4% | Critical | $7.53 | 76.5% | Target |
| Launch | $129 | $36.22 | 68.6% | Optimization required | $13.50 | 86.2% | Exceptional |
| Operate | $299 | $107.02 | 61.1% | Optimization required | $42.50 | 82.7% | Excellent |
| Operate early | $199 | $107.02 | 43.1% | Critical | $42.50 | 75.5% | Target |
| Expand | $499 | $276.87 | 41.5% | Critical | $111.77 | 74.6% | Acceptable |

### Existing vs proposed subscription prices

| Plan | Existing | Proposed | Condition |
| --- | --- | --- | --- |
| Recruiter | $39 | $39 | levers + applicant files at 7 credits |
| Launch | $129 | $129 | levers |
| Operate | $299 | $299 | levers + enforced allowance |
| Expand | $499 | $499 | proposed card; otherwise ~$680 at 10,000 credits |
| Operate early-user | $199 | $199 for the 25 committed places only | no new places |

### Revised credit allowances (SIMULATED, every lever on)

| Plan | Existing | 75% allows | Proposed |
| --- | --- | --- | --- |
| Recruiter | 650 | 642 | 650 |
| Launch | 1,500 | 2,011 | 1,500 |
| Operate | 5,000 | 5,634 | 5,000 |
| Expand | 10,000 | 7,330 | 10,000 with the proposed card, else 7,300 |

### Revised task credit pricing (draft `proposal-2026-12x`; not selectable by any setting)

| Task | Today | Proposed |
| --- | --- | --- |
| Agent run | 1 | 3 (better: per level) |
| Chat response | 1 | 1 (needs economical-first chat) |
| Chat, advanced model | 5 | 8 |
| Applicant file read | 1 | 7 |
| Knowledge drafted from a document | 1 | 9 |
| Document pages read | 1 | 8 |
| Knowledge test answer | 1 | 3 |
| Recording transcribed | 1 | 4 |
| Marketing draft | 10 | 30 |
| Research brief | 10 | 18 |
| Video | 200 | 231 (media rate ASSUMED) |
| Quality reading | unpriced | 6 |
| Care reading, retention assessment, inbox help | unpriced | 1 |
| Readings and short drafts | 1 | 1 |
| Images | 20 / 15 | unchanged |

### Credit pack profitability (Operate's work mix, SIMULATED)

| Pack | Existing (today) | With levers | Proposed (levers + card) |
| --- | --- | --- | --- |
| $10 / 185 | 42.3% | 72.6% | 82.4% |
| $25 / 480 | 42.1% | 73.5% | 83.7% |
| $50 / 1,000 | 40.5% | 73.2% | 83.8% |
| $100 / 2,090 | 38.3% | 72.5% | 83.6% |

Pack prices are unchanged in the proposal; their profit comes from the card and the levers.

### Customer volume projections (Operate companies)

AI budget is what the 75% target leaves after card fees and infrastructure. Infrastructure is ESTIMATED and ASSUMED, with Clerk and Autumn UNKNOWN.

| Companies | Revenue / month | Infra | AI budget at 75% | Per company | AI today (SIM) | AI optimized (SIM) |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | $2,990 | $66.50 | $591 | $59.13 | $1,070 | $425 |
| 25 | $7,475 | $67.25 | $1,577 | $63.09 | $2,676 | $1,063 |
| 50 | $14,950 | $68.50 | $3,221 | $64.41 | $5,351 | $2,125 |
| 100 | $29,900 | $87.00 | $6,491 | $64.91 | $10,702 | $4,250 |
| 250 | $74,750 | $370.75 | $16,074 | $64.30 | $26,755 | $10,625 |
| 500 | $149,500 | $729.50 | $32,161 | $64.32 | $53,510 | $21,250 |
| 1,000 | $299,000 | $1,627 | $64,153 | $64.15 | $107,020 | $42,500 |

### Remaining financial risks

| Risk | Label | Effect | Mitigation |
| --- | --- | --- | --- |
| Every AI cost is simulated, not measured | SIMULATED | Real margins may differ either way | Reconnect Convex; read real months in Staff › Platform economics |
| Agent run shapes (tokens per run, level mix) | ASSUMED | Largest single line | Runtime turns now recorded; measure first |
| Clerk and Autumn bills | UNKNOWN | Margins slightly lower | Read the bills |
| Card fees, Stripe Billing 0.7% | ASSUMED | −0.7 points if it applies | Measure the first live month |
| Media rates | UNKNOWN / ASSUMED | Creative tasks | Get the provider's price |
| Unpriced tasks keep running at no charge | SIMULATED | Expand −$44 a month | Price them (owner) |
| Early-user price under heavy use | SIMULATED | Loss-making if absorbed | Allowance enforced; no new places |
| Levers lose quality | MEASURED on 24 synthetic runs for level 2; UNKNOWN for the rest | A cheaper route that fails | The gate in 03; every flag off until it passes on the full sample |
| Prospect briefs and Growth replies not in the cost record | UNKNOWN | Missing cost | Record them |

## Verification

On branch `claude/epic-mendel-s205f4`, December 16, 2026:
- Typecheck passes.
- Lint: 0 errors.
- 5,524 tests pass.
- The production build passes.
- The generated simulation (06) is held to its source by a test.
- No production setting, price, rate card, subscription or Stripe/Autumn object was changed.
