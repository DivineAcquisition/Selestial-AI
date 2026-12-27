# Agent panels (December 26)

A screen that belongs to one agent opens with that agent: their portrait, cut out of its circle, on a panel of their own
colours, saying the one thing the page is about. Code: `src/components/app/agent-panel.tsx`. Portraits:
`public/agents/bust/*.svg`, sharp at any size. Every portrait is drawn in `scripts/agents/portraits.mjs`; change it there
and run `node scripts/agents/build.mjs`, which writes the cut-outs, the round ones, and the share-card and email copies.

**The rules**

- The sentence is worked out from the page's own records, by the screen. It never promises: "One is waiting for a cleaner to answer", not "Covered soon".
- The panel is always there. With nothing to say it says that ("Everyone's covered today.", "Nobody's applied yet.").
- One action at most, and it is the next thing to do.
- What a page used to open with (counts, filters, layouts) is one press away, and a link that arrives narrowed opens the filters.
- The colours are the portrait's: light with dark ink in the light theme, the same hue deep with light ink in the dark one (`night` in `agent-panel.tsx`). Text on a panel uses the panel's own ink (inherited, or `agentSoft`), never a theme colour.

| Screen | Says | Under it |
|---|---|---|
| Dispatch Board | Places still to fill, and what each is waiting for (`dayInWords`) | The day by cleaner, open visits first. Board and List keep the filters. A narrow page lists the gaps with a button each. |
| Applicants | Who needs the owner most, with what they said about themselves | Everyone, with how far along they are. |
| Inbox, a conversation | Who answers: the agents or you, one press either way | The agent's draft, with Send it, Change it, Skip. |
