# The two pipelines

`/app/agents/sales/pipeline`. Built December 29, 2026: the owner asked for color-coded stages, more of them, and a toggle between
commercial and residential work. Homes and buildings are sold differently, so each has its own stages. `?pipeline=commercial` opens
one; without it, the page shows the pipeline with work on it.

## Stages, and what puts a deal in each

| Homes | A deal is here when |
| --- | --- |
| New | It just came in |
| Details | Sales or a person is learning the home and the work |
| Quote ready | It is priced and not sent |
| Quote sent | The customer has the quote. One that ran out or was turned down waits here, saying so |
| Booking | They said yes; payment, signature and time are being finished |
| Won | The visit is booked |

| Commercial (offices, buildings, short-term rentals) | A deal is here when |
| --- | --- |
| New | It just came in |
| Qualify | Someone is checking the building, the service and who decides |
| Walkthrough | A walkthrough is asked for or booked. Its card says when |
| Bid | The walkthrough is recorded, or a proposal is being priced |
| Proposal sent | The client has it |
| Changes | The client asked for something different |
| Agreement | They accepted; the agreement isn't signed |
| Start-up | It is signed. The card says what is still needed: billing, access, a first day |
| Won | The first site's service has started |

Short-term rentals sit with commercial because they are sold the same way: proposal, agreement, set-up.

## The rules

- **Nothing new is stored as the truth.** A deal keeps its five stages (`new`, `qualifying`, `quoting`, `won`, `lost`) and its
  milestones, which the Sales agent, HighLevel, goals and reports read. `convex/lib/sales/board.ts` works out where it stands from
  those and from its walkthrough, proposal, booking and agreement. Old deals need no change.
- **A live record decides.** While a client has a proposal, has answered it or has a booking under way, nobody moves the card among
  the open stages; the refusal says what will. Withdrawing the proposal or canceling the booking lets go of it.
- **A person decides the rest**, for work done by phone or on paper. That is kept in `placed`, read only by this page, and lapses when
  the deal moves on. It is never written as a milestone: a customer workflow reads "proposal sent" as proof that one went out.
- **A deal Sales works keeps Sales' rules** (`entryProblem`): Quote sent needs a sent quote, Booking an accepted one, Won a confirmed booking.
- **"Waiting on a yes"** adds up the estimates at Quote sent or Proposal sent, without offers that ran out or were turned down.

## How it looks

White Glass (docs/design-system/11-white-glass.md). Every stage is in one row with its count, and below it only the stages that hold
deals have a column. Pressing a stage shows it alone, an empty one too, and pressing it again brings the rest back. A deal is dropped on a
column or on any stage in the row, which stays in view while a deal is held. When the columns don't all fit, arrows reach the rest. On a
phone one stage shows at a time. The deal whose next step is due first wears the violet outline.

The stages' colors run from blue through violet to rose, with no orange or green, and the same step has the same color on both pipelines.
Beside each other they stay apart for color-blind eyes (at least 10 apart in OKLab, simulated), and each always has its name and count.

## Checks

`convex/lib/sales/board.test.ts` (every combination of record there can be), `convex/pipeline.test.ts` (an office from its first question to its
first shift, over the real functions), `src/components/app/sales/sales.test.tsx`, `node tests/visual/sales.mjs`, and
`tests/journey/custom-areas.journey.ts` (a deal added, dragged, filtered and lost, and read back after a reload).
