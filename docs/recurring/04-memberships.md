# Recurring: memberships

A membership is a monthly plan with a promise attached: a price, how many visits, and the rules on them.

- **Offer** (`membershipOffers`): what is being written. Publishing makes a **version**, which is never edited. A member keeps the
  version they agreed to until they agree to another, from a month that hasn't begun.
- **The plan** (`servicePlans`) books the visits and bills the month, as any monthly plan does. The offer's price must be the
  service's own monthly price, so there is one price and one bill.
- **Benefits** (`membershipLots`, one for each month): given when the month begins, kept for a booked visit, used when it is
  done, given back when it is skipped or cancelled, and gone at the end of the month unless the offer lets them roll over.

`free = given + adjusted - kept - used - gone`, never below zero. Each step is one entry with a key that names what happened, and the
month's counts are written in the same step. Hearing of a cancellation ten times gives one visit back once.

| Case | What happens |
|---|---|
| Two people use the last one at once | One gets it. The other is told there is none left |
| A visit an included one paid for | Can't be invoiced as well, by hand or by itself |
| Paused through the day a month begins | That month is neither billed nor given |
| Ended | The month they paid for is theirs to its end. No more is billed or given |
| A month is refunded | The Owner says whether its unused visits stay. Nothing is refunded from here |
| A new version | From the next month, with how the client agreed. Another price is the Owner's to change first |

Included visits are not money, client credit or Selestial AI credits, and are never shown as any of them.

$399 for 24 months is $9,576: 24 bills, 48 visits given, 48 used (`convex/recurringMembers.test.ts`).
