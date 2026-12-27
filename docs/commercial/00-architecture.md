# Commercial cleaning

Commercial cleaning is a service mix inside the one Selestial platform, not a product of its own. A company that cleans
homes, offices and rentals uses the same clients, proposals, visits, crews and invoices for all of them.

Phase 2 (AI help with walkthroughs, setup, public pages) is in `01-walkthrough-reading.md` and `02-getting-started.md`.
Phase 3 (building crews, shifts and coverage) is in `03-buildings.md`.
Phase 4 (inspections, client reports, monthly fees, margins and renewals) is in `04-quality-money-renewals.md`.
Phase 5 (Expand's supplies, portal, commitments and portfolio, built and **not released**) is in `05-expand.md`.
Phase 6 (branches, limits for people, and Supervisors, built and **not released**) is in `06-branches.md`.
This page covers phase 1: a walkthrough becomes a priced bid, the accepted scope becomes a contract, and each shift gets
the tasks due that day. Later phases are listed at the end.

## What was there, and what connects it

| Area | Already there | Missing connection | What was done | Test |
| --- | --- | --- | --- | --- |
| Walkthrough | Findings the service asks for, photos, a phone link | Nothing for labor: cleanable area, fixtures, bins | Optional counts on commercial services (`c:` findings), carried to the bid. Uncounted stays unknown. Answers are kept on the phone until saved | `commercial.test.ts` "carries a walkthrough…" |
| Public bid calculator | One month priced, overhead included, rounded up to $5 | No way to price a real site | `lib/commercial/bid.ts` uses the same formulas (`lib/chat/pricing.ts`). The public page is unchanged | `bid.test.ts` "gives the public calculator's price…" |
| Proposal rate | The service's price, or a custom rate the Owner approves | A bid's price, crew and shift length | Choosing a bid's price sets the custom rate, so the same approval applies | `commercial.test.ts` |
| Task list | Task and a frequency word, on office proposals | Which day | Rows may also hold exact days, area, minutes, a photo and a crew instruction. Older rows are unchanged | `scope.test.ts` |
| Contract | Agreement, service setup and a recurring plan for each site | The accepted scope stopped at the proposal | `serviceContracts` links them; one for each setup | "makes nothing twice…" |
| Shift checklist | The service's template, the same every visit | Only what is due that day | Visits of a contract get the contract's tasks instead of the template | "carries a walkthrough…" |
| Monthly and quarterly work | None | Being lost, or done twice | `scopeObligations`: one row for each task and period | "keeps monthly work owed…" |

Two recurring records exist and both stay: `recurringPlans` (Sales, bookings and proposals) and `servicePlans` (Clients).
Contracts use `recurringPlans`, because accepted proposals already do.

## Rules

- **Two prices, both shown** (the Owner's decision of December 26, 2026). On direct costs: costs ÷ (1 − margin). Covering
  overhead: the same with the site's share of overhead added, as the public calculator prices. A person picks one, or
  enters another with a reason.
- **An unknown cost is never $0.** A bid with a missing cost shows its hours and no price.
- **Crew size is not multiplied into task time.** It only changes how long the shift lasts.
- **52 ÷ 12 weeks is for bidding only.** Visits and invoices use real dates.
- **A visit is booked for an ordinary shift.** The day monthly or quarterly work falls on is booked longer by its minutes.
- **A task without an exact day never reaches a shift.** "Monthly" on an older list stays as written and is listed as
  needing a day before a proposal with a dated scope can be sent.
- **The first exact day makes the list the whole scope.** The service's own tasks are added to it then, so none is dropped
  from the proposal or the checklist.
- **A plan can't drop a day the contract has work on.** The change is refused and names the tasks.
- **One list of work, everywhere.** The agreement prints the accepted tasks with their days, and the crew's offer and visit
  page name that day's tasks, as the checklist does. When the checklist changes, so do they. A standard "not included" line
  is left out where the client's own list has that work.
- **Owed work doesn't move by itself.** If the first Friday is closed, a person moves the task or records that the client
  agreed to skip it. Moving it makes that visit longer by its minutes, unless someone was already asked or booked for it:
  then the hours they agreed to stay, and the person moving it is told. Deciding closes its to-do.
- **A change to the scope is a new version.** The Owner approves it with how the client agreed. Booked visits keep their
  time and crew; the agreement, finished visits and invoices are not touched.
- **Costs stay inside.** Bids are for Owners and Managers. `customerCopy` drops everything under `internal`.

## Plans and permissions

| | Launch | Operate | Expand | Who |
| --- | --- | --- | --- | --- |
| Commercial clients, walkthroughs, proposals with a task list, agreements, recurring service | Yes | Yes | Yes | As before |
| `commercial_estimating`: bids | No | Yes | Yes | Owner, Manager |
| `commercial_contracts`: exact days, contract, dated checklists | No | Yes | Yes | Anyone edits a draft scope; Managers propose changes and decide owed work; the Owner approves changes |

Checked on the server by `entitledBuilders` (modules `commercialBids`, `commercialContracts`), and in `sales.saveDraft` for
new dated rows. A company that moves to Launch keeps its contracts, and their visits keep the right tasks.

## Active commercial sites

`lib/commercial/sites.ts` counts client buildings under a commercial contract, once each. It is separate from operating
locations. It only measures: 3, 20 and 75 are proposed allowances, shown nowhere. `COMMERCIAL_SITE_LIMITS=enforce` on the
deployment turns them on, which needs the Owner's release approval first.

## Release and rollback

- Live for Operate and Expand companies when merged (the Owner's decision of December 26, 2026), and listed in the plan
  comparison.
- Schema changes only add tables and optional fields. No existing record is read differently or rewritten.
- To withdraw it: set `built: false` on the two features in `lib/billing/catalog.ts`. New bids and contracts stop;
  running contracts keep their checklists. Keep the tables and fields once any contract exists.

## Not in phase 1

Fixed monthly fees (a bid's price is billed as a rate for each visit until then), alternatives with a different number of
visits on the client's proposal, inspections, margin against the bid, renewals, and everything on Expand only.

Screens, drawn from the test backend's own answers: [the bid](screens/bid.png), [the client's proposal on a phone](screens/client-phone.png), [the contract](screens/contract.png).
