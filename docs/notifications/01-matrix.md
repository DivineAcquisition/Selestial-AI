# Before and after, event by event

"Before" is `main` at `311c134`. **Release** means the change ships with the code. **Switch** means it is off until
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
| Visit moved, from Calendar | A yes/no tick; a move back to an earlier time was dropped as a duplicate | The exact message first, then Tell / Already told / Not from here | Release |
| Visit moved, from Jobs, Sales, Dispatch, API | Nothing said, and no way to say it | The same preview and choice in the app; the API and approvals follow the company's own rule | Release / Switch |
| Visit cancelled | Nothing, on any path but Care's | Preview and choice; if it can't go, the cancellation stands and one to-do is made | Release |
| Plan skipped, paused, resumed, ended, re-timed (both plan systems) | "Nobody is messaged. Tell the client yourself." | One message for the whole change, shown first | Release |
| Reminders | Only from a published workflow | Early (one-time), day before, morning (only if none is known to have arrived), arrival window | Switch |
| On the way | None | Only from the cleaner's own word, in time for the window; "one of your 2 cleaners" on a crew | Switch |
| Running late | A draft inside a to-do; Dispatch's permission was never read; the draft stayed after the cleaner arrived | Ask first / act and report / act alone, passed on before the window ends, closed on arrival or replacement. The closing is **Release** | Switch |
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
| Payment failed | Nothing | Listed as not available: no payout provider is connected, so nothing can know | – |

## Office

| Event | Before | After | |
|---|---|---|---|
| New request | A to-do in Sales | The same to-do, and an email to people who take them | Switch |
| Request for today or tomorrow | The same | Also a text to people who confirmed their phone; raised once more if nobody picks it up | Switch |
| Booking confirmed online | On the board | Optional email, once | Switch |
| A customer's update waits too long, or couldn't go | Nothing | The backup person, or every Owner and Manager | Switch |
| No check-in, no-show, cover, cases, approvals | The member router | Unchanged | – |

## Where the code disagreed with the brief's audit

The audit was made at `5ddc38f6`. Two merges since then touch only Pipeline and Team Pay.

- The displaced-crew gap was wider than described: Sales plans told nobody at all, while service plans sent a text for each
  visit.
- Feedback was requested during open complaints.
- A held workflow reminder could go out naming the time before a move. It is now checked as it goes (Release).
- No payout provider is connected, so "payment failed" has no authoritative event to read.
- No white-label entitlement exists, so there is nothing that would remove the attribution.
- Selestial never records whether a link was opened, by design. The cap on repeats uses answers instead.
