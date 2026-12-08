# UX redesign: rolling it out to the rest of the app

The first release (`01-first-release.md`) reached setup, Home and Recruiter. This file records bringing the
other screens up to the same standard, one workstream (and one pull request) at a time, in the order the
owner set on December 8, 2026. Each section says what changed and why, what was checked and how, and the
gaps left open.

Built on PR #276 (Finance shown as Revenue, referral sign-up), which was still open when this started.

## 1. Shareable record links and side panels

**What changed**
- Six list pages now open a record at its own address, `<list>?open=<id>`, the rule Applicants set:
  - Sales › Pipeline (a deal);
  - Dispatch › Dispatch Board (a visit);
  - Quality › Cases (a case);
  - Care › Requests (a request);
  - Clients (a client);
  - Cleaners (a person).
- From 56rem of content width (`@4xl/main`, Applicants' own breakpoint) the record sits beside the list,
  stays in view while the page scrolls, and scrolls inside itself. Below that it opens under the list and is
  scrolled into view. Before, each page opened its record in a sheet over the page, and Sales › Pipeline had
  no record view at all.
- The panel has "Copy a link to this" and Close. Opening adds one step to Back; moving between records and
  closing do not add more. The open record is marked in the list with `aria-current`, not by colour alone.
- One shared piece does this: `RecordSplit` and `useOpenRecord` (`agentic/record-split.tsx`), with the
  address rules in `lib/app/record-link.ts` (`openIdFrom`, `withOpen`, `recordHref`).
- The record's own layout follows the panel's width, not the window's. Care's request puts the conversation
  beside its context only when it has the room (`@3xl`), in the sheet or the panel.

**What each record shows**
- Pipeline:
  - a deal the Sales agent works opens the full opportunity (conversation, quote, booking, what Sales did),
    the same view "Open conversation" already opened;
  - a deal added by hand has no conversation or agent history, so its panel shows what the board knows
    (customer, who is responsible, estimate, source, next step, reminders) and the same Book, Proposal and
    workspace links as its card, and says plainly why there is no more;
  - a link to a deal that is not on the board (removed, or older than the 300 the board loads) says so.
- Dispatch Board: the visit, from the same view as the shared visit sheet.
- Cases, Requests: the full case or request, as in their sheets.
- Clients: the client's header and overview, with "Open the full profile". While a client is open, the
  directory uses its compact list, because the nine-column table does not fit beside a panel.
- Cleaners: the profile with its sections; `?section=` still picks one.

**Older links keep working**
- Each page still reads its older name: `?case=`, `?request=`, `?client=`, `?cleaner=`, `?opp=`, `?job=`. It
  writes `?open=` from then on.
- A value with a colon (`?open=job:<id>`, `approval:`, `task:`) belongs to the shared detail sheet and is
  never claimed by a list, so Home's visit, approval and task links behave exactly as before.
- Found while doing this: three links already pointed at addresses that opened nothing:
  - Care's "linked records" and Sales' execution links went to `/app/agents/sales/pipeline?opp=<id>`, but
    Pipeline never read `opp`;
  - Booking's home linked visits to `dispatch-board?job=<id>`, which the board ignored.

  All three open their record now.

**Links into these addresses**
- The Quality, Care, Sales and Dispatch overviews send a card to its record's address instead of opening a
  separate sheet over the overview. Tasks on Dispatch's overview still open the shared sheet.
- The shared visit sheet (what Home opens) adds "Open on the Dispatch Board".
- New links written by the backend use `?open=`:
  - Quality's and Care's notifications and chat tools;
  - Sales' execution link;
  - Care's linked records;
  - Prospector's hand-off to Sales (chat tool, notification and both screens), which now opens the deal on
    Pipeline instead of the Sales overview.

  Records already stored with an older link still open, because the older names are read.

**What was checked, and how**
- Unit tests:
  - `lib/app/record-link.test.ts`: reading, writing and the older names; colon values left to the sheet;
    one address per kind;
  - `agentic/record-split.test.tsx`: beside from `@4xl`, under below it, the list first in reading order;
  - Quality, Care and Sales screen tests: the record opens from `?open=` and from the older name, and a
    `job:` value is not claimed;
  - `record-links.test.tsx`: the same for Clients, Cleaners and Dispatch Board.
- Layout at 1440, 1000 and 390 px:
  - Quality Cases, Care Requests and Pipeline, rendered from the test fixtures with the app's compiled
    styles, in a frame that matches the app shell (17rem sidebar from 1024 px, `@container/main` and the
    page gutter);
  - at 1440 and 1000 px the record sat beside the list (at 1000 px the sidebar folds away, leaving 59.5rem);
  - at 390 px it sat under the list;
  - no width scrolled sideways.
- `tests/e2e/redesign-screens.mjs` gains the same checks against real records:
  - a made-up client, cleaner and deal, each opened by address at the three widths;
  - beside or under is worked out from the measured content width;
  - the older `?client=` link;
  - a stale link on Dispatch Board, Cases and Requests says "cannot be opened" and leaves the list working.
- **Not run signed in:** this environment has no development sign-in secret (`CLERK_SECRET_KEY`), so the
  browser script was not run. It should be run before merging.

**Gaps left open**
- The other Sales, Quality and Care tabs (Follow-ups, Conversations, Corrections, Care Follow-ups) still open
  their records in a sheet over the page. They are not list-and-record pages in the same way, so they were
  left alone.
- Retention's tabs still use `?case=` and a sheet; Retention was not in this workstream.
- Home's own cards are approvals, tasks and visits. They keep opening the shared sheet in place
  (`/app?open=job:<id>`), which is already a shareable address. The visit sheet now links to the board.
- Pipeline loads the 300 most recently updated deals. An older deal's link says it isn't on the board,
  instead of opening it.
