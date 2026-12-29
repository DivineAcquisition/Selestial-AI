# The Pay run page

Finance → Team Pay → Pay run (`/app/finance?tab=team-pay&view=run`). Built December 29, 2026 from the owner's choice of design
**6B, "From the top"**: what the company has across the top, and a ribbon falling to a card for each person, as thick as their pay.
How money moves is in [company-ach.md](company-ach.md); what an Owner does is in [company-ach-owner.md](company-ach-owner.md).

## What the page answers

| When | Headline | Panel | Ribbons |
| --- | --- | --- | --- |
| The company's Stripe balance covers everyone | "You can pay everyone." ("4 people" when someone else is waiting) | The cleared balance, when it was checked, what is still clearing or set aside | Solid |
| It doesn't | "$288 short to pay everyone." | How to add funds, Check again, Pay some of them | Dashed and empty |
| Stripe can't confirm it | "Stripe hasn't confirmed your balance." | "Balance unavailable", never an old figure | Dashed and empty |
| No bank transfers here, or Stripe can't pay any of them yet | "$580 is ready for 2 people." | The total. The Owner pays them and records it | Solid |
| Nobody new is ready and a run is under way | "1 needs you. 3 on the way." | The run and its next step | Dashed until sent; faded when one didn't arrive |

The page works out *short* and *what stays* from the same figures as the review, to say it early. It decides nothing: the review and the
server work them out again before anything is sent.

## Where everything is

- **A card** opens the person: every amount against their name, every job, why anything can't be paid and how to fix it, Pause, Resume,
  and Pay just them. A dashed card is someone owed who can't be paid now, with the first reason.
- **Pay** opens the review with everyone ready in it. Pressing it is the choice; before that nobody is chosen. The review is where
  anyone is left out, how and when they are paid is set, and the confirmation is ticked. Any change unticks it.
- **The small links** hold Autopay, Past runs, The numbers (the five totals and everyone), Bank transfers (setup) and the Reminder.
- **Bank transfers** shows only where they are open to the company ([connect-pay.md](connect-pay.md)). Everywhere else the page never mentions them, and the Owner pays people themselves.
- **While a bank transfer run is on its way** it stays the answer: first "The money is leaving your bank", then "The money cleared". It takes about a week, so it isn't hidden behind one leftover person.
- **The dates** beside "Pay run" change the days.

## Rules

- **Violet and glass.** By the owner's choice, no orange or green on this page or behind it. An icon and words say what needs a person;
  red is kept for pay that did not go through. `tests/team-pay/run.mjs` measures the colours drawn and fails on one.
- **A ribbon is an amount.** One scale for everyone on the page, and never thinner than 4px. It is drawn from the cards' real places
  (`src/lib/app/pay-flow.ts`, tested on its own), so it holds at any width. The amount is always written on the card, and the drawing is
  hidden from a screen reader.
- **Any number of people.** Cards wrap into rows and the ribbons pass between them. Past 24 people the rest are one card that says how
  many and how much, and opens them. What stays with the company has its own card while everyone fits on one row; otherwise the panel says it.
- **On a phone** the ribbons are one trunk beside the cards, thinner each time someone's pay leaves it.

## The parts

`pay-release.tsx` (the page), `pay-ribbons.tsx` (the drawing), `pay-review.tsx`, `pay-person.tsx`, `pay-runs.tsx`, `ach-setup.tsx`,
`autopay.tsx`, and `ach-parts.tsx` and `pay-shared.tsx` for what they share, all in `src/components/app/finance`.

## Checks

`node tests/team-pay/run.mjs [screenshot-directory]` presses through the real page in a browser over answers recorded from the real
backend (`convex/teamPayScreens.test.ts` with `TEAM_PAY_SCREENS_OUT`).
