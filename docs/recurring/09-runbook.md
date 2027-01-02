# Recurring: runbook

Staff see all of this at `/staff/recurring`: counts and company names, never a client, address or amount. *Try again* runs the
schedule's own steps, which can run any number of times.

| What you see | Matters when | Who |
|---|---|---|
| [A charge nobody can confirm](#a-charge-nobody-can-confirm) | Any for an hour | On-call engineer, now |
| [A bill that doesn't agree](#a-bill-that-doesnt-agree) | Any | On-call engineer, now |
| [Payments with nothing recorded](#after-a-restore) | Any, after a restore | On-call engineer, now |
| [Nothing is booked](#nothing-is-booked) | Any for 12 hours | Support, today |
| [Booking is behind](#booking-is-behind) | 3 days behind | On-call engineer, today |
| [A refused charge](#a-refused-charge) | 3 days | Support |
| [A month wasn't given](#a-month-wasnt-given) | A day late | On-call engineer, today |
| [The list is out of date](#the-list-is-out-of-date) | 10 minutes | On-call engineer |
| [Work stopped part way](#work-stopped-part-way) | 30 minutes | On-call engineer |

## Stopping money, first

For one company: the Owner switches off *Charging saved cards*, or from a terminal nothing is needed but
`recurringRecovery:stopCharging`, which does it for **every** company. Nothing new is asked of a bank. What it already has still
arrives. To start again, each Owner switches it on.

## A charge nobody can confirm

The bank was asked and never answered. Nothing else can take that money meanwhile.
1. Open the company's Billing › On its way, and press *Ask the bank*. It asks about the charge that was made and makes no new one.
2. If the bank doesn't answer, look at the provider's status page. `financeStripe:reconcile` asks again every ten minutes.
3. Several at once: stop charging (above) until the provider is well.

Never record the payment by hand while it is unconfirmed. The app refuses it.

## A bill that doesn't agree

1. Stop charging for the company.
2. Open it from Billing › *Check that every bill agrees*. Each line says what the records add up to and what the bill says.
3. Work out that one bill from its payments at the provider. Put the cause right, and press *Check now*. A difference that is gone closes by itself.
4. If the cause is the code, it is an incident (`docs/operations/02-incidents.md`).

## Nothing is booked

1. *Try again* runs booking for every plan.
2. Still nothing: the plan's own task says why (a closed day, an archived service, the switch *Booking visits ahead*).

## Booking is behind

See that `servicePlans:bookAll` and `plans:sweep` ran (Convex dashboard › Schedules). Run them again. Days already booked are left alone.

## A refused charge

Selestial doesn't try a refused card again. The Owner has a to-do. Remind them: the pay link is on the bill.

## A month wasn't given

`memberships:sweep`. Each month is given once, by a key that names it.

## The list is out of date

Only the list is. `recurringSweep:sweep` takes what was lost. To make one company's list afresh: `npx convex run recurringSweep:startRebuild '{"companyId":"<id>"}'`.

## Work stopped part way

`recurringSweep:resume` goes on from where it stopped. It runs every 15 minutes by itself.

## After a restore

The records are as they were at the backup. The bank is as it is now. A visit finished and charged since the backup looks unfinished,
and closing it again would charge the card again. **So these steps come before `restoration:release`.**

1. Lock down, as in `docs/operations/05-recovery-runbook.md`.
2. `npx convex run recurringRecovery:stopCharging '{"reason":"Restored from the <time> backup"}'` until `"done": true`.
3. For each company with saved cards: `npx convex run recurringRecovery:compare '{"companyId":"<id>","since":<backup time in ms>}'`.
   `unmatched` is what the bank took that nothing here names.
4. Release. The office closes those visits again; each gets its bill, and no card is charged.
5. The Owner records each payment on its bill in Revenue as *Other*, with the bank's id (`pi_…`) as its reference.
6. Compare again. When `unmatched` is empty and `unread` is 0, the Owner can switch charging on. Before that the switch refuses.
   For a company without Recurring, `recurringRecovery:allowCharging '{"companyId":"<id>","reason":"…"}'` does it, and refuses the same way.
7. *Check now* in Billing for a few companies.

`convex/recurringRestore.test.ts` follows these steps, and shows that without them the card is charged twice.
