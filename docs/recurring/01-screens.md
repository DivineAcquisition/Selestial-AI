# Recurring: the screens

`/app/recurring`, after Clients in the menu. It opens for everyone in the company; money only for whoever has Revenue.

| Page | Answers | Main press |
|---|---|---|
| Overview | How many run, what is coming, what needs someone, what came in | New plan |
| Plans | Every plan, one line each, by state, schedule, way to pay, client or address. The one picked opens beside the list | New plan |
| Visits | Today, tomorrow, 7 or 30 days, without a cleaner, and days nobody has agreed | New plan |
| Billing | Scheduled, drafts, owed, on its way, paid, didn't go through, credits and refunds; and the check that each bill agrees | New plan |
| Memberships | What is offered, its versions, who has it | New membership |
| New plan | Client and service, schedule, billing, check and start. Saved after each step | Start the plan |
| Settings | One switch for each thing that may run. The Owner's | |
| `/c/plan/<token>` | The client's own page: next visits, their plan, their bills if the Owner allows, and what they may ask for | |

## Walkthrough

1. **First visit.** "Show my plans" makes the list. Until it is ready the page says so and shows no zero.
2. **Overview.** Each of the four counts opens the list it counts. *Needs you* is above the chart on a phone. Every line says what
   is wrong in one sentence and has the press that fixes it: find someone, look at the bill, agree a day.
3. **A plan beside its list** (420 to 480 px; the whole screen on a phone, with a way back). Plan, Visits, Billing, Activity. The
   address holds the plan's id and nothing about who or where.
4. **Changing it.** Each change says first how many visits it touches, what is billed, who is told and when service is next. If
   somebody else changes the plan meanwhile, what is shown follows, and a stale press is refused.
5. **This visit, this and the ones after, or all of them.** One visit: skip or move. From a day on: a new time or schedule. All: pause or end.
6. **Billing's presses are different things:** look at the invoice, send the pay link, ask for another card, ask the bank what
   happened, stop charging the card. None of them is hidden behind another.

## States

Loading (the page's own shape), empty, nothing matches these filters, not ready yet, gone ("This record cannot be opened", with the
list still beside it), not yours to see, switched off, partly done (which visits couldn't be booked, and why), waiting on the bank,
and offline (the app's own bar). A figure that isn't known says so and is never $0.00.

## Checked

`tests/journey/recurring.journey.ts` opens the real screens over the real functions at 320, 390, 768, 844, 1024, 1440 and
1920 px, and uses the keyboard alone: Enter opens a plan, Escape closes one layer, and focus goes back to what opened it. `sound()`
fails a page that scrolls sideways, has a control without a name, a press under 44 px on touch, or text that doesn't reach 4.5:1.
