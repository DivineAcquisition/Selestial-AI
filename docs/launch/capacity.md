# Capacity on a large company

## On the real backend, with people signed in (December 31, 2026)

`tests/load/signed-in.mjs` against the sandbox's Convex deployment: a made-up company with **5,000 clients, 400 cleaners,
20,000 visits over 90 days and 100 staff**, its agents paused. Times are what a signed-in person waits for, network included.
Never production.

### Each page on its own

"First" is an answer nobody has asked for yet; "again" is the same one while nothing has changed.

| Page (function) | First | Again |
|---|---|---|
| Home: today (`overview:today`) | 616 ms | 51 ms |
| Home: this week (`overview:week`) | **7,243 → 727 ms** | 55 ms |
| Schedule: week (`overview:schedule`) | 446 ms | 55 ms |
| Dispatch: board page (`dispatchViews:boardPage`) | 271 ms | 57 ms |
| Dispatch: overview (`dispatchViews:overview`) | 643 ms | 54 ms |
| Clients: directory (`clients:directory`) | 834 ms | 55 ms |
| Clients: who needs you (`clients:needYou`) | 797 ms | 56 ms |
| Cleaners: directory (`workforce:directory`) | 1,576 → 1,189 ms | 72 ms |
| Activity: changes by people (`auditLog:list`) | 274 ms | 49 ms |

### Many people at once

Each opens a page, waits 2 to 5 seconds, opens the next, and changes something one time in three, for 25 seconds. They work
harder than people do, and every read goes to the backend: the app keeps an open page's answer and asks for less.

| People | Calls | Half within | 95% within | Slowest | Failed |
|---|---|---|---|---|---|
| 10 | 160 (6 a second) | 513 ms | 1.0 s | 1.3 s | 0 |
| 30 | 502 (20 a second) | 521 ms | 1.1 s | 1.6 s | 0 |
| 100 | 1,386 (55 a second) | 756 ms | 2.4 s | 3.3 s | 1 |

The one failure was 50 people saving the same three clients over and over: Convex tried it again by itself, lost each time, and
said so. Nothing was half saved.

Before the changes below, 10 people waited up to 9.1 seconds and 60 up to 10.8.

### What it found, and what was changed

1. **Home's "This week" read one address after another for every finished visit**, and then didn't use them. It no longer reads
   them, and Performance, which does use them, reads them together (`PlaceCache.warm`, `convex/lib/metrics/read.ts`). The
   stand-in backend had called this 505 ms: it has no travel time between reads.
2. **Building the client list for clients older than the list timed out**, and past the first 2,000 clients would never have
   reached the rest. It now goes 40 at a time from where it left off, and picks itself up if the page is closed part way
   (`clients:prepareDirectory`): 4,400 clients in a minute.
3. **The cleaners directory** named each cleaner's next client one at a time. They are read together.

### What it doesn't show

One company on the sandbox's own deployment: not many large companies at the same moment, not hours of it, and not agents,
texts, email or payments at volume. Production's plan may have more room than the sandbox's. The cleaners directory sends 675 KB,
which a slow phone will feel.

### How to run it again

With the sandbox's `CONVEX_DEV_URL` and `CONVEX_DEV_DEPLOY_KEY` (behind a proxy, `NODE_USE_ENV_PROXY=1` too):

```sh
node tests/load/signed-in.mjs setup            # once: the company is kept for next time
node tests/load/signed-in.mjs pages
node tests/load/signed-in.mjs crowd 10,30,100
```

It refuses a production key. Its people are `load-N@example.com` in the sandbox's access list.

## On a stand-in backend

Run December 31, 2026 with `convex/capacityScale.test.ts` (convex-test, Convex per-call limits on),
because this environment had no Clerk development key and the GHCR Convex backend image was denied.
The same reads are also in `tests/backend/capacity.mjs` for a throwaway self-hosted backend.
Every record is synthetic. Never production.

**What this does and does not show.** It shows whether the screens a team opens all day stay inside
the backend's per-call limits at Operate, Expand and large size, and whether a list is cut without
saying so. Timings are harness time on one machine, not production speed and not a load test.

| Size | Customers | Cleaners | Visits (over 90 days) |
|---|---|---|---|
| Operate | 200 | 25 | 800 |
| Expand | 600 | 75 | 2,400 |
| large (multi-location) | 5,000 | 400 | 20,000 |

## Results, December 31, 2026

One uncached call per read. "Before" is the same harness on the code before this change.

| Screen (function) | Operate before / after | Expand before / after | Large before / after |
|---|---|---|---|
| Home: today (`overview:today`) | 161 / 217 ms | 168 / 67 ms | **15,242** / 460 ms |
| Home: sidebar counts (`overview:sidebar`) | 115 / 19 ms | 496 / 42 ms | **11,756** / 280 ms |
| Home: this week (`overview:week`) | 73 / 25 ms | 619 / 52 ms | **9,301** / 505 ms |
| Schedule: week (`overview:schedule`) | 67 / 21 ms, 63 rows | 558 / 43 ms, 189 → 150 rows (paged) | **10,905** / 256 ms, **300 → 150 rows, truncated and paged** |
| Schedule: week, first page (`overview:schedulePage`) | — / 12 ms, 63 rows | — / 29 ms, 100 rows | — / 252 ms, 100 rows |
| Dispatch: board, week (`dispatchViews:board`) | 109 / 134 ms | 700 / 527 ms | 6,264 / 6,890 ms |
| Dispatch: overview, week (`dispatchViews:overview`) | 54 / 80 ms | 598 / 516 ms | 7,990 / 5,726 ms |
| Clients: directory, first page (`clients:directory`) | 59 / 87 ms, 0 rows | 1 / 1 ms, 0 rows | 91 / 1 ms, 0 rows |
| Cleaners: directory (`workforce:directory`) | 56 / 114 ms, 25 rows | 98 / 58 ms, 75 rows | 550 / 706 ms, 400 rows |
| Cleaners: week (`workforce:week`) | 16 / 28 ms | 66 / 38 ms | 329 / 464 ms |
| Customers: list (`customers:list`) | 13 / 13 ms, 200 rows | 20 / 12 ms, 600 rows | 68 / 99 ms, **2,000 → 5,000 rows** |
| Cleaners: list (`cleaners:list`) | 24 / 7 ms, 21 rows | 4 / 2 ms, 65 rows | 33 / 10 ms, **200 → 350 rows** |
| Visits, next 30 days (`jobs:list`) | 513 / 91 ms, 200 rows | 801 / 30 ms, 200 rows | 6,648 / 200 ms, 200 rows |
| Visits, next 30 days, first page (`jobs:listPage`) | — / 20 ms, 100 rows | — / 24 ms, 100 rows | — / 197 ms, 100 rows |

Every measured call stayed inside the harness limits. No call failed.

## What was fixed

1. **Home, Schedule and the sidebar hydrated every visit one assignment read at a time, and a week
   stopped at 300 visits.** `visitsBetween` (`convex/overview.ts`) now reads the range's live
   assignments in a few company-wide calls (a visit past the end of that read is asked for on its own, so a
   staffed visit never shows as uncovered) and names customers, properties and cleaners once
   (`convex/lib/overview/visits.ts`). A week returns the first 150 visits and `truncated: true`;
   `overview.schedulePage` loads the rest. The Schedule page asks for further pages. Home says when
   the week is cut and points at Schedule.
2. **`jobs:list` returned the first 200 visits and said nothing.** The array shape is unchanged for
   the previous site. `jobs:listPage` pages the same range. The creative studio's completed-visit
   picker uses the paged read and can load more. Coverage for a list is read from the company's live
   assignments in the range, not one query per visit.
3. **Customer and cleaner pickers hid older records.** `customers:list` now returns up to 5,000
   active customers (the large size). `customers:picker` says when that cap is hit. `cleaners:list`
   returns up to 1,000 of one status, so a 400-cleaner company is not cut at 200.
4. **The cleaners directory** still returns every cleaner under 1,000. Photos, crew membership and
   skill claims are read once for the company rather than once per person. (Convex's limits are 32,000
   documents and 4,096 reads a call. Requirements and weekly hours are read for every cleaner, because Dispatch
   and pay release decide who is ready from them.)

## Lists that stopped without saying so (January 1, 2027)

Looked for every read that stopped at a fixed number and was then used as if it were everything. Test: `convex/volumeCliffs.test.ts`.

- **The schedule sent to Google Sheets** (from Chat and from Settings) stopped at 500 visits. Every visit of the next two weeks is
  now in it, up to 3,500 in a sheet: more than the largest size above (about 3,100). A longer one goes into up to three sheets
  (10,500 visits), listed in one email. Past that it is **refused with the reason** instead of cut. Test at 3,200 visits for 3,200 clients with Convex's limits on: `convex/scheduleExport.test.ts`.
- **Calendar clashes, dispatch objectives, the map, drive times, contractor pay, "Paid this month", a client found by name or
  number, and the permission page** read past the first 500 to 2,000 rows, by the right end of the list, or say that more is left out.
- **Lists in the order their states are spelled.** Reading "the first 500 cleaners" gave the ones who had left, because "ended" comes
  before "ready": after 500 had left, contractor pay setup offered nobody. Cleaners for pay (`lib/cleaners/current.ts`), roles in a
  launch, Recruiter's progress, Knowledge, Quality's findings and its Insights are now read one state at a time, newest first.
- **Money to the team.** Finance, Team pay and the pay release add up the payments confirmed in a period, by the day they were
  confirmed, until about 5 MB of them are read: a bank payment keeps its whole story, so size runs out first. That is over six weeks
  of 400 cleaners paid weekly by bank transfer. Past it the newest are counted and the screen says "Only the newest … payments are
  added up here". Everything on its way is added up to 1,000 payments.
- **Chat's record search** says so when it could not look through every cleaner, role or applicant.
- **A long chat** shows its newest messages, says there are earlier ones and brings back more when asked (240 with an agent,
  600 with Selestial AI).

## Earlier runs (December 6 and 29, 2026)

Those runs used a self-hosted backend and a real development sign-in. They are not comparable
millisecond-for-millisecond with the harness above. They recorded the cleaners directory at 974 ms
cold at the large size, and the silent 200-row caps on `customers:list` and `jobs:list`.

## Known limits (not fixed)

1. **`jobs:list` still returns at most 200 visits.** Callers that still use the array (tests, and any
   screen not yet moved) see a cut list. The creative studio uses `jobs:listPage`.
2. **`customers:list` stops at 5,000.** A company past that is told on the customer list and the new
   visit form. The Clients directory is the search-backed list.
3. **Dispatch board and overview still hydrate 200 visits with per-visit reads.** The board screen
   already pages (`dispatchViews:boardPage`). Overview and the crew builder still call `board`, so a
   busy two-day or two-week window can omit visits past 200. The board answer already carries
   `truncated` and a total.
4. **Clients directory returned no rows here** because synthetic customers have no client-view rows. The run above fills them.
5. **A day past 600 visits.** Home and the day view name the first 600 visits of a day and say so; the week
   view pages through all of them.
6. **Chat openers** and Performance's 48-hour check look at the first 600 visits ahead.
7. **Google Calendar** is sent the next 1,000 visits within 60 days, and busy times are read 1,000 at a time.
8. **Measures of the past are samples.** Marketing's capacity uses the last 500 visits, Retention's and Quality's measures up to
   2,000 rows, a Jobber import 2,000 at a time.
9. **Contacts and cleaners matched by address** are read up to 4,000 and 1,000.

## How to run it again

Harness (no Clerk, limits on):

```sh
CAPACITY_SCALE=1 CAPACITY_SIZES=operate,expand,large CAPACITY_REPORT=capacity.json \
  npx vitest run convex/capacityScale.test.ts
```

Self-hosted throwaway backend, when a development Clerk key is available:

```sh
CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210 CONVEX_SELF_HOSTED_ADMIN_KEY=... \
CLERK_E2E_PROXY=1 NODE_USE_ENV_PROXY=1 CAPACITY_SIZES=operate,expand,large \
CAPACITY_REPORT=capacity.json node tests/backend/capacity.mjs
```

It refuses any backend that is not on this machine, and any sign-in instance that is not a development one.
