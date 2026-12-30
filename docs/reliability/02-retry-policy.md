# Retry policy

One policy decides what the browser may retry by itself (`src/lib/app/retry-policy.ts`). It is chosen per kind
of operation, never globally, so nothing with an outside effect is repeated by accident.

| Kind | Retries | Delay | Budget | Used for |
| --- | --- | --- | --- | --- |
| `read` | 3 | 1 s → 8 s | 30 s | A read that failed after the server answered |
| `status_check` | 8 | 15 s → 2 min | 10 min | Waiting on an outcome: a payment confirming, a purchase settling |
| `page_load` | 2 | short | short | A page's first data |
| `auth_refresh` | 2 | short | short | Getting a fresh sign-in token |
| `own_choice` | 3 | 0.6 s → 2.5 s | 12 s | A visitor's own choice on a booking page, saved as a value, when the server gave up on it (`src/lib/app/again.ts`). It wrote nothing |
| `side_effect` | **0** | none | none | Payments, messages, agent actions, purchases |
| `validation` | **0** | none | none | The person changes something first |
| `permission` | **0** | none | none | Retrying cannot help |

How the delays work:

- They grow exponentially with **equal jitter**: half fixed, half random. This spreads many browsers apart
  after an outage.
- They stop at whichever comes first: the retry count or the time budget.

## Rules

- **Side effects are checked, never sent again with a new key.**
  - A payment, message or agent action that may have gone through is read back by its own request id.
    Examples: `billingWorkspace.checkPayment` and the purchase confirmation.
  - Where the person presses the button again, the same key is reused (`useRetryKey`), so the server answers
    with the first result.
- **No second layer over Convex.** Convex already re-sends a mutation that never reached the server, with
  the same request. The policy covers only what happens after an answer, and polling.
- **Polling ends.**
  - A status check stops after its budget. The screen then says it is still waiting and offers "Check again".
  - Polling pauses while the tab is hidden.
- **One refresh per company.** Billing refreshes from every screen go through `coalescedRefresh`
  (`src/components/app/billing/use-billing-refresh.ts`), with one in flight and at least 11 s apart. This
  stays under the server's limit of 6 per minute. A `limit` answer counts as "checked recently", not as an
  error.
- **Errors are shown, not swallowed.** A failure that leaves the person waiting shows one calm sentence (from
  `messageOf`). It never shows raw provider or database text.
