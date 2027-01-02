# Prospector: five views, a local directory and its own credits

Built on January 2, 2027 from the owner's implementation brief. **All of it is off.** With no switch set, every company sees, pays and is
told exactly what it did before. Two things do run for everyone: each search keeps a count of what came back and why the rest was left out (counts
and town names, no business), and two daily jobs look for work that isn't there yet. What was checked, and what wasn't, is in
[09-release-review.md](09-release-review.md).

## The five views

| View | Address under `/app/agents/prospector` | What it answers |
| --- | --- | --- |
| Discover | `/` | Who is near me, and what do I do next with this one? |
| Opportunities | `/opportunities` | Who has a reason to buy now? Open bids and signals, never mixed up |
| Accounts | `/accounts` | Every business we saved, uploaded or are working on |
| Campaigns | `/campaigns` | What is being sent, what stops it, and the next step |
| Replies | `/conversations` | Who wrote back, and has Sales got it? |

Prospector opens on Discover. It is the one agent that doesn't open on the shared Home (decision 21); its slim strip says the one thing
that can't wait, and can be put away. **More** holds Playbook, Watches, Sources & coverage, Activity & receipts and Help, and nothing
else. The sidebar keeps its three places, and still says "Conversations" for the view called Replies.

The code is `src/components/app/prospector/views/`, `convex/prospectorDiscover.ts` and `convex/lib/prospector/`
(`discover`, `business`, `lookup`, `opportunities`, `shell`).

- **Looking is free.** Filtering, opening, saving, importing and reading never make a receipt or ask an outside source.
- **A price comes before every paid step.** It is the most it can use, made of its parts, with what is left. The server works it out
  again and refuses if it moved.
- **One next step.** Each business shows one: save, find a contact, write, or hand to Sales with what they wrote beside it.
- **Empty says why.** No area set, nothing loaded here yet, filters hide everything, or nothing there: each has its own words and its
  own way on.
- **An open bid is a published request with a stated closing time.** Everything else is a signal, and is called a reason to look.

### In Chat

Company Chat and Prospector's own chat can look around the area, read opportunities, save a business and price contact lookups
(`convex/lib/chat/prospectorViewTools.ts`). They call what the screens call. Finding contacts shows who is left out and why and the most it can
use, and waits for a yes to exactly that. Sending is still only through an approved campaign (decision 19).

## Where the businesses come from

**Overture Maps** (decision 22): open data, kept as Selestial's own table and shared by every company. It has no people and no email
addresses; finding those is still Hunter's, and still paid.

- **Loading.** `node scripts/directory/load.mjs plan`, then `load`. It reads only the areas a company with the switch on works in, skips what is
  already on that release, and can be stopped and run again. It refuses a live backend unless that backend is named.
- **What is left out.** Closed places, low confidence, kinds of business nobody cleans, listings that are one named professional, repeats, and
  any record whose license isn't on the list. Emails and social accounts in the source are never stored.
- **Licenses.** Each record carries its own: CDLA-Permissive-2.0, Apache-2.0 or CC0. The credit line is on every record and the notices are in
  Sources & coverage. Google Places was not used: its terms don't allow keeping what it returns.
- **Freshness.** Overture publishes monthly. Nothing refreshes it by itself: run `load` after a release. Coverage and its date are in Sources & coverage.

**SAM.gov** (`convex/lib/directory/samGov.ts`): federal cleaning contracts, read once a day when on. The request, its limits, the fields and the
answers' codes follow [GSA's published documentation](https://open.gsa.gov/api/get-opportunities-public-api/), read on January 2, 2027. It has never
been called: there is no key. Three things that page doesn't settle have to be seen in one real answer before anyone sets `SAM_GOV_USE=approved`:

1. how a deadline is written. None of its examples has one. Without a time zone, a bid is shown as "Check the deadline" and never as open;
2. whether a notice's own page opens without signing in. The page says it may not for some, which would make "Open the official notice" a dead end;
3. how many requests a day the key gets. Two a day are needed, and up to six.

### Why a search could come back empty

Confirmed in the code, and now counted on every search in Sources & coverage › Last searches:

1. Hunter's search finds companies by where their headquarters is. A local branch of a company based elsewhere isn't found.
2. A result with neither a website nor an address is dropped, because nothing could recognize it again.
3. Results already here, already customers, outside the area, or not one of the chosen kinds are set aside.
4. Data Axle, the source with local branches, is waiting on a license and answers nothing.

Possible, and not shown by anything seen here: a company whose area or kinds of business leave nothing Hunter knows, and a platform quota reached at
the time. Not known: what happened in any real company's search, since no production record was read.

## The wallet

The brief proposes Prospector credits separate from the plan's. They are built, tested and off, and their prices are **not approved**.

| Comes in | | Goes out | |
| --- | --- | --- | --- |
| Trial, once per company | 50 | Business researched | 3 |
| Each billing month on a paid plan | 500 | Contact found and checked, one price | 12 |
| Pack, $29 | 500 | An address you already had, checked | 2 |
| Pack, $49 | 1,000 | Company research, deep research, custom search | 10, 25, 30 |
| Pack, $109 | 2,500 | AI first email, follow-up, reading a reply | 2, 1, 1 |

The last two rows have a proposed price and nothing that could charge it. Watches, and searches that repeat by themselves, stay on the plan's
credits at today's price until someone agrees to another.

- **Only a useful result is charged.** Nobody found, a bad address, a source that is down, a repeat: nothing. That is stricter than today, when any
  definite answer about an address is charged.
- **Set aside first.** Credits are set aside in the same transaction that finds there are enough, through the company's one wallet row.
- **The month's credits go first**, and end with it. Bought ones carry over. Work that began before the month turned is paid by the month it
  began in; given back after, it ends with that month.
- **One ledger for one piece of work.** A run says which credits pay when it is asked for, and ends on them whichever way the switch is turned. The
  shared record of wallet work is kept at zero plan credits.
- **The Owner's monthly limit still holds**, however many credits are left. Each kind of credits is counted apart.
- **Every balance is the sum of its entries** (`prospectorWalletEntries`, only added to). `internal.prospectorWallet.reconcile` adds it up again.
- **No way to buy.** No pack exists at the billing provider, and no screen, Chat tool or public address can add credits.
  `internal.prospectorWallet.packEvent` is what a signed event would call.

`internal.prospectorWallet.dryRun` says what one company's past month would have come to, from its own receipts.

## Switches

Set on the Convex deployment. A value is `on`, or company ids separated by commas. Anything else is off.

| Name | Opens |
| --- | --- |
| `PROSPECTOR_VIEWS` | The five views, and the same actions in Chat |
| `PROSPECTOR_DIRECTORY` | Businesses from the directory in Discover |
| `PROSPECTOR_BIDS` | Public cleaning contracts in Opportunities. Also needs `SAM_GOV_API_KEY` and `SAM_GOV_USE` |
| `PROSPECTOR_WALLET` | The proposed credits. Never opens where billing is live |
| `PROSPECTOR_STOP` | Stops things: `all`, or any of `directory, bids, searches, lookups, watches, outreach`. For one company, its id after a colon: `outreach:<id>`, `all:<id>` |

Replies, opt-outs, receipts, settling and refunds go on whatever these say. The loader alone reads `DIRECTORY_CONVEX_URL` and
`DIRECTORY_CONVEX_DEPLOY_KEY`, from the machine it runs on.

## Turning it on, and off again

Each step is the Owner's decision, and none has been taken.

1. **A test workspace.** `PROSPECTOR_VIEWS` and `PROSPECTOR_DIRECTORY` for one company id. Load its area. Look for a week.
2. **A few companies that agreed.** The same two. Watch: receipts made by looking (must be none), failed lookups, and replies that wait longer than before.
3. **Everyone**, one switch at a time, and bids only once SAM.gov's fields were checked.
4. **The wallet** is a separate decision, after its prices, its packs and what happens to today's credits are agreed.

**Back:** clear the switch. The old Home, Accounts and Conversations return on the next load, nothing is moved or deleted, and saved businesses, receipts
and campaigns stay. Every new address then opens the page it came from. Lookups under way finish. To stop work rather than hide it, set
`PROSPECTOR_STOP`. There is no migration either way: new tables start empty and new fields are optional.

To take the directory's data out: clear the switch, then delete the rows of `directoryPlaces`, `directoryAreas` and `directoryLoads`. Saved businesses
keep their own copy of the name and address, and lose the link back.

## Known defects and open points

| # | What | How much it matters | State |
| --- | --- | --- | --- |
| D1 | **A campaign search stops at about half the credits its Owner authorized.** The ceiling counts each finished step twice: what was set aside and what was charged. Authorized 20, it stopped at 10. It is in the live product and was there before this work | High: searches look thin for no reason a customer can see | **Left as it is**, because fixing it makes live searches spend more. One line in `convex/prospectorWork.ts` (`openPaid`). Right for single lookups and the wallet |
| D2 | SAM.gov has never been called. Its documentation was followed, and leaves three things open (above) | High for bids, none for the rest | Closed until one real answer was seen |
| D3 | Many writing one company's wallet at once wait for each other. 600 together were all answered, and right, in 36 seconds on a small machine; one alone takes 60 ms | Low: a company's work runs one step at a time. Right in every round | By design: one row is what makes the last credits impossible to take twice |
| D4 | Discover sorts each page by distance, not the whole list, so a later page can hold something slightly nearer | Low. The page says "roughly nearest first" | By design: sorting everything would read the whole area on each page |
| D5 | The directory lists places within 50 miles. A wider area is reached by searching by name | Low. Discover says so | By design |
| D6 | The sidebar says "Conversations" and the tab says "Replies" | Low | One word, for whoever decides the release |
| D7 | The list of rows an import left out holds the first 200 | Low | As before |

## Checks

- `convex/prospectorDiscover`, `prospectorOpportunities`, `prospectorLookups`, `prospectorViewsChat`, `prospectorWallet` and
  `prospectorWalletWork` (`.test.ts`): the rules above, with Hunter, Overture and SAM.gov as stand-ins.
- `convex/prospectorBoundary.test.ts`, `convex/prospectorTenantPressure.test.ts`: the brief's own two, unchanged, for today's credits.
- `tests/journey/prospector-views.journey.ts`: a person using all of it, in a browser, on the real server functions.
- `tests/stress/prospector-views.stress.ts`: many companies at once, and a deep directory.
- `scripts/directory/load.test.mjs`: the loader.
