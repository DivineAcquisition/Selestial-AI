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

## Permission

`lib/finance/holdOffer.ts` writes the exact words: the company, what is paid today, the most that may be held, when, what may be
collected and after what, how many tries, what cancelling does, and that it can be taken back. A plan's words also name how often and
the most for each later visit. The box starts empty. The tick is stored with a hash of the words, the quote, the customer, the payment
account, its mode and the version of the company's rules, so a change to any of these unticks it. An older permission to charge a saved
card has no `hold` on it and is never used for one.

Only the customer can agree: on their own booking, or on a private card link (`/c/protect/<token>`) a person sends for a visit the office
booked. The link is signed, for one invoice, ends by itself, and a newer one replaces it. No staff screen, agent or tool can tick a box.

A customer who says no either books as before and gets a pay link, or sends the booking as a request, as the Owner chose.

## When

- **Placed** 24, 48 (the default) or 72 hours before arrival, in elapsed hours, stored in UTC and shown in the company's time zone. A
  booking made closer than that is held as soon as it is confirmed. A visit with no crew yet is treated the same.
- **Tried again** only when the bank said a later try may work: 24 and 6 hours before arrival, never closer than four hours apart, three
  tries in all for one visit, however often it moves. A card the bank refused for good, or one it wants to ask the customer about, goes to the customer at once.
- **Has to last** until 24 hours after the visit ends, which is the time a person has to review it. The deadline is always the one the
  provider gives. A hold that ends sooner, or gives no deadline, is never called protected.
- **Collected** after a person reviews and closes the finished visit, for what is owed then and never more than was agreed. The rest of the
  hold is let go by the provider. An open concern, a dispute, a missing review or a changed account stops it. Nothing is collected to beat
  the deadline.
- **Moved visit:** a hold that still lasts long enough stays. One that doesn't is released first, and a new one is planned. Once the crew
  has begun, a hold is never released because the visit runs long.
- **Cancelled visit:** the hold is released. What happens to the deposit stays a person's decision.

## What people see

| Who | Where | What |
| --- | --- | --- |
| Customer | their booking page, the card link, and one notice each for planned, held, needs you, released and collected | amounts, and what they can do. A hold is never shown as paid |
| Owner | the invoice, the client's Billing tab | everything, the history, and only the actions that would work now |
| Office and Dispatch | the visit's record, Dispatch Board, Calendar's agenda, readiness | one word and what happens next. No amount, no card |
| Cleaner | nowhere | nothing |

Money and staffing stay apart. A refused hold never cancels a visit, takes a crew off it, issues a refund or changes what a cleaner is
paid. The Owner can let the visit go ahead without a hold; who, why and the amount at risk are written down.

## Which agent does what

Nothing here needs an agent, and no agent has a tool that agrees, holds, collects or releases. The records are what they read:

- **Customer Care** has the one open task for a hold that went wrong (`hold:<id>`), with what to do and when it is done.
- **Dispatch** sees readiness, including the reason `payment`, and keeps staffing the visit.
- **Quality and Care** block collecting only by opening a concern on the visit; settling it lets the collection go on.
- **Revenue** owns the invoice, the hold and every action on it.
- **Sales** offers what the published form offers. **Retention** reads the unpaid balance as it always did.

Each step is an event, `payment_hold.<step>`, on the hold, with its company.

## Switches

| Switch | What it does |
| --- | --- |
| `PAYMENT_HOLDS` unset | Off. Nothing is offered or placed anywhere |
| `PAYMENT_HOLDS=test` | Companies on Stripe test accounts only |
| `PAYMENT_HOLDS=live` | Live accounts too, and only with `BOOKING_AUTOMATIC_CHARGES=live` as well |
| `BOOKING_CAPABILITIES_OFF=holds` | Stops new holds for every company |
| Payment Protection in Booking rules (`capabilities.holds`) | One company's own choice. Off until the Owner saves it |

Turning any of them off stops new holds. A hold that is already in place is still collected after its review, or released.

A company that saves nothing keeps what it has. For a business that never saved its booking rules, Protected Booking is shown as the
recommended choice and starts only when the Owner presses Save. Bookings, accepted quotes and saved cards keep the terms they were made on.

## Square

The same decisions, states, words and screens. What differs is only how Square is asked (`convex/lib/finance/holdBanks.ts`) and how a card
gets there (`convex/squareCards.ts`).

- **The card form.** A customer who ticks the box types their card into Square's own form on the booking page. One who leaves it empty, or a
  company without holds, uses Square's checkout page as before. The form gives the page a one-time token, never a number. The token is kept
  only until Square has answered for it.
- **Today's payment.** The deposit is paid with that token and the card is then kept from the payment itself: one card typed, one payment.
  The card is kept before the payment is written down, because a booking is made the moment it is paid and its hold needs the card by then.
  If Square won't keep it, the booking stands, no hold is planned, and the rest is asked for by link.
- **The hold** is a payment Square approves and doesn't complete. Square gives it just under seven days and cancels it by itself at the end.
  Selestial reads the end from Square and never assumes it.
- **Collecting less** takes two requests, because completing takes no amount: the payment is lowered, then completed in exactly that version.
  A card that can't be lowered is left as it is, and a person is asked.
- **A lost answer** is looked for by the reference Selestial gave it, then asked again with the same key. A key Square says was used before is
  never read as a no.
- **A bank that wants to check the customer** asks them for their card again, on the same form. Square has nothing like Stripe's approval form.
- **Tried again by itself:** only for too little available or a spending limit. Square doesn't say which other refusals pass.

**Permissions.** Keeping a card needs `CUSTOMERS_READ` and `CUSTOMERS_WRITE`. A company that connected Square before this has neither, so it is
asked to connect once more, in Booking rules and in payment setup. What it granted is read from Square, not assumed. Its links work meanwhile. Neither is
asked of anybody while `PAYMENT_HOLDS` is unset.

**Disconnecting** is refused while a hold is in place, because Selestial could then neither collect nor release it. When the owner ends access
in Square, a person gets a task, nothing is asked of the customer for money still held, and connecting the same account again picks it up.

**Plans** paid by saved card need Stripe, so with Square a hold covers one visit.

Square's form opens only on HTTPS or `localhost`.

## Paying today with Stripe

Once the box is ticked, today's payment can only be made by card (Apple Pay and Google Pay are cards too). Stripe's form otherwise offers
whatever the company takes, such as Klarna or Cash App Pay, and none of those can be held before a visit.

## Watching it

Look at these in the company's Revenue screen or the Convex dashboard. None of them prints a card, a client secret or a customer's message.

| Watch | Healthy | If not |
| --- | --- | --- |
| `paymentHolds` in `reconciliation_required` for over an hour | none | "Reconciling one hold" below |
| `holdOperations` in flight with a lease that ended over 20 minutes ago | none | the ten-minute sweep isn't running: check the cron and its last error |
| `paymentHolds.nextActionAt` in the past by over 20 minutes | none | the same |
| open tasks with a key that starts `hold:` and are overdue | few | a person has to act; the task says how |
| invoices with `protection` whose hold is ended | none | a bug. Turn new holds off and look at the hold's events |
| Stripe: uncaptured payments with `selestial_hold` in their metadata that no `paymentHolds` row holds as reserved | none | "Reconciling one hold" |

Square sends `payment.updated` for a hold and its collection; it is in the subscription already (docs/finance/square.md).

Stripe's Connect webhook must send `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.canceled`,
`payment_intent.payment_failed`, `charge.captured`, `charge.expired`, `charge.dispute.created` and `setup_intent.succeeded`. A notice is only a
reason to read the payment back. Without notices the sweep still finds the answer, up to ten minutes later.

Each hold has one task and each stage one notice, by key, however often it is looked at.

### Reconciling one hold

1. Open the invoice. **Check with Stripe** reads the payment again and settles most cases.
2. If it still says "Checking with the bank", find the payment in Stripe by the reference in the hold's History, on the account named there.
3. Compare the amount, the account and the status with the invoice:
   - **Uncaptured in Stripe and the work is reviewed:** press Collect. It uses the same payment.
   - **Uncaptured and not wanted:** press Release the hold.
   - **Captured in Stripe:** Check with Stripe writes it on the invoice once. Never record it by hand first.
   - **Cancelled or expired:** Check with Stripe ends it. Then ask by pay link.
   - **Nothing there a day after it was asked:** the hold gives up by itself and asks for another way.
4. Never take a new payment for the visit while a hold says it is checking.

## Rollout and rollback

Nothing here is switched on. Each step needs its own decision, and the step before it to have been quiet.

1. **Sandbox.** `PAYMENT_HOLDS=test` on a deployment that isn't production, with a Stripe test account connected and the webhook above. Go
   through the $300 booking with a real browser and Stripe's own form, and see one real notice of each kind arrive.
2. **Internal pilot.** One company Selestial runs, on a live account, with small amounts. Needs Selestial's go-ahead for real cards.
3. **Opt-in.** Any company that turns it on in Booking rules.
4. **Recommended to new companies** in setup, still reviewed and saved by the Owner.

**Going back:** set `BOOKING_CAPABILITIES_OFF=holds`, or take `PAYMENT_HOLDS` out. No new hold is offered or placed. Holds in place are still
collected or released, so leave the backend as it is until `paymentHolds` has none in `authorizing`, `authorized`, `expiring`,
`capture_pending`, `release_pending` or `reconciliation_required`. To end them early, release each on its invoice. Don't put an older backend
back: stored records hold fields its schema doesn't know, and nothing would collect or release what is held.

## What is checked, and how

| Suite | Layer |
| --- | --- |
| `convex/lib/finance/holdRules.test.ts`, `src/lib/app/protection.test.ts` | the rules alone |
| `convex/paymentHolds*.test.ts` | the app's functions on Convex's in-memory test backend, with a stand-in for Stripe |
| `tests/booking/protection.e2e.ts` | the real website in Chromium at 375, 768 and 1440 px over those functions |
| `tests/journey/protection.journey.ts` | the Owner's, office's and cleaner's screens in Chromium, the same way |
| `tests/stress/protection.stress.ts` | 25 browsers at once, the same way. Run by hand |
| `tests/sandbox/holds.sandbox.ts` | Stripe's own test mode |
| `tests/booking/protectionSquare.e2e.ts` | the website in Chromium with a stand-in for Square's form |
| `tests/sandbox/squareBooking.sandbox.ts` | the website in Chromium with Square's own form and Sandbox |
| `tests/sandbox/squareHolds.sandbox.ts` | Square's Sandbox, asked directly |

| `tests/sandbox/development.sandbox.ts` | the deployed code on Convex's own service (the development deployment), with Stripe's test mode and Square's Sandbox |

The in-memory backend runs one mutation at a time. How a deployment behaves when changes collide is checked by the last one only. It needs
`CONVEX_DEV_DEPLOY_KEY`, refuses any deployment but development, makes made-up companies of its own and is run by hand, one part at a time.
Development needs `PAYMENT_HOLDS=test`, `api.stripe.com,connect.squareupsandbox.com` in `SANDBOX_ALLOWED_HOSTS`, and the made-up owner on
its access list. A person can make five companies a day.

It also runs on Convex's own backend on one machine (`CONVEX_AGENT_MODE=anonymous npx convex dev`, then `HOLDS_LOCAL=<its folder>`), which
disturbs nobody. With a relay in front of Stripe that drops answers, that is where a lost answer while collecting was checked, and a refund
of what a hold collected, a hundred repeated notices and a hold that ended at Stripe by itself.

**Not checked anywhere yet:** a company's real sign-in to Square, webhooks delivered over the internet (development passes its own on to
production, `MOVED_TO`), Stripe's own approval window for a bank that asks the customer, and any live card.
