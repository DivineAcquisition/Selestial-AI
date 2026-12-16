# 05 · Formulas and credit economics

Code: `convex/lib/economics/margin.ts`, `convex/lib/billing/creditEconomics.ts`. Costs are **SIMULATED** from ASSUMED task shapes priced at verified rates.

## Formulas

Code: `convex/lib/economics/margin.ts`. Money is whole cents (micro-dollars in `aiUsage`), and rates are basis points.

| Quantity | Formula |
| --- | --- |
| Delivery cost | AI provider cost + payment fees + variable infrastructure (support **excluded**, per the owner) |
| Gross profit | revenue − delivery cost |
| Gross margin | gross profit ÷ revenue; **null when revenue is 0** (an acquisition subsidy, never a margin) |
| Margin incl. support | (revenue − delivery cost − support) ÷ revenue: shown apart |
| Fully allocated | additionally less a share of fixed infrastructure at a stated company count |
| Contribution after referral | revenue − delivery cost − ⌊revenue × referral rate⌋ (25% of the first 3 paid invoices) |
| Max delivery budget | ⌊revenue × (1 − target)⌋ |
| Max provider budget | max delivery budget − fees − other delivery cost, never below 0 |
| Minimum price | ⌈(fixed + variable + fixed fee) ÷ (1 − target − percentage fee)⌉; none when target + fee ≥ 100% |
| Net revenue per credit | (price − fees) ÷ credits |
| Allowable cost per credit | (price × (1 − target) − fees) ÷ credits |

### Margin status (the owner's bands)

| Status | Gross margin |
| --- | --- |
| Exceptional | ≥ 85% |
| Excellent | 80–85% |
| Target | 75–80% |
| Acceptable | 70–75% |
| Optimization required | 60–70% |
| High risk | 50–60% |
| Critical | 0–50% |
| Loss-making | < 0% |
| Acquisition subsidy | no revenue |
| Unknown | a cost is missing |

The planning floor is 70%, the target 75–80% and the stretch 85%.

### Labels

A total is only as strong as its weakest part (`weakest()`): one ASSUMED input makes the total ASSUMED. An UNKNOWN figure has no number and is never summed as zero.

## What a credit earns

| Source | Net per credit after fees | Allowable provider cost per credit at 75% |
| --- | --- | --- |
| Launch | 8.33¢ | 1.88¢ |
| Operate | 5.80¢ | 1.31¢ |
| Recruiter | 5.78¢ | 1.28¢ |
| Expand | 4.84¢ | 1.09¢ |
| $100 pack (cheapest anyone can buy) | 4.63¢ | **1.04¢** |
| Operate early-user | 3.85¢ | 0.87¢ |

A rate card is set against the $100 pack: if a task meets the target on the cheapest credits, it meets it everywhere except the early-user price.

## What one unit costs today, and the whole credits it needs

The rate rule is `ceil(max(expected cost, P75 cost) ÷ 1.04¢)`, and never below today's rate. Cheap readings fit 10 to a credit; they stay at 1 credit, with grouping offered as an option rather than applied.

| Task | Today's rate | P50 cost today | Needs today | Needs with every lever |
| --- | --- | --- | --- | --- |
| Chat response | 1 | $0.034 | 5 | 1 |
| Chat, advanced model | 5 | $0.074 | 10 | 8 |
| Agent run | 1 | $0.060 | 6 | 3 |
| Applicant file read | 1 | $0.109 | 15 | 7 |
| Knowledge drafted from a document | 1 | $0.064 | 9 | 9 |
| Document pages read | 1 | $0.055 | 8 | 8 |
| Knowledge test answer | 1 | $0.022 | 3 | 3 |
| Recording transcribed (10 min) | 1 | $0.033 | 4 | 4 |
| Marketing draft | 10 | $0.220 | 30 | 30 |
| Pricing research brief | 10 | $0.142 | 18 | 18 |
| Video (6 s, ASSUMED $0.40/s) | 200 | $2.40 | 231 | 231 |
| Readings and short drafts (hiring, sales, care, follow-up, inbox) | 1 | ≤ $0.001 | 1 (could be 1 per 10) | 1 |
| Quality reading | unpriced | $0.064 | 9 | 6 |
| Image, generated or edited | 20 / 15 | $0.04 ASSUMED | 4 | 4 |

**Adverse selection.** Today a company spending the cheapest credits only on applicant files, at P90 cost, would run at −337%. Under the proposed card with every lever on, the worst task is agent runs at 11%. A run at level 3 or 4 costs far more than an average run, which is why per-level agent pricing is the better long-term answer (04, 08).

## The proposed card `proposal-2026-12x`

The card is kept in `PROPOSED_RATE_CARDS`, **outside `RATE_CARDS`**, so `BILLING_RATE_CARD` can never select it (tested). Its rates assume every lever is on:

- **Raised**: agent run 1 → 3, advanced chat 5 → 8, applicant file 1 → 7, knowledge draft 1 → 9, page reading 1 → 8, test answer 1 → 3, transcription 1 → 4, marketing draft 10 → 30, research brief 10 → 18, video 200 → 231.
- **New**: Quality reading 6, Care reading 1, retention assessment 1, inbox writing help 1.
- **Unchanged**: chat 1, every reading and short draft 1, images.

**Migration and disclosure** (owner decision required):

1. Rates rise only by a new entry in `RATE_CARDS` approved by the owner, announced to customers before it takes effect.
2. Credits already bought keep their value.
3. Existing subscriptions are not repriced.
4. The knowledge tasks are one-off setup work. A separate setup allowance (`SETUP_ALLOWANCE`, off) may suit them better than a rate rise.
5. Agent runs are better priced per level, with new task ids for levels 1–4 (for example 1 / 3 / 10 / 25), than at a flat 3. This needs measured run costs first.
