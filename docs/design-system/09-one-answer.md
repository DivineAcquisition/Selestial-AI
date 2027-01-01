# One answer first

> The owner asked for [White Glass](11-white-glass.md) everywhere on January 1, 2027, so `VioletPanel` and the 48px headline are going. What a page
> says first, and what a door says, stay as below.

For a page with a lot in it. `src/components/app/one-answer.tsx`.

- **Headline**: the page's answer in a short sentence, with the place's name above it. Work it out from the record; never a
  slogan. "2 are waiting on you." not "Onboarding".
- **VioletPanel**: the one thing to act on. One per page. It is violet in both themes and dark enough for white text; put
  `onViolet` for the main press and `onVioletQuiet` for the second.
- **Door**: a way in to one part. It says what is behind it right now ("6 of 7 done"), and shows a flag only when something
  there needs a person. A door is a link when the part has an address.

Rules: say the least that decides whether to open something; put the rest one press away; never drop a fact, a control or a
permission to make a page look simpler. Used by Cleaners (`docs/cleaners/03-pages.md`), buildings
(`docs/commercial/04-pages.md`), Sales (`docs/sales/02-pages.md`), Marketing
(`docs/marketing/03-pages.md`), Prospector (`docs/prospector/06-calls-and-visits.md`) and every agent's Playbook.

## Playbooks

`src/components/app/agentic/sections.tsx` and `timeline.tsx`. A Playbook opens on what the agent does, as a line of steps on
violet; a yellow hand is where it comes to a person. Every step starts closed;
pressing one opens its message, its wait and what stops it. Under it, a door
to each part of the rules, everyday ones first. The finer parts are behind one door, "More settings", which carries their flag when one needs a person. An open part has the others in a row above it.

- A step comes from the company's own settings and permissions, or from what the code always does. Never add one that isn't true:
  Dispatch's line is read from the same definition its full cover sequence draws (`src/lib/app/dispatch-flows.ts`).
- The parts are tabs whichever way they are drawn: arrow keys, Home and End move between them, they stay mounted, and the open one is
  in the address. `aliases` keeps an older link working.

## Opening is not changing

A press that only opens something to read is an `OpenButton` (`src/components/app/open-button.tsx`); `Door`, the Playbook's tabs and its
steps already are. An agent's earlier records are shown read only inside a disabled fieldset, which would otherwise lock these too
and leave everything behind a door unreadable. A press that saves, sends or starts anything stays a `Button`.

## No page is only a drawing

- `node tests/visual/press-everything.mjs [name-pattern]` presses every control on every drawn page, each on a fresh page, and
  fails if one changes nothing, calls nothing and goes nowhere, or a link has no address. `PRESS_PART=1/2` splits it. It presses
  what is on the page as it opens; what a press opens is checked by `tests/interaction` and the agents' own checks.
- `convex/redesignedPages.test.ts` checks what the pages' actions save, for the ones no other test runs.
- A new page: look first for the page it would be a view of. Two pages never show the same thing.

## Small pages

The owner's correction of December 27, 2026: banners and choices had grown too big. On a working page the headline is 24px, not 48px; the
one thing to act on is a line of about 57px or a lit button in its row, never a tall panel with a picture; a choice is a 32px pill;
other parts are small links, not door cards. The pieces are in `src/components/app/small-page.tsx` (the headline and the small links) and
`src/components/app/screens/retention/rows.tsx` (rows), and Retention
(`docs/retention/02-pages.md`) is the first agent made of them. A page already built with `VioletPanel` and `Door` keeps them until the
owner asks.

## Choices

`SelectionCards compact` on a working screen: options of a few words are pills, ones that need explaining are slim rows. Onboarding
(company setup, Recruiter's setup, texting) asks one question at a time and keeps its larger cards and drawings: leave `compact` off there.

## Settings and plans

- **Settings** (`settings/overview.tsx`) is the menu drawn as cards, one a page, so the menu isn't beside it. A card says what its page holds in a few
  words; when something there needs a person it says what, is flagged, and leads. "Everything is set up." only when every check came back ready.
- **Plan & usage, Plan** (`settings/billing.tsx`) keeps everything it has: the company's plan and credits, the team against its limits, the three balances, the
  plans, the Expand waitlist and the referral card, all in view. Its **plans section** is only the plan cards: price, agents by name, three numbers, one button. What
  a plan changes or holds is one press on its card. What a person is told beside a button that buys (the charge, the card check, a trial's price, the early price and
  what follows it) always shows in full.
- `node tests/visual/settings-cards.mjs` presses through both.
