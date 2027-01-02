# Before and after, event by event

"Before" is `main` at `4ecc44a7`, the code this is merged onto. **Release** means the change ships with the code. **Switch** means it is off until
`VISIT_NOTICES=on` and the Owner turns the company's notices on (`00-architecture.md` §6).

## Customers

| Event | Before | After | |
|---|---|---|---|
| Request sent from a booking page | An acknowledgement, only if "Tell the office" was on; the office was told nothing (`lib/booking/handoff.ts`) | Two switches, each for its own message. A form keeps what its customers get today | Release |
| Booking confirmed | Email with a bare link, under whichever of five name rules that path used | Email under the public name, "Your Thursday cleaning is confirmed with …", arrival window, "Manage booking" button, how to prepare on the page | Release |
| Booking confirmed, by text | None | Optional text, once for the purchase, naming both visits of a pair; stands aside when Sales texts | Switch |
| A second message about a booking | Closed the private link in the first (`lib/booking/messages.ts`) | Each message has its own link; closing the booking closes them all | Release |
| Booking left unfinished | A person pressed a button | May also go by itself, once, only with recorded marketing consent, a mailing address and a way to stop | Switch |
| Time held for a deposit | Nothing before it ended, nothing after | "Holding until …" from the hold's own time; "no longer holding" only after it really ended | Switch |
| Visit moved, from Calendar | A yes/no tick; the words shown inside a sentence | The exact message on its own, then Tell / Already told / Not from here. A visit moved twice before anything went is told once, from the time they knew | Release |
| Visit moved, from Jobs, Sales, Dispatch, API | Nothing said, and no way to say it | The same preview and choice in the app; the API and approvals follow the company's own rule | Release / Switch |
| Visit cancelled | Nothing, on any path but Care's | Preview and choice; if it can't go, the cancellation stands and one to-do is made | Release |
| Plan skipped, paused, resumed, ended, re-timed (both plan systems) | "Nobody is messaged. Tell the client yourself." | One message for the whole change, shown first | Release |
| Reminders | Only from a published workflow | Early (one-time), day before, morning (only if none is known to have arrived), arrival window | Switch |
| On the way | None | Only from the cleaner's own word, in time for the window; "one of your 2 cleaners" on a crew. While it is on, their job page has "I'm on my way" from four hours before | Switch |
| Running late | A draft inside a to-do; Dispatch's permission was never read | Ask first / act and report / act alone, passed on before the window ends | Switch |
| The cleaner whose arrival time they were given can't come | If a draft was open, the to-do says to tell them who comes instead. If the client had already been told, nothing | The same, and a to-do when they had been told | Switch |
| Arrived | None | Once, from the first check-in | Switch |
| Visit finished | None | Email after a manager's review; never while they have a concern open | Switch |
| How did it go | After a first visit, even with a complaint open | Never while a concern is open (**Release**). Also when the service changes, once in a while, or every visit; stops after three with no answer | Switch |
| Invoices, reminders to pay | Revenue | Unchanged. The email carries the new footer | Release |

## Cleaners

| Event | Before | After | |
|---|---|---|---|
| A Sales plan changed and their accepted visits went (`lib/sales/plans.ts`) | **Never told**: they would have travelled | One text naming every date, "please don't travel" | Release |
| A service plan changed | One text for each visit | One text for all of them | Release |
| An accepted visit moved | "The job you accepted has moved" | Names the old time and says not to go then | Release |
| An offer withdrawn that never reached them | Told an offer they had never seen was withdrawn | Nothing | Release |
| Assignment accepted | Text | The same text, and optionally an email with no pay and no access code | Switch |
| Report missing | Nothing after check-in | Asked once, then a manager | Switch |
| Report approved | Nothing | A text after a manager's review; never for a visit closed without one | Switch |
| Payment recorded | A statement when the Owner sends one | "Recorded as paid", from the Owner's own confirmation, no amount | Switch |
| Payment failed or reversed | The Owner is told | Also the cleaner, once, only when real money had left. Can be turned on only for a company whose payouts are connected; anywhere else it says so | Switch |

## Office

| Event | Before | After | |
|---|---|---|---|
| New request | A to-do in Sales | The same to-do, and an email to people who take them | Switch |
| Request for today or tomorrow | The same | Also a text to people who confirmed their phone; raised once more if nobody picks it up | Switch |
| Booking confirmed online | On the board | Optional email, once | Switch |
| A customer's update waits too long, or couldn't go | Nothing | The backup person, or every Owner and Manager | Switch |
| No check-in, no-show, cover, cases, approvals | The member router | Unchanged | – |

## Every notice, in full

**Key** is what makes it happen once: one row for the rule, that key and that person. "Text, then email" tries the second only
after a definite failure, never after STOP. All of them need the recipient's agreement for that channel, stop at a STOP, a
bounce or a spam report, and wait for sending hours, except where the row says otherwise. Files are under `convex/lib/`.

### Customers

| Notice | What sets it off | Who owns it | Channel | When, and until when | If it can't go | Key |
|---|---|---|---|---|---|---|
| `booking_confirmed` | Booking confirmed and anything due paid: `booking/handoff.ts`, `bookings.ts` | Booking. Stands aside when Sales texts | Text, beside the email | At once, until the visit | Nothing more; the email stands | booking session or booking |
| `visit_moved` | `jobs.reschedule`, `calendarMoves.moveVisit`, Care: `notices/visitChange.ts` | Whoever moved it. Care's reply when Care did | Text, then email | At once, until the visit | One to-do with a time | visit + move number |
| `visit_cancelled` | `jobs.cancel`, Care: `notices/visitChange.ts` | The same | Text, then email | At once, until the visit | One to-do | visit |
| `plan_changed` | `servicePlans`, `plans`, Retention, an approved price change. Newer news replaces what hasn't gone: `notices/planNews.ts` | The same. The client's own page or Care when they asked | Text, then email | At once | One to-do | plan + revision |
| `reminder_early` | The five-minute look: `notices/dayOf.ts` | A published workflow that has the visit, else this | Text, then email | 3 days before (2 to 4), one-time visits | Later reminders speak for themselves | visit + start time |
| `reminder_day_before` | The same | The same | Text, then email | 24 hours before (12 to 48), until 3 hours before | The same | visit + start time |
| `reminder_morning` | The same, only when no earlier one is known to have arrived | The same | Text, then email | 4 hours before (3 to 8), until 1 hour before | The same | visit + start time |
| `reminder_arrival` | The same | The same | Text | 60 minutes before (30 to 170), until the start | Nothing | visit + start time |
| `on_the_way` | The cleaner's own "on my way", in time for the window: `dispatch/live.ts` | This | Text | At once, until they arrive | Nothing | visit + start time |
| `running_late` | An estimate past the window: `dispatch/live.ts` | Dispatch's permission decides | Text, then email | At once, or when approved; passed on after 5 minutes (1 to 30) or half the window left | One to-do, then the backup person | visit + cleaner + arrival time |
| `arrived` | First check-in | This | Text | At once, for an hour | Nothing | visit + start time |
| `visit_summary` | A manager reviews and closes: `notices/crew.ts` | This. Not while a concern is open | Email | At once, for 3 days | Nothing | visit |
| `booking_recovery` | Quiet for a while: `booking/recovery.ts` | Booking | Email. Needs marketing consent, a mailing address and unsubscribe | 4 hours after (1 to 72) | Not tried again by itself | booking session |
| `hold_expiring` | The hold's own end: `notices/booking.ts` | Booking | Text, then email | 4 hours before (1 to 24) | Nothing | hold |
| `hold_released` | The hold ended unpaid | Booking | Text, then email | At once | Nothing | hold |
| Feedback | `retention/messages.ts` | Retention | As Retention's settings | After the first visit; later ones as the Owner chose | Stops after three with no answer | visit |

**Two kinds of hold.** `hold_expiring` and `hold_released` are about a *time* kept while a booking waits for its deposit, and stop
once the booking is confirmed (`notices/booking.ts` `aboutHold`). Payment Protection's notices are about *money* set aside on a
card, which starts only when a visit is confirmed (`finance/holds.ts` `openHold`, `finance/holdNotices.ts`). With both
`VISIT_NOTICES` and `PAYMENT_HOLDS` on, each side sends only its own, and one booking is never in both at once.

### Cleaners

| Notice | What sets it off | Channel | When | If it can't go | Key |
|---|---|---|---|---|---|
| Dispatch's own texts (offers, confirmations, reminders, taken off) | `dispatch/*` | Text | Unchanged. Several dates in one change are one text: `dispatch/displaced.ts` | A to-do in Dispatch | assignment |
| `assignment_email` | Accepting a visit | Email | At once | Nothing; the text stands | assignment |
| `completion_missing` | Visit over, checked in, not reported | Text, then email | 45 minutes after (15 to 240) | A manager's to-do | assignment |
| `report_approved` | A manager reviews and closes | Text, then email | At once | Nothing | assignment + review round |
| `pay_sent` | The Owner confirms it paid | Text, then email | At once | Nothing | payment |
| `pay_problem` | A provider reports it failed or reversed after money left: `payRelease.settleNotPaid` | Text, then email | At once | An Owner's to-do | payment |

### Office

These go to members under each person's own notification settings (`notify/route.ts`), and by text only to a phone they
confirmed.

| Notice | What sets it off | Who | Channel | When | Key |
|---|---|---|---|---|---|
| `office_request` | A request from a form with "Tell the office" on | People who take requests | Email | At once | request |
| `office_urgent_request` | The same, for today or tomorrow | The same, then the backup person | Email and text | At once, and once more after 30 minutes (5 to 240) if nobody picked it up | request + stage |
| `office_booking_confirmed` | A booking finished online | The same | Email | At once | booking |
| `office_update_overdue` | A draft waits too long, or something critical couldn't go | The backup person, else every Owner and Manager | Email and text | At once | notice + stage |

## Where the code disagreed with the brief's audit

The audit was made at `5ddc38f6`. `main` moved a long way during this work and was merged in at `4ecc44a7`.

- `main` fixed two audited defects by itself: a move back to an earlier time that told nobody, and a late draft left open after
  the cleaner arrived or left. This keeps both behaviours. Of the 14 regression checks, ten
  still fail on `main` for what it does, and an eleventh only for its wording.
- Contractor payouts arrived on `main`, off everywhere. A failed payment now has an event to read, so that notice exists,
  behind the same settings. It says nothing about test money or about a payment stopped before it left.
- A visit can be on its own address's clock. Every notice to a client or cleaner uses it, and names the zone when it differs.
- The displaced-crew gap was wider than described: Sales plans told nobody at all, while service plans sent a text for each
  visit.
- Feedback was requested during open complaints.
- A held workflow reminder could go out naming the time before a move. It is now checked as it goes (Release).
- No white-label entitlement exists, so there is nothing that would remove the attribution.
- Selestial never records whether a link was opened, by design. The cap on repeats uses answers instead.
