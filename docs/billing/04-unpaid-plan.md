# When the Selestial plan isn't paid

The owner decided these rules on December 8, 2026. They replace the November 20, 2026 rules (lock after 2
failures, cancel after 30 days locked):

- try to collect once a day, 3 times;
- lock the workspace 7 days after the first failure;
- keep the company's systems running for 7 days after the lock, then stop them;
- the Owner must pay the past-due amount to get back in;
- Selestial never cancels an unpaid plan by itself.

| When | What happens | Who is told |
| --- | --- | --- |
| Day 1: 1st failed attempt | Nothing changes. A banner in the workspace shows the amount, the next try and the day it locks. | The Owner, by email (`plan_access`, "first_failure") |
| Day 2: 2nd attempt | Nothing changes. | No one |
| Day 3: 3rd failed attempt | Nothing changes. Selestial tells the Owner the day the account locks. | The Owner ("lock_soon") |
| Day 7, still unpaid | **Locked.** The team can't open the workspace until the past-due amount is paid. Agents, integrations, booking pages and links **keep running**. | The Owner ("locked"); staff see it under Staff › Unpaid plans |
| 7 days locked (day 14) | **Systems stop.** Every agent is paused, and the developer API and knowledge upkeep stop. Customer-facing pages keep working. | The Owner ("stopped") |
| Paid at any point | Everything reopens at once. Agents go back to exactly what the Owner had paused before. | The Owner ("reinstated") |
| Never | Selestial does not cancel the plan by itself. Staff can choose to cancel a locked plan for non-payment (below). | No one |

The lock follows the calendar: it comes 7 days after the first failure, from Stripe's own event time,
whatever the number of attempts Stripe made. If a failure is reported after those 7 days have already passed
(a late or replayed event), the account locks at once. The hourly sweep (`billingLock.sweep`) locks accounts
and stops systems.

## What a lock does

- **Locked:** every company function refuses with `billing_locked`, except the few marked `whileLocked`:
  - `billingLock.status`
  - `billing.openBillingPortal`
  - `billing.intent`
  - `billing.refresh`

  The app shows the payment screen (`src/components/app/billing/locked.tsx`) instead of the workspace.
- **Still running while locked:** agents, the developer API, knowledge upkeep, booking pages, quote and payment
  links, the cleaner portal, delivery reports and the records.
- **Stopped 7 days later** (`companies.billingStoppedAt`):
  - All agents are paused through the company's own `pausedAgents`. Every place that honors a pause (the
    sending policy, permissions, each agent's own work) also honors the stop. The Owner's earlier choices are
    saved on the invoice's record and put back.
  - The developer API answers `plan_inactive`.
  - Knowledge sources are no longer re-read.
  - Customer-facing pages and records keep working, and nothing is deleted.
- **Admin Support Sessions** are not affected, so staff can still help.

The Owner sees:

- the amount;
- the card issuer's reason;
- Stripe's hosted payment page ("Pay now");
- "Update card" (Stripe's billing portal);
- "I've paid, check again".

Everyone else sees who the Owner is. The screen reopens on its own when the payment arrives, because the
lock is read live.

## How Selestial learns about it

Stripe sends signed events from Selestial's own account to `/webhooks/stripe-billing`, verified with
`STRIPE_BILLING_WEBHOOK_SECRET`. The events used are:

- `invoice.payment_failed`
- `invoice.paid`
- `invoice.voided`
- `invoice.marked_uncollectible`

Only invoices for a subscription count. One-off purchases are paid on the spot.

The company is found from the Autumn customer id (`company_<id>`), looked for first in the invoice's or the
subscription's metadata and then on the Stripe customer (read with `STRIPE_SECRET_KEY`). That id is then
checked against Selestial's own billing record. An event no company can be found for changes nothing and is
kept in `billingWebhooks` as `stripe.<type>.unmatched` for staff.

## Setup (the Owner, in Stripe)

1. **Webhook.** In Stripe › Developers › Webhooks, open the endpoint pointing at the production backend's
   `/webhooks/stripe-billing`.
   - Tick `invoice.payment_failed`, `invoice.paid`, `invoice.voided` and `invoice.marked_uncollectible`,
     alongside `charge.refunded`.
   - Create the endpoint if it doesn't exist, and put its signing secret in `STRIPE_BILLING_WEBHOOK_SECRET`
     on the production backend.
2. **Retries.** In Stripe › Billing › Revenue recovery › Retries, choose a **custom retry schedule** with
   2 retries, each **1 day** after the previous attempt. That gives 3 attempts on days 1, 2 and 3.
3. **After the last retry.** Set it to **leave the subscription past due**, not to cancel it or mark it
   unpaid. Selestial never cancels by itself, and the lock here is what applies.

These are dashboard settings that nothing here can change. They were not changed as part of this work.

## Canceling for non-payment (staff only)

Staff holding `billing.adjust` can cancel a locked, unpaid plan from Staff › Unpaid plans, with a written
reason (`billingLock.cancelForNonPayment`). It is never automatic. When staff cancel:

- the plan is canceled in Autumn (`cancel_immediately`);
- the Owner is told ("canceled");
- a texting number that is still set up becomes a staff work item;
- the Privacy Notice's 90-day deletion clock starts. Nothing is deleted.

## Not verified against the real services

This was tested against stand-ins (`convex/billingLock.test.ts`). These were not observed live:

- **Where Autumn puts its customer id on Stripe objects.** The code reads `autumn_customer_id`, `autumn_id`
  and `customer_id` from the invoice, subscription and customer metadata. If live events show up as
  unmatched, check the metadata key first.
- **Autumn's `cancel_immediately` action** on `/v1/billing.update`.
- **The Stripe retry settings above.**

## Staff

Staff › Unpaid plans lists locked accounts with the days left until their systems stop. Staff holding
`billing.adjust` can:

- lift a lock with a reason that is recorded (when it was paid another way, or locked by mistake);
- cancel a plan for non-payment (above).
