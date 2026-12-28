# Rates for finished ads: a draft for the owner

**Nothing here is in force, and nothing is ready to publish.** The draft is the card `proposal-2026-12-ads`, which no setting can select. The live page is
Staff › Creative economics.

## What each ad would have to charge

At an 80% margin, on the source of credits that earns least, with 30% set aside for paid work that fails.

| Ad | Cost | With the reserve | Credits | At the 70% floor | Margin | If costs run half higher | Confidence |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Picture | $0.098 | $0.13 | 48 | 20 | 80.1% | 76.7% | Low |
| Carousel, 3 new pictures | $0.292 | $0.38 | 139 | 57 | 80.0% | 76.6% | Low |
| Before and after | $0.004 | $0.01 | 4 | 2 | 80.6% | 77.5% | Low |
| Animated, 2 new pictures | $0.202 | $0.27 | 99 | 41 | 80.0% | 76.6% | Low |
| Narrated reel, premium clip | $1.341 | $1.75 | 638 | 261 | 80.0% | 76.6% | Medium |
| Presenter, own video | $0.0245 | $0.04 | 15 | 6 | 80.2% | 76.8% | Low |
| Cinematic, 3 premium clips | $3.563 | $4.64 | 1,690 | 690 | 80.0% | 76.6% | Medium |

**Decided by:** the early-user price of Operate, every time. The same reel at a 75% target needs 154 credits on Operate, 98 on Expand, 161 to 169 on a
credit pack, and 369 on the early-user price.

**Confidence.** Low: the main cost is assumed. Medium: most of the cost is a published price (Kling's clip, ElevenLabs' voice), and the rest is assumed.
None is high until 20 of a kind have been finished and measured.

## Decisions for the owner

1. **The early-user price sets everyone's rate.** One rate has to hold on the cheapest credits, so early users make a reel cost others two to four times what it needs
   to. Options: leave finished ads out of that offer, give it fewer credits, or accept a lower margin there.
2. **Founding Partners pay nothing for six months.** Each ad they make is a cost with no revenue. Give that a cap in dollars.
3. **80% or 75%?** The draft aims at the top of the target band.

## What isn't known

| | Now | Where to get it |
| --- | --- | --- |
| A SOUL V2 picture | $0.094, **assumed** from an example in the documentation | The account's own estimate |
| An OpenAI picture, a Google clip | **Unknown** | Their bills after a controlled test |
| The renderer and storage | **Assumed**, small | The host's bill divided by finished seconds |
| Retries and failures | 30%, **assumed** | 20 finished ads of each kind |
| Payment fees | 2.9% + 30¢, **assumed** | The payment processor |

## The checks behind it

Tested in `convex/lib/economics/creativePricing.test.ts`, with the planning set's costs as given:

| Check | Result |
| --- | --- |
| Twelve ads | $12.05, or $15.67 with a simulated 30% reserve |
| Credits that set needs at the 80% target | 1,895 on the $25 pack, 2,056 on the $10 pack, 1,990 on $349 Operate, 5,707 on $199 Operate, which is more than the 5,000 it includes |
| $199 Operate, one set in a month | $41.74 in costs, 79.03% margin |

## Which revenue a margin is measured on

What the company was invoiced, not the list price (`convex/lib/economics/revenue.ts`): paid plan invoices spread over the month they pay for, less refunds, plus
credit packs in the month they were sold. Discounts and early prices are already in the invoice. Text balance and ad money are never counted. Without an
invoice, the recorded plan's price stands in and is marked estimated. A trial is zero. A special agreement without an invoice is unknown.

The cost governor now uses the same figure. Its mode hasn't changed.
