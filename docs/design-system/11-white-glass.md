# White Glass

The one look of the app. The owner chose it for all of it on January 1, 2027: part of a design system is to simplify, so a page is easy to
understand. It began on Agreements. Class names: `src/components/app/glass.ts`. Parts: `src/components/app/white-glass.tsx` and
`src/components/app/agreements/look.tsx`. Where an older file here says otherwise, this one wins.

## Four rules

1. **Every box is the same white box** (`WHITE`; `PRESS` when the box is itself a press). No tint, no glow, no second kind of card.
2. **The thing to do next wears a thin violet outline** (`TRACE`): one box on a screen, two at most.
3. **One filled button.** Violet is for it, for the figure a box is about (`FIGURE`) and for what needs a person. Red is only for what
   failed, was refused or is late. No orange and no green boxes.
4. **Said once.** One short line, then its button. No second sentence, badge or color for the same fact, and nothing shown to say there is nothing.

A page's headline is 26px on a phone and 32px on a computer (`BIG`).

## One of each

| For | Use |
|---|---|
| The top of a page | `Answer`: where the reader is, the page's answer in a sentence, the way back, the buttons |
| A box | `Glass`, or `WHITE` on what is already there |
| A line with one press at its end | `Line` |
| Something to choose, or a way in | `Choice`, `Way`, `Parts` |
| Something that opens at the side | `Side` |
| A notice | `Notice`: one line, and its press |
| Buttons, fields | `components/ui/button.tsx`, `components/app/form.tsx` |
| Nothing yet | `EmptyState` in `components/app/agentic/empty.tsx` |
| Loading, and what didn't load | `components/app/load-problem.tsx` (`Loading`, `LoadProblem`) |
| A state in a word | `StatusPill` in `components/app/agentic/status.tsx` |

Colors are tokens in `src/app/globals.css`: `figure`, `later` and `later-soft` (what hasn't happened yet), `paper-edge`, `tear`.

## The areas with a way of working of their own

White Glass changes how a box looks, never how these work. Each keeps its steps, its tools and its layout:

- **Agreements**: who it's for, what kind, then one question at a time while the paper beside it fills in; a blank on the paper opens its question.
- **Services**: starting from your words, your price list or a ready one, and the studio that prices a job line by line.
- **The workflow canvas**: drag and drop, and its outline.
- **The pipeline**: dragging a job between stages, the stages' colors, and the homes and commercial toggle. Every stage is in the row; only one with work has a column.
- **The pay run**, paper by paper. **Buildings**: the site's page and its flow. **Clients**: the year line and the calendar leaves.
- **Hiring**: the rules a role screens by, and the finder. **The Dispatch board and Live Jobs**: the map, the list and the visit.
- **Booking forms**: the designer and its preview. **Launching ads** and the **Creative Studio**.
- **Home's** arc of agents.

`tests/journey/custom-areas.journey.ts` uses an agreement, a service, the studio, the canvas and the pipeline for real and reads each back after a reload.
Live Jobs, hiring, booking forms, launching ads and the Creative Studio have journeys of their own. A restyle that breaks one fails.

## What may not come back

`src/components/app/white-glass.test.ts` fails when a screen is drawn with an older look: the violet panel, or a box painted with a gradient.
Two pictures are named there, because they are drawings and not boxes. The violet panel and the clear violet sheet are deleted.

The box itself is drawn once, by `white-box` in `src/app/globals.css`; `WHITE` is its name in code. The same test fails when a box is
drawn by hand with a gray edge, and when a whole box is orange or green. What floats over the page (a menu, a dialog, the box you type
in) keeps a solid ground, so the words behind it don't show through. A dashed edge means nothing on a white box: an empty state is the
same box with words in the middle.
