# Booking offers: setting them up, turning them off, and what is still to be checked

How each part works is in `00-architecture.md`, sections 10 to 15. This is the short list for the person switching it on.

## What works, and what it still needs

| | Works from booking to records | Stays a request | Before real customers use it |
| --- | --- | --- | --- |
| One visit, a payment per service, rooms, same-day, waitlist, links | Yes | Estimates, walkthroughs, sizes past online prices, preferred times | Nothing more |
| Two visits sold together | Yes, on one invoice | When no time can be kept | Nothing more |
| The rest charged to the saved card | Yes, with a stand-in for Stripe | Never: without the customer's yes it goes by pay link | The Stripe pass below |
| Plans that start online, paid by link | Yes | Everything the Owner hasn't set up, packages without a schedule, extras on a package | Nothing more |
| Plans that start online, paid by card | Yes, with a stand-in for Stripe | The same | The Stripe pass below |
| Credit | Yes | Never used on a request | Email connected, so codes can be sent |
| Referrals | Yes | Not counted for a request | A promotion approved in Services, if new customers get one |

Square takes today's payment for all of these. It keeps a card only for a hold the customer agreed to (docs/finance/payment-protection.md), so other later amounts go by pay link.

## Setting up

Each is off until the Owner turns it on. All of them are in **Booking rules**; none changes a published form until that form is
published again.

1. **Two visits:** turn on *Two visits sold together*. On the form, under Services, add the offer: both services, the discount on
   each, the days between and its payment. Test it, then publish.
2. **The rest after the visit:** turn on *Charge the rest after the visit*, then the box on the deposit policy. The card is
   charged after you review the finished visit.
3. **Plans:** turn on *Recurring visits and monthly plans*. On a service's card, turn on *Start it online*, choose how later amounts
   are paid, and write how a customer ends it. Publish. The form's checklist says what still stands in the way.
4. **Credit:** turn on *Customers can use their credit*. Give credit on a client's **Billing** tab.
5. **Referrals:** turn on *Referrals*, set the reward and how long it lasts, and choose an approved promotion for new customers, or
   none.

## Before cards are charged later on real accounts

Saved cards are charged only on Stripe test accounts until `BOOKING_AUTOMATIC_CHARGES=live` is set. Until then companies on live accounts
aren't offered it, and later amounts go by pay link. These were checked only against a stand-in, so check each once in Stripe's test
mode, on a connected account:

- a card is saved with the first payment, on the company's own account, and not on Selestial's
- a later charge goes through without the customer there
- a card that asks for 3-D Secure on the later charge is declined once and sent to the pay link
- a declined card does the same, and opens one task
- the notice for a later charge arrives, and the invoice is paid once

## Turning it off

- **One company:** turn the switch off in Booking rules. New customers stop seeing it at once.
- **Every company:** add the names to `BOOKING_CAPABILITIES_OFF` (`pairs`, `plans`, `auto_balance`, `credits`, `referrals`, `holds`).
- **What was already bought carries on.** Paid bookings are confirmed, even when the payment arrives after the switch. Plans keep their
  visits and are paused or ended in Clients. Finished work is still invoiced. Credit already used stays used.
- **Going back to the site before this:** promote the older site and leave the backend as it is, the usual way
  (`docs/operations/05-recovery-runbook.md`). The new backend answers the older site, and plans and open balances keep being
  billed. Turn the switches off first, because the older pages can't show what these offers ask a customer to agree to.
- **Don't put the older backend back.** Once anything here has been used, stored records hold fields the older schema doesn't
  know, and Convex refuses a schema its records don't fit. There is no migration to undo; use the switches instead.

## Compatibility

Old drafts, published versions and open sessions read as they did. New arguments are optional, so a page open during a release keeps
working. A package plan a manager made before this keeps the visit price it was given then, which could be the whole monthly fee: check
those by hand in Clients.
