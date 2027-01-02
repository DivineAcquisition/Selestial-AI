# Recurring: money

Revenue issues, charges, refunds and keeps every amount. Recurring reads it, and checks it.

## What is billed, when and how

| Sold as | Asks with | Bill is made | Status it starts in | Card |
|---|---|---|---|---|
| By the visit, set up in Recurring | Pay link | When the visit is closed | Sent | Never |
| By the visit | By hand | By a person | | Never |
| By the month | Pay link | On its own date each month | Sent | Never |
| By the month | A draft to look at | On its own date each month | Draft | Never |
| By the visit, booked online | The client's saved card, with their permission | When the visit is reviewed | Sent, then charged once | Only within what they agreed to |
| By the month, booked online | The same | On its date | Sent, then charged once | The same |
| Sales plan, by the visit | By hand | By a person | | Never |
| Sales plan, one bill a month | A draft | After the month ends, for the visits done in it | Draft | Never |
| Contract with a fixed fee | A draft | On its date, once a month | Draft | Never |

`convex/recurringMatrix.test.ts` has a row for each: how often × price × what asks. Refused, in words: a monthly price billed by hand, a
monthly price on another schedule, a card nobody gave permission for.

## When money isn't simple

| Case | What happens |
|---|---|
| The bank says no | One debt, one to-do. The card isn't tried again by itself. The client can pay by link |
| The bank took it and the answer was lost | "Waiting on the bank". Nothing else can take that money: no link, no second charge, no payment by hand. Selestial asks until it knows |
| The card's permission ends | The bill goes out by link |
| The Owner stops charging with one in the queue | It isn't sent. It waits, and is sent once when charging is on again |
| The company is suspended or closing | Nothing is sent |
| A dispute is lost, then won | The bill is owed again, then not. The card isn't charged meanwhile |
| A month's visit is moved past its end or closed late | It is still that month's, on that month's draft or a second one if the first was sent |
| A month paused throughout on a contract | Its fee isn't drafted. The Owner is asked once |

## The check

Every night, and when the Owner presses it, each recurring bill is added up again from its own lines, payments, refunds and credits by
code that shares nothing with what wrote them. One bill at a time: two wrong bills that cancel out are two differences. It finds
totals that don't agree, the same work billed twice, a card charged twice, more given back than was paid, a charge with no answer
after a day, a visit both billed and paid for by a membership, and a month whose visits don't add up.

## The figures

*Fixed monthly fees* are fees that run now, each counted once however many sites it covers. *What came in* is payments less refunds by
the day they happened. *Expected* is an average month at today's prices, in a lighter bar, and never added to what came in. They overlap with
what is owed and on its way, so none is added to another.

## Found and put right on the way

| What was wrong | Now |
|---|---|
| The last month of a plan that ended wasn't billed | The Owner gets a draft |
| A contract for 30 days' payment was sent due in the company's usual 7 | The contract's own terms |
| A contract's fee was drafted for a month paused throughout | The Owner is asked |
