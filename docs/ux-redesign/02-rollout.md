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

## 2. List toolbars

**What changed**
- Eight lists now share the toolbar Applicants set: Clients, Cleaners, Sales › Pipeline, Quality › Cases,
  Retention › Recovery, Care › Requests, Agreements › All, and Revenue › Invoices.
  - **One row:** the views first, then search, then the layout choice. A list that keeps a filter or two
    puts them after the search, in the same row. The search box narrows before anything wraps; on a phone
    the views wrap above a full-width search.
  - **One Add menu** in the page header for every way to add. Actions the person may not take are left out
    (the same rules the old buttons followed), and a list with only one way to add shows a single button.
  - **Search stays** when the view changes, and can arrive in the address: `?q=` fills the search box, and
    typing keeps `?q=` up to date, so a copied link keeps the search.
  - **"Nobody matches" / "Nothing matches"** when a search or filter hides every row, with "Clear the search
    and filters". The truly empty list keeps its own words ("No clients yet", "No deals yet", "No open
    cases"…), so the two never read the same.
- One shared piece does this: `agentic/list-toolbar.tsx` (`ListToolbar`, `ViewTabs`, `ListSearch`,
  `LayoutToggle`, `AddMenu`, `NoMatches`, `useListSearch`). `AddMenu` reuses the existing `ActionMenu`.
  Nothing new was added to the design tokens, and no new libraries.

**Per list**

| List | Views | Search covers | Add menu |
| --- | --- | --- | --- |
| Clients | All, Residential, Commercial, Office, STR (as before, now tabs) | names, contacts, emails, phones, addresses (on the server, as before) | Add a client by hand; Bring clients from another tool or a spreadsheet |
| Cleaners | The four overview tiles stay the views; Cards or Table is the layout | name, skill, area, crew, subcontractor | Add one by hand; Import from a file (Owners and Managers only, as before) |
| Sales › Pipeline | All deals, Residential, Commercial, Office, Short-term rental (new) | deal, customer, owner, source, next step (new) | A deal by hand; An inquiry for the Sales agent; Import open prospects (not office staff: the server refuses them) |
| Quality › Cases | The case stages (now tabs) | case, what happened, service, customer, property, owner (new; replaces the exact-match service box) | none: cases open from reviews, concerns, reports and patterns |
| Retention › Recovery | Open; Closed in the last 90 days (were two stacked panels) | customer, property, what happened, kind (new) | Open a case |
| Care › Requests | All open, Waiting for you, Waiting for client, Waiting for team, All closed (were a dropdown; a finer status from a link gets its own tab) | client, contact, property, words (on the server, as before) | none: requests open from texts and the Care inbox |
| Agreements › All | All, Drafts, To review, Out for signature, Delivery failed, Starting soon, Renewals & expiries (new; "Missing answers" gets a tab when Home links to it). The other filters and sort fold behind one "Filters" button | title, type, person, property (as before) | New agreement: Build with Selestial; Use a template; Upload an agreement (on every Agreements page) |
| Revenue › Invoices | All, Outstanding, Overdue, Drafts, Paid, Void (as before, now tabs) | customer, invoice number | none in the toolbar: "New invoice" is Revenue's only way to add and stays its header button |

- Two fixes found on the way:
  - Agreements' views replaced the whole address, so switching dropped the search. It now changes only `view`.
  - Pipeline's "New deal" form could only be closed by the button that opened it. It has a Cancel now.

**What was checked, and how**
- Unit tests:
  - `list-toolbars.test.tsx`: the shared pieces (order in the row, one button or a menu or nothing, the
    no-match words, `?q=`), and Clients, Cleaners, Recovery, Agreements › All and Invoices. Each checks the
    toolbar order, the Add menu, that `?q=` arrives in the box (and reaches the server where the search runs
    there), and that "matches" and "empty" read differently;
  - Sales, Quality and Care screen tests: the same for Pipeline, Cases and Requests, plus each list's match
    rule (`dealMatches`, `caseMatches`, `recoveryMatches`);
  - the Agreements test reads the three ways to start from the one menu.
- Layout at 1440, 1000 and 390 px, rendered with the app's compiled styles in the shell frame, searched
  from `?q=`:
  - no list scrolls sideways;
  - the toolbar is one row at 1440 px on all eight lists, and at 1000 px on six;
  - at 1000 px, Care's five status tabs and Agreements' seven views take the first row and the search moves
    under them as a group;
  - at 390 px the views wrap above a full-width search.
- `tests/e2e/redesign-screens.mjs` gains, for each of the eight lists:
  - `?q=` arrives in the search box at the three widths, with nothing left loading and no sideways scroll;
  - the search survives a change of view, in the box and in the address;
  - a search that hides everything says "Nobody/Nothing matches" where the list has rows;
  - the Add menu holds every way to add.
- **Not run signed in**, for the same reason as workstream 1.

**Gaps left open**
- Views on Pipeline, Cases, Recovery and Care are kept in the page, not the address (Care still reads
  `?status=` when it arrives). Clients, Cleaners, Agreements and Invoices keep their views in the address as
  before.
- Pipeline, Cases and Recovery search the records already loaded: Pipeline's 300 most recent deals, 150 cases
  per stage, and Recovery's lists. Invoices also searches what is loaded, as before. Clients, Care and
  Agreements search on the server, as before.
- Cleaners has no view tabs: its four overview tiles already filter the directory, and repeating them as tabs
  would show the same choice twice.
- Revenue's other tabs (Team pay, Expenses, Statements) were not in this workstream.

## 3. Agent overview pages

**What changed**
- Six agent overviews now use Recruiter's layout: Sales, Dispatch, Quality, Retention, Care and Marketing.
  Each one answers four questions in the same order:
  - **Needs you:** what is waiting on a person. Nothing here happens until they say so.
  - **Working on:** what the agent has under way, with the counts that used to open each page.
  - **Completed:** what the agent finished in the last 7 days, and nothing older. The lead says so.
  - **Ask:** common requests to start from.
- Setup gaps stay above Needs you, where they were:
  - Sales: "Before Sales can do all of its work";
  - Quality: "Connections and work that need attention";
  - the other agents: the status card's "Next".
- **Every card opens its record:**
  - opportunities and actions open in Sales' record panel;
  - Quality's finished work says "Open the case" or "Open the visit" when it concerned one;
  - Dispatch's tasks open the task, and its events open the visit or task they name;
  - Retention's and Care's cards open the case or request;
  - Marketing's runs link to their campaign.
- **Ask offers only what the agent's chat tools can finish.**
  - Links go to the page that answers the request. Chat requests start the chat with the words filled in, and
    the person can change them before anything is sent.
  - Chat requests show only where the chat is there to take them.
  - Marketing's chat requests show only to people who can use its workspace. "Plan next month's posts" shows
    only to people who may run Marketing.

| Agent | Links | Chat requests, and the tool that answers each |
| --- | --- | --- |
| Sales | the pipeline; follow-ups due | which opportunities wait on me, and where one stands (`list_sales_opportunities`, `get_record`) |
| Dispatch | the Dispatch Board; offers and coverage | which visits are short of cleaners and who is free (`list_jobs`, `cleaners_free_at`); why a visit isn't staffed (`inspect_visit_staffing`); who is free at a time (`cleaners_free_at`) |
| Quality | open cases; visit reviews waiting on a decision | which cases need a person (`list_quality_cases`); what a case shows (`explain_quality_case`); how a visit's review went (`explain_quality_review`) |
| Retention | cases waiting on you; recovery | which cases wait on me; one client's open cases (`list_retention_cases`) |
| Care | requests waiting for you; promised updates | which requests wait on me; which are urgent and who has each (`list_care_requests`) |
| Marketing | every campaign; this month's content plan | which campaigns wait on me, and what is worth marketing (`marketing_overview`); plan next month's posts as drafts (`plan_marketing_content`) |

- What moved where, by agent:
  - **Sales:**
    - Needs you holds the review queue and the opportunities whose next step is a person's.
    - Completed holds bookings confirmed and messages sent or finished.
    - The 30-day measures stay at the end.
  - **Dispatch:**
    - Needs you holds the decisions and the tasks with a person.
    - Working on holds the day's counts and Dispatch's own tasks.
    - Completed holds Dispatch's activity.
  - **Quality:**
    - Needs you holds the cases needing a decision and the visit reviews waiting on one.
    - Working on holds the counts, the evidence it is waiting on, and what is running now.
    - Completed holds the cases closed and the finished work.
  - **Retention:**
    - Needs you holds the cases waiting on the owner and overdue commitments.
    - Working on holds the cases being worked and renewals.
    - Completed holds the cases closed, each with what actually happened.
    - "Needs you" is no longer repeated as a count under Working on.
  - **Care:**
    - Needs you holds urgent requests and decisions.
    - Working on holds promised updates and steps that didn't go through.
    - Completed holds what Care did, with the week's counts of requests resolved and steps carried out.
  - **Marketing:**
    - Needs you holds the campaigns waiting for approval, the weekly reviews and the opportunities.
    - Working on holds the other campaigns, posts and runs under way.
    - Completed holds the runs that finished.
- Shared pieces live in `agentic/overview-parts.tsx`: `OverviewPart`, `QuestionHeading` (moved out of
  Recruiter), `AskList` and `WEEK_MS`. No new tables, libraries or design tokens.

**What was checked, and how**
- Unit tests:
  - `agent-overviews.test.tsx` covers Sales, Dispatch and Retention. Each checks:
    - the four parts in order, with setup gaps above Needs you;
    - Completed keeps the last 7 days: a record from 2 days ago shows and one from 20 days ago does not;
    - the Ask requests.
    - For Sales, it also checks that chat requests are hidden when no chat is there to take them.
  - The Quality, Care and Marketing screen tests check the four parts in order. Quality also checks that every
    finished piece of work tied to a case or visit has its open button.
- Layout at 1440, 1000 and 390 px, rendered with the app's compiled styles in the shell frame. The pages
  were written out by the tests above with `VISUAL_OUT` (or `MARKETING_SNAPSHOT_DIR`), on the test data and
  on Marketing's empty overview:
  - no overview scrolls sideways;
  - none is left with a loading placeholder.
- `tests/e2e/redesign-screens.mjs` now checks all six overviews at the three widths:
  - the four headings appear in order on the page;
  - Completed says "last 7 days";
  - setup gaps are above Needs you;
  - nothing is left loading and the page doesn't scroll sideways.
  - This replaces the older "Needs you before its counts" check. That check looked for count labels that
    moved in this workstream.
- **Not run signed in**, for the same reason as workstream 1.

**Gaps left open**
- Completed is limited to what each overview already loads:
  - Sales: its recent bookings and actions;
  - Quality: its recent runs;
  - Dispatch: the company's 60 most recent events.
  A busy week can therefore show fewer items than happened. Each part links to its full list.
- Prospector has no overview of this kind yet. It was not in this workstream.
- Dispatch's Completed is the activity feed. A line opens its visit or task only when the event names one.
  An event with no record has nothing to open.

## 4. One look for empty states and statuses

**What changed**
- **Empty states.** Every company-app screen now draws an empty state with the shared `EmptyState`.
  - It gains an optional `icon`. The icon only decorates: the title always says what is empty.
  - Fourteen local copies are gone:
    - seven wrappers that only passed their props on: Services, Agreements (and Knowledge, which re-exported
      it), Marketing, Quality (also used by Care), Retention, Sales and Clients;
    - seven local designs: Revenue's `kit.tsx`, Migration's `parts.tsx`, Sales' booking drafts, Billing's
      agent-work view, the records screen, Recruiter's overview and Cleaners' first-run "Add your first
      cleaner".
  - The screens import `EmptyState` directly. The wording of every empty state is unchanged.
  - Revenue's empty states keep their icon and stay borderless inside their sections (`inline`).
  - Migration keeps its dashed-circle mark.
- **Statuses.** Every shared status badge is now drawn by `StatusPill`, so each state reads as an icon and
  words.
  - `StatusPill` gains `title` (the meaning, on hover) and `size`. `VARIANT_TONE` lets records that already
    word their state as a badge variant (Services, Prospector and Sales) use the same tones.
  - About twenty badges were converted, by area:

    | Area | Badges |
    | --- | --- |
    | Agreements | `ToneBadge` and the badges built on it: workflow, lifecycle, readiness, access (now with a lock) |
    | Knowledge | state, access |
    | Clients | relationship |
    | Cleaners | engagement status, readiness, requirement (now with icons), attention severity (was a coloured dot and a word) |
    | Services | change state |
    | Help | request status |
    | Marketing | campaign state |
    | Prospector | stage |
    | Retention | case status |
    | Quality | case stage |
    | Care | request status, urgency |
    | Sales | stage |
    | Revenue | invoice state, payment/expense/pay chips, message delivery |

  - Each converted badge keeps its exported name and its words, so no screen's text changed. Only the look is
    shared now.
  - Several badges were words on a colour with no icon: Services' change state, Prospector's and Sales'
    stages, Cleaners' requirements, and Revenue's chips. Each now has an icon, so a state never depends on
    colour.
  - A payment being processed right now spins, as before, and stops under reduced motion.
- No new tables, libraries or design tokens.

**What was checked, and how**
- Unit tests:
  - `src/components/app/consistent-look.test.tsx` renders every converted badge in every state it can take,
    and checks that each shows an icon hidden from screen readers plus its words;
  - it also checks `StatusPill`'s tones, title and size, and that `EmptyState`'s icon only decorates;
  - a guard fails if a new local `Empty`/`EmptyState` component appears anywhere in the company app outside
    `agentic/`;
  - the existing screen tests still pass, so the words on every changed screen are unchanged.
- Layout at 1440, 1000 and 390 px, rendered with the compiled app styles in the shell frame:
  - 34 screens (the eight lists, Care's six screens, Quality's and Marketing's screens): 102 renders, none
    scrolling sideways;
  - the new pills fit in the card headers at 390 px.
- `tests/e2e/redesign-screens.mjs` visits Clients, Cleaners, Services, Agreements, Knowledge, Revenue,
  Marketing's campaigns, Retention and Help at the three widths:
  - nothing is left loading and no page scrolls sideways;
  - on Clients and Cleaners, every relationship or status badge has an icon.
- **Not run signed in**, for the same reason as workstream 1.

**Gaps left open**
- Inline `<Badge>` uses that are not shared components were left as they are. They still say their state in
  words, so they do not rely on colour, but some have no icon. Examples are labels in Services' builder,
  Prospector's account pages and a few Clients tabs.
- Tags that are not statuses were left alone:
  - "Fact / Customer said / Hypothesis" basis tags;
  - Services' "Customers see this";
  - Marketing's dashed "Platform: …" line, which reports what the ad platform says, read only.
- Sales' own `Chip` (in `sales/kit.tsx`) and the "Working" shimmer on Sales' attention badge are unchanged.
- The staff console (`src/components/staff`) has its own small kit and is not part of the company app. It
  was not changed.
- The status dots beside words on Integrations, Stripe setup and an agent's portrait were left as they are.
  They repeat the word beside them.

## 5. Company tab consolidation

This is its own pull request, so it can be dropped without touching workstreams 1–4.

**What changed**
- **Chat moved up beside Inbox.** It is now in the company-wide items: Home, Approvals, Calendar, Inbox,
  Chat, Search. It works for every department, keeps its arrow for previous chats, and keeps `/app/chat` and
  `/app/chats`.
- **Library holds Knowledge and Agreements.**
  - Under Company, one "Library" row opens to its two sections, Knowledge then Agreements.
  - Library is a heading, not a page. Each section keeps its id (`knowledge`, `agreements`), its address
    (`/app/knowledge`, `/app/agreements`) and its access. So no old link needed a redirect.
  - The row opens by itself on either section's pages, which are marked as the current page in it. It
    stays open until the person closes it. When it is closed on one of those pages, the Library row itself
    is highlighted.
  - The breadcrumb reads "Library › Knowledge" or "Library › Agreements". "Library" is not a link.
- **Reports was folded into Home.**
  - Reports is no longer listed in the sidebar. Home's "This week" already opens it ("Open Reports").
  - Its id (`reports`), its proposed address (`/app/reports`), the page that serves it today
    (`/app/insights`) and its access (everyone in the company) are unchanged.
  - On its page, Home is highlighted and the breadcrumb reads "Home › Reports".
  - Revenue was the other choice. It was not taken, because Revenue is the Owner's alone: folding Reports
    into it would have taken Reports away from Managers and Office.
- **Kept:** Services, Clients, Cleaners and Revenue, in that order around Library.
- How it is defined in `src/lib/app/navigation.ts`, the only definition of the sidebar:
  - `NAV_GROUPS` (Library) and an optional `group` on an item;
  - `HOME_ITEMS` (Reports, section "home");
  - Chat in `PERSISTENT_ITEMS`.
- The sidebar draws a group with the same rows, guide line and arrow as an agent's tabs. The `/app/insights`
  row in `EXISTING_ROUTES` now says it is reached from Home.
- `docs/foundation/01-navigation.md` and `docs/chat/01-verification.md` are updated to match.
- No new tables, libraries or design tokens.

**Redirects**
- None were needed. No address moved: every old address opens the page it always did. The e2e script
  checks this for `/app/knowledge`, `/app/agreements/all`, `/app/chat`, `/app/chats` and `/app/insights`.

**What was checked, and how**
- Unit tests:
  - `navigation.test.ts` checks the new order and the Library group, and that Reports is reached from Home.
  - It also checks that every moved item keeps its id, address and least role, and that `linkTo("reports")`
    still opens `/app/insights`.
  - It checks the new breadcrumbs, and that the pages still highlight their own item.
- New `sidebar.test.tsx` renders the sidebar and checks:
  - Chat comes right after Inbox;
  - Library is closed on Home, and opens on an Agreements page with Agreements marked as the current page;
  - Knowledge comes before Agreements;
  - Revenue is still the Owner's link only;
  - Reports is not listed, and its page highlights Home.
- Layout: the sidebar was rendered with the app's compiled styles at 1440 and 390 px, on Home, an
  Agreements page and Reports. It fits its column and nothing scrolls sideways.
- `tests/e2e/redesign-screens.mjs` checks:
  - the same order, Library opening, and Home's "Open Reports" landing on Reports with Home highlighted;
  - each old address at three widths, still on its own page, with the right item highlighted.
- **Not run signed in**, for the same reason as workstream 1.

**For the owner to decide**
- **"Library" twice.** Knowledge's own first tab is already called "Library": its entries list, its "Set
  up the Library" button and its "← Library" back links. The sidebar now reads "Library › Knowledge", whose
  first tab is again "Library". The options:
  - rename Knowledge's tab to "All knowledge" (like Agreements' "All Agreements"), with its back links;
  - name the sidebar group something else ("Documents" or "Reference");
  - leave both.

  I left both, because it is a wording choice.
- **Library as a page.** Library has no address of its own. If you want one (`/app/library`, landing on a
  choice of the two), it would be a new page and a new id. The brief kept ids and URLs, so I didn't add it.
- **Reports in Revenue instead of Home** would hide it from Managers and Office (see above). Say if you
  want that anyway.

**Gaps left open**
- Reports still lives at `/app/insights`. Moving it to `/app/reports` with a redirect stays in
  "What remains" in the navigation doc.
