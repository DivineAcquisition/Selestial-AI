# Sales: pages that answer one question first

Built December 27, 2026, from the owner's choice of sketches. The rule: **the top answers one question, and everything else is one
press away** (docs/design-system/09-one-answer.md). No rule, price, permission or message changed, and no write was added. Four
reads carry a little more: `salesInquiries.overview` (`bookedThisWeek`, each booking's `service`), `sales.bookingDrafts` (`parts`),
`bookingExperiences.overview` (`companyName`, each form's `first` words).

| Page | Answers | Behind it |
| --- | --- | --- |
| `/app/agents/sales` | What was booked in the last 7 days, as tickets, and who needs a person | A held reply opens in its line to read, edit and decide. Doors: Pipeline, Follow-ups, Conversations, Last 30 days, What Sales did, Set up. The chat is on the page. `?view=operations` shows the same home inside Overview, Activity, Performance and Controls |
| `.../pipeline` | How much is waiting on a yes | Homes and commercial work, a toggle apart, each with its own stages in color (03-pipelines.md). A card opens the customer; its menu has Book, Proposal, Take over and every move open to a person. Doors: Find a deal, Last 30 days, Lost. On a phone, one stage at a time |
| `.../pipeline?open=` | Where one customer stands, the price, and what to press next | Conversation, Quote, Booking, What Sales knows, Reminders and history. It takes the page; Pipeline leads back |
| `.../internal-booking` | Who's calling | A search by name, number or address starts their booking. Started bookings show which of Who, What, When and Pay are filled in, and what is missing |
| `.../book/[draftId]` | One question at a time | See below |
| `.../quotes-proposals` | How many are waiting on a yes | The price that ends first comes first, with the days it is still held. Every other quote by status; proposals; drafts |
| `.../booking-forms` | How many booked themselves | Each form with its first step drawn in the company's color. Doors: Recent bookings, Booking rules |
| `.../booking-forms/[id]` | One step's words | Every step as a small phone with its own words; the live preview beside its settings |
| `.../playbook` | What happens after a quote is sent | docs/ux-simplification/README.md |

"Waiting on a yes" counts only quotes and proposals that were sent. "Booked" counts confirmed bookings, never accepted quotes, and
says apart whether a crew has confirmed.

## The steps of a booking or a proposal

`src/components/app/sales/steps.tsx`. Who, What, When, Pay, Send for a booking; Who, Where, Walk, Work, Price, Terms, Send for a
proposal. Every section stays mounted, so nothing typed is lost; only one shows. The step is in the address (`#schedule`), so what
the summary says is still needed links to its step, and Back goes to the step before. A draft opens on its first unanswered step.
Moving on is never blocked: the summary says what is left, and the server decides what may be sent.

Days and times to press are the company's open days and hours. They are not a promise of a crew: the capacity check under them is.
The day, time and arrival window are chosen in one card: a month, the chosen day's times beside it, and the window under both. Today offers only the times still ahead on
the company's clock. Pressing what is chosen clears it.
For recurring service the first day also decides the day it repeats on (`cadenceFrom`); only more days in a week, or a month's other
visit, are asked apart. A draft saved with the two apart says so and offers to put it right.

## Shared pieces (`src/components/app/sales/look.tsx`)

`Mark` (a home is a circle, a business a square), `Ticket` (a priced or booked job, on glass when booked) and `Parts` (how far along, in named parts).

## Checks

`src/components/app/sales/sales.test.tsx` and `src/components/app/screens/agent-overviews.test.tsx`; `node tests/visual/sales.mjs`
presses through the pages in a real browser; `node tests/visual/app.mjs <dir> sales- booking- pipeline playbook-` draws them.
