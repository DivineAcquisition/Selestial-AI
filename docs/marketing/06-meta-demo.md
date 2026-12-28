# Meta demo: Baltimore, two campaigns

A repeatable walkthrough on the sandbox with a **simulated Meta**. Nothing reaches Meta or a real person, and every screen says "Simulated".
What Meta would do is made up; the lead reader, Sales, the booking page and the numbers are the real ones.

## Before you start

- A sandbox backend (`internalEnvironment` says `sandbox`) with `MAILBOX_TOKEN_KEY` set.
- A made-up company with Marketing in its plan, one published service, and you as its Owner. The demo refuses a company that is connected to anything real.
- For the office path: a published commercial booking page.

## The script (about 5 minutes)

| | Do | Say |
| --- | --- | --- |
| 1 | Marketing › Results › Ad accounts. At the foot, **Connect the simulated Meta** | "They already advertise. Nothing gets rebuilt." |
| 2 | **Choose campaigns.** Follow the home campaign as a form and the office one as a booking page, with its word `office-walkthroughs`. Leave hiring out | "Hiring money never mixes with customers." |
| 3 | **Lead forms.** Check the questions, tick **Texting** beside the box's words, choose Home cleaning, **Send its leads to Sales** | "Filling in a form isn't permission. This box is." |
| 4 | Ad accounts › **Send Meta's test lead** | "It arrived. Nobody was added to Sales." |
| 5 | **Someone fills in the form**, three times. Open Sales | "One each, with the campaign." |
| 6 | **Meta sends the same lead again** | "Still three." |
| 7 | **Someone doesn't tick the box** | "This one waits for a person." |
| 8 | **Book, clean and collect.** Open the home campaign | "From what it cost to what was collected, less one refund. Press a name." |
| 9 | Open the office campaign, copy its tracked link, open it in a private window and ask for a walkthrough | "A walkthrough, counted as a request and not as a booking." |
| 10 | Refresh that window | "Still one visit, still the same campaign." |
| 11 | **Remove the demo** | "Everything made up is gone. Nothing else is." |

The demo's numbers are whatever its records add up to. The $300, 20, 5, 3 and $900 case is an automated test (`convex/marketingMetaCampaigns.test.ts`).

## The same, without a backend

- `npx vitest run convex/sandboxMeta.test.ts` runs steps 1 to 8 and 11 from start to finish.
- `npx vitest run convex/booking.test.ts -t "followed ad"` runs steps 9 and 10 through the real booking functions.
- `node tests/visual/meta-ads.mjs <dir>` draws and presses every screen.

## What it doesn't prove

That Meta approves the permissions, that the app is set up, or that real leads arrive. Only steps 5 and 9 of `meta-ads-operator-setup.md` do.
