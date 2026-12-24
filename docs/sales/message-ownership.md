# Who sends what around a Selestial sales call

> Since December 24, 2026 GoHighLevel is no longer Selestial's CRM, and it is retired by default (`convex/lib/growth/policy.ts`).
> Where the table names it, nobody sends that message until the demo follow-up or a journey for it is live. HQ › Sales › Booking
> connections shows which.

Selestial's **own** sales calls. A cleaning company's HighLevel connection is a different thing and nothing here touches it.

| Moment | Owner today | Could also send it | Switch |
| --- | --- | --- | --- |
| Booking confirmation | Cal.com | Demo follow-up `confirmation` | `demoSequenceSettings.owners.confirmation` |
| Reminders | Cal.com | Demo follow-up `reminder_day`, `join` | `owners.reminder_day`, `owners.join` |
| Pre-call preparation | GoHighLevel, stages 3–4 | Demo follow-up `prep`; Growth journey on "booked" | `founder.prep`; the journey's mode |
| Cancellation and rebooking | GoHighLevel, stage 5 | Growth journey on "cancelled" | the journey's mode |
| No-show recovery, only after the host confirms it | GoHighLevel, stage 6 | Demo follow-up `no_show`; Growth journey on "no_show" | `founder.no_show`; the journey's mode |
| After the call | GoHighLevel, stages 7–8 | Demo follow-up `recap`, `check_in`; Growth journey | `founder.recap`, `founder.check_in` |
| Checkout follow-up | GoHighLevel, stage 9 | Growth journey on "checkout_sent" | the journey's mode |
| Welcome after payment, onboarding | Selestial (product) | Growth journey on "paid" | the journey's mode |

HQ › Sales › Settings › Bookings works this out from what is switched on now (`convex/lib/growth/ownership.ts`) and
marks a moment with two live senders. Selestial can't see inside GoHighLevel or Cal.com, so for those it says who is
*meant* to send and never that they did.

## Before the Cal.com connection goes live

Cal.com bookings did not reach the pipeline between December 9, 2026 and this change, so GoHighLevel's stage workflows
have had nothing to act on for them. Once this is deployed, each new Cal.com booking moves its opportunity to
**3. Call Booked**, and any GoHighLevel workflow that is active on that stage will message the prospect. In the
GoHighLevel sub-account, before merging:

1. Open every workflow triggered by a stage of "Selestial — User Acquisition". Decide which stay on.
2. Switch off any that repeats Cal.com's confirmation or reminders.
3. Leave Growth in dry run and the demo follow-up off, as they are, unless GoHighLevel's copy of that step is off.
