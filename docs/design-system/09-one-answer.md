# One answer first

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
