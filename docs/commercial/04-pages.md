# Commercial cleaning: pages that answer one question first

Built December 26, 2026, on phases 1 to 3, from the owner's choice of sketches, and redrawn December 30, 2026 around the agents'
work (sketches 7A and 7D). The rule: **the top answers one question, and everything else is one press away**
(docs/design-system/09-one-answer.md), in plain white glass with one outlined box (docs/design-system/10-violet-glass-cards.md).
Rules, prices, permissions and records are phases 1 to 3's own; nothing here changes them. The pages add reads, and no write.

## The work of a shift, step by step

Each shift is drawn as a line of steps: who dropped out, how many cleaners Dispatch checked, who it picked, whose yes it waits for,
and what comes after. The steps come from records (`convex/lib/commercial/shiftStory.ts`): offers and their answers, callouts,
approvals, tasks, check-ins, checklists. Nothing is guessed, and a step that is still ahead is drawn only when it will happen: the
reminder when reminders are on, Quality's look when Quality is on the plan and not paused.

| State | What it means | What the page says |
| --- | --- | --- |
| `needs_yes` | Dispatch has a suggestion waiting for a person | "Dispatch needs one yes." and a held press |
| `yours` | A person has to act: nobody is left to ask, or no agent is on it | "Nobody can take Wednesday." and what is left to do |
| `waiting` | Every open place has an offer out | "Waiting on Mia.", with the time they have until |
| `looking` | Dispatch has it in hand | "Dispatch is filling Wednesday." |
| `later` | Dispatch starts when the shift is close enough | "Not asked for yet" |
| `covered`, `under_way`, `done` | Everyone said yes, the crew is in, the work is reported | What happens next, or who is in and which tasks are done |

**An offer is never counted as cover.** Once every open place has an offer out, a suggestion left from before can't be used, so
nobody is asked to decide on it.

**Saying yes** takes a held press. An Owner or Manager approves Dispatch's own suggestion (`approvals.decide`), which runs every
check again. Asking someone else, a shift with no suggestion, and a Supervisor's yes offer the place (`commercialFacilities.ask`).
Several can be asked for one place, and the first yes gets it. What a cleaner wrote when they called out is for Owners and Managers.

## Buildings (`/app/buildings`)

It has its own place in the sidebar, after Clients; `/app/clients/buildings` forwards to it. The buildings that need a person come
first. On a computer the first is open beside the list, with its shift, the next one and a door to every part; `?open=<building>`
opens another, and Next one steps through everything that needs a yes. On a phone the list is the page.

- **List** (`?view=list`): client, city, what the week needs, the next shift, who answers and the crew, with a search.
- **Week** (`?view=week`): buildings by seven days, with who is on each shift. On a phone it is a day at a time.
- **Contracts** (`/app/clients/contracts`): the one to decide first, then the ones ending soonest.

`commercialFacilities.board` returns each building's `week` with each shift's state, who was picked or asked, and until when. It
carries no pay.

## One building (the property's own page)

An office or commercial site doesn't sit under the client's header; it names its client itself. Every part has its own address:

| Door | Address | What is behind it |
| --- | --- | --- |
| Shifts | `?part=shifts` | The next 14 days, what is done, closed days, how Dispatch works here |
| One shift | `?part=shifts&shift=<visit>` | Every step with its time, everyone who could take it, why others can't, "can't come" |
| Crew | `?part=crew` | The order Dispatch asks in, who is skipped and why, the skills needed, a crew for one schedule |
| Tasks | `?part=work` | A closed day or lost work to decide, changes waiting, the month, every task. Without a contract, the site's own list |
| Getting in | `?part=access` | Codes, covered until shown; entry, safety, parking, supplies, equipment |
| Checks | `?part=checks` | The visit Quality has waiting, task by task, who puts an issue right, earlier checks |
| Contract | `?part=contract` | The price (Owner), the end and Retention's reminders, the decision, agreements, plans, own prices |
| People | `?part=client` | Who to call, who answers for the building and when they are warned, Care |
| Details | `?part=details` | The place, notes, floor plans, Quality's standard, other open work |
| What happened | `?part=history` | Two weeks of what agents did, cleaners answered and the office changed (`commercialFacilities.happened`) |

What Dispatch may do is the company's setting, changed here by the Owner only (`permissions.set`). Homes and short-term rentals keep
the page they had. A building on a plan without building crews keeps its visits, notes, way in and papers, and says what the plan
leaves out. A Supervisor gets the same pages without the client's record, prices, codes or Chat (`src/components/app/supervisor.tsx`).

## What gets done, and when

A month of visits, with how many tasks each has and a dot on the days with monthly or quarterly work; the day pressed is in words
beside it. `commercialContracts.month` returns a site's month: visits already made with their own checklists, then the ones the plan
hasn't made yet, worked out by the same rule and drawn as not booked. A change to the tasks shows which visits it reaches first, and
waits for the Owner.

In a proposal the scope is one line for each task, opened to change it. A task that doesn't say when stays open.

## The bid

"Pick your price." The costs are a receipt: pressing a line opens the numbers behind it. Beside it, the margin to keep and the two
prices the calculator gives, or your own with a reason. "You keep" is what is left after overhead when overhead is known, and says
"before overhead" when it isn't. Saving, naming, opening and comparing bids are under "Save, name and compare". The calculation, the
checks and what is saved are unchanged (docs/commercial/00-architecture.md).

## Checking it

- `convex/buildingScreens.test.ts` takes one made-up company through every state and checks each is told as it happened, for each
  role. With `BUILDING_SCREENS_OUT=1` it records the answers the rest is drawn from (`tests/fixtures/buildingScreens.json`).
- `src/components/app/buildings/buildings.test.tsx` holds the words, that every fact and control is still behind a door, and what
  each role is offered.
- `node tests/visual/buildings.mjs` presses every control in a real browser, on a computer and a phone, and scans every page for
  accessibility in both themes. `node tests/visual/app.mjs <dir> buildings building-home building-nobody …` draws them.
