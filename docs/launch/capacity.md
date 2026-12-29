# Capacity on synthetic data

Run December 6, 2026 with `tests/backend/capacity.mjs`, on a self-hosted throwaway backend on one machine
(never production), as a signed-in Owner with a real development sign-in token. Every record is synthetic
(`convex/capacitySeed.ts`, refused on production).

**What this does and does not show.** It shows whether the screens a team opens all day stay inside the
backend's per-call limits (reads, documents, one paginated read per query, one second of execution) at two
company sizes, and roughly how long a first (uncached) load takes. It does not show production speed:
production runs on Convex's own hardware, adds network distance, and caches differently. It is not a load
test of many companies at once.

| Size | Customers | Cleaners | Visits (over 90 days) | Held visits |
|---|---|---|---|---|
| small (one location) | 500 | 50 | 2,000 | 9 in 10 accepted by a cleaner, nobody double-booked |
| large (multi-location) | 5,000 | 400 | 20,000 | same |

## Results

"Cold" is the first call, measured at the client (network and sign-in check included). Later calls are
served from the backend's query cache (2–8 ms) and are not a speed measure.

| Screen (function) | Small, cold | Large, cold | Before this change (large) |
|---|---|---|---|
| Home: today (`overview:today`) | 148 ms | 727 ms | passed |
| Home: sidebar counts (`overview:sidebar`) | 195 ms | 296 ms | passed |
| Home: this week (`overview:week`) | 202 ms | 460 ms | passed |
| Schedule: week (`overview:schedule`) | 175 ms | 283 ms | passed |
| Dispatch: board, week (`dispatchViews:board`) | 332 ms | 413 ms | **failed**: "ran multiple paginated queries" |
| Dispatch: overview, week (`dispatchViews:overview`) | 307 ms | 404 ms | **failed**: same |
| Dispatch: board page, week (`dispatchViews:boardPage`) | 120 ms | 121 ms | passed |
| Clients: directory, first page (`clients:directory`) | 50 ms | 51 ms | passed (see note 3) |
| Cleaners: directory (`workforce:directory`) | 163 ms | **974 ms** | **failed**: 3,912 reads, then "too many reads" |
| Customers: list (`customers:list`) | 30 ms, 200 rows | 26 ms, 200 rows | passed (see note 2) |
| Cleaners: list (`cleaners:list`) | 57 ms | 59 ms | passed |
| Visits, next 30 days (`jobs:list`) | 209 ms, 200 rows | 107 ms, 200 rows | passed (see note 2) |

Raw output: the script writes JSON when `CAPACITY_REPORT` is set.

## What was fixed

1. **Dispatch board and overview failed on any range with more than one page of visits.** The visit count
   (`countBetween`, `convex/dispatchViews.ts`) paged through the range, and a query may run only one paginated
   read. It is now one bounded read (`take(4001)`), reporting "more than 4,000" past that. Same answer, no
   failure.
2. **Cleaners directory read two records per visit in the next 14 days** (`commitmentsBetween`,
   `convex/lib/cleaners/schedule.ts`): a customer and the visit's assignments. At about 2,000 visits in the
   window it passed the per-call read limit. Now:
   - visits in the window are one range read, and live assignments one range read per status, through a new
     index `assignments.by_company_status_start` (additive);
   - customer names are read only for labels the screen shows (each cleaner's next visit, and visits of a
     cleaner with a conflict), at most 600 per call; past that a label says "a customer" instead of failing;
   - the "who is free" check and the subcontractor portal show no labels, so they read no customers at all.

   A reschedule ends every live assignment and offers again at the new time
   (`convex/lib/dispatch/reschedule.ts`), so an assignment's kept start follows its visit; the read takes a day
   either side and checks each visit itself, as the per-cleaner read already did.

## Live Jobs and readiness at the 200-visit cap (December 29, 2026)

Counted in the test harness, which counts lookups as Convex does (4,096 a call), not on a running backend. A visit used
to cost Live Jobs 21 to 29 lookups, so a day failed at about 195 visits with one cleaner each, 160 with two and 140 with
three. Dispatch › Operations failed at about 155 visits in the next 14 days with crews of three. Now, at 200 visits with
crews of three:

| Read | Before | Now |
|---|---|---|
| Live Jobs, the day (`fieldOps:day`) | 5,805, failed | 3,555; 3,999 with one cleaner in four late |
| Ready for the next two weeks (`dispatchReadiness:upcoming`) | 5,257, failed | 2,160 |

### Timed on the sandbox backend (December 29, 2026)

A made-up company with 150 cleaners and 200 visits of three on `terrific-avocet-835`, removed afterwards. Median of 5 to 7 uncached
calls, network included (a round trip is about 60 ms). "Before" read each visit after the last; now they are read side by side.

| Read | Before | Now |
|---|---|---|
| Live Jobs, 25 / 50 / 100 / 200 visits | 1.2 / 2.2 / 4.2 / 8.0 s | 0.4 / 0.5 / 0.9 / 1.5 s |
| Readiness, 200 visits | 2.4 s | 0.6 s |
| Dispatch overview, board | 2.9 s | 0.6 s |
| Matching a visit among 150 cleaners | 3.7 s | 0.8 s |

With 60 people reading at once (no pause between their calls), none of 995 calls failed. The same run found that jobs paging through every company's
visits stopped after their first page (`convex/sweepPages.test.ts`).

`intelligence/api:observe` ran past Convex's one second for this company. It was not only a matter of size: a team short of
people has up to 60 ways out tried on it, each a new forecast, and timed on one machine (not a running backend) 3 cleaners
with 20 visits took 1.7 seconds and 150 with 200 took 38. Nearly all of it was reading the clock again for the same cleaners
and days. Each is now read once (`teamTime`, `convex/intelligence/capacity.ts`): 0.02 and 0.05 seconds, with the same answers
(`convex/intelligence/capacityScale.test.ts`).

`convex/dispatchScale.test.ts` holds both under Convex's limits. The day has little room left at that size: anything
more it reads for each visit has to be read for the day at once, or the day loaded in parts.

## Known limits (not fixed)

1. **The cleaners directory is at the edge at the large size.** 974 ms cold at the client, of which about
   820 ms was execution, against a one-second execution limit. A company with many more held visits in the
   next 14 days, or with hundreds of cleaners each showing a conflict at once, can exceed it. Before onboarding
   a company of this size: page the directory's rows, or load each cleaner's next visit separately.
2. **Silent 200-row caps.** `customers:list` returns the 200 most recent active customers and `jobs:list` the
   first 200 visits in its range, without saying the list is cut. The customer pickers in agreements, chat,
   forms, records, retention and property prices use `customers:list`, so at a company with more than 200
   active customers older customers cannot be picked there. The creative studio's completed-visits list uses
   `jobs:list`. Fix: a search-backed picker (the clients directory already has a search index), and a
   `truncated` flag where a full list is implied. Not changed here, because both return plain arrays that
   eleven screens read.
3. **Clients directory returned no rows** because synthetic customers have no client-view rows (those are
   built by the clients sync). Its timing is for an empty first page and says nothing about a full one.
4. **Home: today at 727 ms cold** at the large size is the slowest read that is not at a limit. It reads the
   day's visits and their assignments; it is worth watching once a large company is live.

## Bounded-query review

Searched all non-test backend code on December 6, 2026.

- **Unbounded `.collect()`: 12 calls.** Each reads a set that is small by nature: a company's members
  (`controls.ts` ×2, `lib/controls/readiness.ts` ×2, `permissions.ts` ×2), connector connections for one
  account or company (`connectors.ts`, `jobberSync.ts` ×2), one action's permission rows
  (`lib/controls/policy.ts`), a company's pending approvals (`permissions.ts`), and a company's messaging
  top-ups (`messagingUsage.ts`). Only the last grows without end over time; it should become a bounded read
  before a company has years of top-ups.
- **Large `.take()` bounds:** 57 at 1,000, 56 at 2,000, 38 at 5,000, 6 at 10,000, and one each at 15,000 and
  20,000. A bound protects against unbounded reads, but a large one can still pass the per-call limits when
  combined with per-row reads, which is what happened to the cleaners directory. They are not each proven
  safe; the reads in the table above are the ones that were measured.

## How to run it again

```sh
CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210 CONVEX_SELF_HOSTED_ADMIN_KEY=... \
CLERK_E2E_PROXY=1 NODE_USE_ENV_PROXY=1 CAPACITY_SIZES=small,large \
CAPACITY_REPORT=capacity.json node tests/backend/capacity.mjs
```

It refuses any backend that is not on this machine, and any sign-in instance that is not a development one.
