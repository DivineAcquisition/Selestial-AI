# Commercial cleaning: pages that answer one question first

Built December 26, 2026, on phases 1 to 3, from the owner's choice of sketches. The rule: **the top answers one question, and
everything else is one press away** (docs/design-system/09-one-answer.md). Rules, prices, permissions and records are phases 1 to
3's own; nothing here changes them. Three reads were added, and no write.

## Buildings (`/app/buildings`)

It has its own place in the sidebar, after Clients; `/app/clients/buildings` forwards to it. "3 spots open this week." Places nobody has been asked to fill come first; with none, it counts answers still out; with none of
those, every shift is covered. **An offer is never counted as cover.**

- **Week** (the default): buildings by seven days, with who is on each shift. A dashed red + is a place nobody has been asked to
  fill; a dashed violet ? is someone asked who hasn't answered. Pressing a shift opens who is on it and who could take it. A shift
  is under its own building's date. On a phone it is a day at a time, opened on the first day that needs someone.
- **List** (`?view=list`): the client, the city, the next shift, the cover and who answers for each building.
- Under the week, Dispatch's best answer for the first open place. Offering takes a held press.

`commercialFacilities.board` also returns `days`, `canManage` and each building's `week`. It carries no pay.

## One building (the property's own page)

An office or commercial site no longer sits under the client's header; it names its client itself. The top is the first shift with a
place to fill, or else the next one, and up to three people who could take it. Under it, a door to each part, at its own address:

| Door | Address | What is behind it |
| --- | --- | --- |
| Shifts | `?part=shifts` | The next 14 days with callouts and cover, inspections, closed days, recent visits |
| Crew | `?part=crew` | Regulars and backups, for the building or one schedule |
| What gets done | `?part=work` | The contract's calendar, owed work and changes; without a contract, the site's own task list |
| Getting in | `?part=access` | Access instructions, parking, entry rules, storage, equipment, safety, who is warned |
| Contract | `?part=contract` | The contract, agreements, plan and this property's own prices |
| Client | `?part=client` | Who to call, and the client's page |
| All details | `?part=details` | The site, open work, quality, notes and floor plans |

Homes and short-term rentals keep the page they had. So does a building on a plan without building crews.

## What gets done, and when

A month of visits with a colour for each task, the day pressed in words, and the whole list beside it. Colour is never the only
sign: every square's words are on the day and in the list. `commercialContracts.month` returns a site's month: visits already made with
their own checklists, then the ones the plan hasn't made yet, worked out by the same rule and drawn as not booked.

In a proposal the scope is one line for each task, opened to change it. A task that doesn't say when stays open.

## The bid

"Pick your price." The costs are a receipt: pressing a line opens the numbers behind it. Beside it, the margin to keep and the two
prices the calculator gives, or your own with a reason. "You keep" is what is left after overhead when overhead is known, and says
"before overhead" when it isn't. Saving, naming, opening and comparing bids are under "Save, name and compare". The calculation, the
checks and what is saved are unchanged (docs/commercial/00-architecture.md).

## Checking it

`node tests/visual/app.mjs <dir> commercial-buildings commercial-building commercial-work commercial-contract commercial-proposal …`
draws every page in both themes, and `node tests/visual/buildings.mjs` presses through them. `src/components/app/clients/buildings.test.tsx`
holds the answers, that every old card is still behind a door, and what each role is offered.
