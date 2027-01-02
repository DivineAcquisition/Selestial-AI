# Recurring: changing a plan

`recurringChanges.preview` reads and returns; `servicePlans.*` or `plans.*` changes. Both use the same functions to find the visits, so
what is shown is what happens.

| Change | Clients plan | Sales plan | What moves |
|---|---|---|---|
| Skip one visit | `servicePlans.skipVisit` | `plans.skipVisit` | That visit is cancelled and its day isn't booked again |
| Move one visit | `jobs.reschedule` | `jobs.reschedule` | The visit. The series keeps its days |
| This and the ones after | `servicePlans.changeSeries` | `plans.changeFuture` | Visits from that day on. Earlier ones stand |
| Pause | `servicePlans.pause` | `plans.pause` | Visits in the pause are cancelled. Invoices already sent stay due |
| Start again | `servicePlans.resume` | `plans.resume` | Booking ahead begins again |
| End | `servicePlans.end` | `plans.end` | Visits after the last day. Visits before it go on being booked |
| New price | `servicePlans.changePrice`, Owner only | `plans.changeFuture` | From its day on. It comes from Services, never from the browser, and needs how the client agreed |

## When two people change one plan

Each change carries the revision the person saw (`revision`, or `currentVersion` and `changes` for a Sales plan) and the visits. The
first to arrive wins; the others are told "This plan changed after you opened it" and see it as it is now. On a real
backend, 1,000 edits in rounds of 50 had one winner in every round.

## Dates

- Every 14 days is 26 visits a year; twice a month is 24. Every 4 weeks is 13; monthly is 12. They have different names everywhere.
- Monthly on the 31st is the last day of a shorter month, and the 31st again when there is one.
- A visit at 10:00 is at 10:00 on the wall on both sides of a clock change.

`convex/recurringDates.test.ts` checks 12 schedules over 26 months against a calendar that shares no code with the app.

## Found and put right on the way

| What was wrong | What happened | Now |
|---|---|---|
| Calendar worked out every-2-weeks Sales plans from the last change, not the first visit | After a change of time alone it showed the wrong weeks | From the plan's own first week |
| A Clients plan told to end in eight weeks stopped booking at four | Visits in between were never made | It runs until its day, from its own page, Retention and Care |
| A plan's chosen cleaners were never passed to its visits | Nobody was asked first | They are |
| Changes made through Retention or Care | Recurring would have shown the plan as it was | They are followed like any other |
