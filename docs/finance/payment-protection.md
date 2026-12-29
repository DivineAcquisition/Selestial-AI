# Payment Protection

A company can reserve an agreed amount on a customer's card before a visit and collect what is owed once the finished visit was
reviewed. This is the company's customer money, on the company's own connected account. It has nothing to do with Selestial's own
subscription, its $1.00 card check (`convex/billingCardCheck.ts`), or what a cleaner is paid.

Off everywhere until `PAYMENT_HOLDS` is set. See "Switches" and "Rollout and rollback".

## The $300 booking

| Moment | Paid | Held | Still owed | What Finance says |
| --- | --- | --- | --- | --- |
| Booked, $75 deposit received | $75 | $0 | $225 | Deposit paid. Hold scheduled |
| 48 hours before arrival | $75 | $225 | $225 | Deposit paid. Protected |
| Crew reports the visit done | $75 | $225 | $225 | Waiting for review |
| Reviewed and closed | $300 | $0 | $0 | Paid |

A hold is never money received. It is not in `totals.paidCents`, starts no payout, receipt, conversion or referral, and never makes an
invoice paid.

## The first second collection

`paymentFacts` read a Stripe payment in `requires_capture` as "waiting for the customer". An automatic payment that waits for the
customer is treated as refused, so the rest was asked for by pay link while the bank still held it
(`convex/paymentHoldsFirst.test.ts`, failing before this work). The next one is `savedCard.collect`: the reviewed visit would have
started a new charge beside the reservation.

## Records

| Table | One row for | Why |
| --- | --- | --- |
| `paymentAuthorizations` (reused) | what the customer agreed to | `hold` is present only when the words they ticked named an advance hold. An older permission has none and is never used for one. |
| `paymentHolds` | one obligation: one visit and the invoice that bills it | state, revision, amounts, provider references, deadline, next action |
| `holdOperations` | one logical request to the provider: authorize, capture or release | request key, lease, tries, outcome. Kept, never reused for another request |
| `cardForms` | one card form a customer opened: to save a card, or to approve a hold themselves | client secret only while it is open |
| `protectionLinks` | one expiring private link to authorize or change a card | signed, scoped to one obligation, revocable |
| `payments` (reused) | the capture | written as `processing` before the provider is asked, so the pay link, cash entry and the finance sweep see it |

`invoices.protection` names the live hold while nothing else may ask for the money: `scheduled`, `held` or `settling`. While it is there
`amountRequested` is zero, so the pay page, reminders, chat and the client's record all agree without knowing about holds.

## States

| State | Means | May become |
| --- | --- | --- |
| `scheduled` | agreed; nothing asked of the bank yet | authorizing, action_required, failed, not_needed |
| `authorizing` | the provider is being asked | authorized, scheduled, action_required, failed, reconciliation_required, captured, released, expired |
| `action_required` | the customer has to do something | scheduled, authorizing, failed, not_needed, reconciliation_required |
| `authorized` | the provider confirms the amount and its deadline | expiring, capture_pending, release_pending, released, expired, captured, reconciliation_required |
| `expiring` | held, but the deadline is close, unknown, or before the review can finish | authorized, capture_pending, release_pending, released, expired, captured, reconciliation_required |
| `capture_pending` | the provider is being asked to collect | captured, authorized, expiring, released, expired, reconciliation_required |
| `release_pending` | the provider is being asked to let go | released, expired, captured, reconciliation_required |
| `reconciliation_required` | the answer was lost or doesn't match. Nothing else is started | any state the provider confirms, action_required, scheduled, failed, not_needed |
| `released`, `expired` | the provider confirms the money is the customer's again | scheduled (a moved visit), action_required, not_needed |
| `failed` | no more tries; the balance is asked for another way | scheduled, authorizing, action_required, not_needed |
| `captured` | collected on the original invoice | none |
| `not_needed` | nothing was reserved and nothing will be | scheduled (the visit was restored) |

Only a provider answer moves a hold to `authorized`, `captured`, `released` or `expired`. A review block (`block`) sits beside the state:
a hold can be authorized and blocked. "Protected" is shown only for `authorized` with a known deadline after the review is due, an
answer read from the provider, and at least the balance owed.

## Once

`look` is the only place that decides what happens next. It reads the invoice, the visit, the permission, the company's switches and the
hold again, in one transaction, and writes the operation before the provider is asked. A hold has at most one operation in flight; while
there is one nothing else starts. Every try of an operation carries the operation's own request key. A lost answer leaves the operation
`unknown`: it is looked up, or asked again with the same key. A capture that timed out never becomes a new charge.
