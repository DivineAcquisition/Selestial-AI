# Performance: the owner's dashboard

December 18, 2026. Performance replaces the interim Reports page. It sits on Home: **Today | Performance** at the top
of Home, one click apart. It is not a sidebar destination. `/app/reports` is its own address, and `/app/insights`
redirects there with its query. Each person can choose which view Home opens on (Customize › Home opens on). That
choice is their own, and nobody else's starting view changes.

## Where things are

| Part | File |
|---|---|
| Shared measurement contract: definitions, units, audiences, filters, versions | `convex/lib/metrics/contract.ts` |
| Pure calculations, each tested on its own | `convex/lib/metrics/{periods,change,revenue,conversion,retention,operations,result}.ts` |
| Bounded, indexed reads | `convex/lib/metrics/read.ts` (`READ_CAP` = 3,000 rows per read) |
| Company-scoped sections, records, preferences, goals | `convex/performance.ts` (area `reporting`) |
| Home's weekly summary, from the same library | `convex/overview.ts` (`week`, `landing`) |
| Saved views and goals | `convex/lib/metrics/schema.ts` (`performanceViews`, `performanceGoals`) |
| Page | `src/components/app/performance/*` and `src/app/(product)/app/reports/page.tsx` |
| Home's switch | `src/components/app/screens/home.tsx`, `src/components/app/performance/home-switch.tsx` |

Every query checks access on the server (`areaBuilders("reporting")`, then each measure's audience) before it reads.
A restricted measure comes back as `state: "restricted"` with no value. The shared Home query `overview.week` gains no
Owner-only field: cash stays Finance-gated there as before.

## Metric coverage

Clock: **period** means the selected dates. **Live** means as of now ("As of …") or the next seven days.

| Measure | Source | Event time | Grain | Owner | Who sees it | Coverage | Gap |
|---|---|---|---|---|---|---|---|
| Completed service revenue | `jobs` status completed, price from `priceCents` or the sales plan's quote | Visit start, local day | Visit | Dispatch + Services | everyone | Complete up to 3,000 completed visits per period. Above that it is marked incomplete and not compared | A visit repriced after completion moves its period. Unpriced visits are left out (and counted) |
| Completed visits | `jobs` completed | Visit start | Visit | Dispatch | everyone | As above | — |
| Average priced visit | revenue ÷ priced visits | Visit start | Visit | Dispatch + Services | everyone | As above | Service mix moves it |
| Booked future service | `jobs` scheduled, next 30 days | Visit start | Visit | Dispatch | everyone | Live | Plan visits not yet generated are not counted |
| Cancelled visits | `jobs` cancelled, skips counted apart | Original service day | Visit | Dispatch | everyone | Period | — |
| Inquiry conversion | `salesOpportunities` (+ `bookings.confirmedAt`) | Inquiry received | Inquiry | Sales | everyone | Up to 3,000 inquiries per period, read through the new `by_company_created` index | A booking cancelled after confirming still counts once, shown as cancelled |
| Recurring client retention | `servicePlans` + `recurringPlans`, distinct clients | Period's opening boundary → closing boundary | Client | Retention | everyone | Period | Only a plan's current pause is stored. A plan ended with no end date is unresolved |
| Cancellation churn | as above | as above | Client | Retention | everyone | Period | — |
| Open recovery cases | `retentionCases` open | Live | Case | Retention | everyone | Live | No complaint is not satisfaction |
| Capacity committed (next 7 days) | ready `cleaners`' `availabilityWindows`, `assignments` on scheduled `jobs` | Local days ahead | Cleaner-minute per day | Dispatch | everyone | Live | A spare Saturday can't cover a short Wednesday. Travel, skills and area still decide |
| Net collections | `payments` succeeded (manual included) − `refunds` succeeded/recorded | Settled time | Payment / refund | Finance | Finance access | Up to 3,000 each | Company-wide only: invoices aren't split by area |
| Outstanding balance | open `invoices` | Live | Invoice | Finance | Finance access | Live | No archived balances, so no comparison |
| Team, Quality, Marketing, Agent outcomes | `assignments`, `qualityReviews`/`qualityCases`, `marketing*`, `impactWork`/`outcomeRecords` | as each tab states | — | each agent | manager and up for Marketing and Agent outcomes | Period | Realized return and full acquisition cost need revenue and non-media costs matched to campaigns, which aren't captured yet. First response doesn't tell an automatic receipt from a person's reply |

Never shown to a cleaning company: provider costs, Selestial's margins, staff-only scores, intelligence research,
cross-company comparisons.

### One row traced to the screen

A completed visit on November 14 at Dana Whitfield's home, Standard clean, `priceCents` 21,000 →
`visitsIn(…, "completed", Nov 1 00:00 ET, Dec 1 00:00 ET)` → `revenueRows` (segment residential one-time, area 10001,
service Standard clean, no exclusion) → `summarizeRevenue`: one of 184 priced visits, summed once in cents →
3,864,000 → `result()` → `usd()` → **$38,640** on the tile. It also counts as one of the **108** beside Standard clean
in the breakdown, and appears in the evidence drawer under *Counted*, dated Sat, Nov 14, 2026.

## Formulas

- **Rates are summed before dividing:** numerator ÷ denominator over the whole period, never an average of daily rates.
  With no denominator the rate is a dash (—), never 0%.
- **Change:** a rate's change is in percentage points ("+4.0 pp", read as "up 4.0 percentage points"). Money uses
  relative percent with the dollar difference. Counts use the absolute difference. A change from zero is absolute. The
  direction comes from the definition (higher conversion is good, higher churn is bad). Capacity has no comparison:
  it is a forecast.
- **Explain change (revenue):** R = N × A. Volume = (N₁ − N₀) × A₀ and value = N₁ × (A₁ − A₀). Volume + value +
  rounding = R₁ − R₀, to the cent.
- **Conversion cohort:** eligible inquiries received in the period (spam, duplicates and hand-entered records are left
  out, with reasons). Booked means a confirmed booking by the cutoff. For an open cohort ("so far"), the comparison
  cohort uses the same number of days to book. When that window can't be matched, the change is withheld.
- **Retention:** the clients with an active plan at the opening boundary. Retained means active at the closing
  boundary. Paused clients are counted apart. Across a client's plans the order is active, then paused, then unknown,
  then ended.
- **Periods:** local half-open intervals [start, end) in the company's timezone, so DST and month lengths are exact.
  Presets: today, yesterday, last 7/30/90 days, week/month/quarter/year to date, previous month, custom. Comparisons:
  previous period of the same length, the same dates a year earlier, or none. A partial period is compared with the
  same elapsed span.
- **Integers throughout:** cents and minutes, rounded once, at display.

## Reconciliation evidence (fixture, frozen at Dec 18, 2026, 8:05 AM New York)

`convex/performance.test.ts` builds the reference company and checks every figure through the real queries:

| Figure | Expected | Result |
|---|---|---|
| Completed service revenue, Nov 1–30 | $38,640 (184 priced visits; 1 unpriced and 1 $100 correction left out) | ✓ |
| Against Oct 2–31 | $34,500 → +12.0% (+$4,140) | ✓ |
| Explain | +$7,820 volume, −$3,680 value | ✓ sums to $4,140 |
| Office clean segment drill-down | 16 visits, $3,120, "Hudson Offices · Office clean" | ✓ |
| Inquiry conversion | 40 / 125 = 32.0% vs 28 / 100 → +4.0 pp (a booking after the matched cutoff left out) | ✓ |
| Records | 40 booked, 125 eligible, 5 excluded | ✓ |
| Retention | 94 / 100 vs 96 / 100 → −2.0 pp; churn 2 / 100 | ✓ |
| Net collections | $1,000 − $80 = $920. A $50 credit and $200 still processing are not counted | ✓ |
| Needs attention | aged recovery case; 2 quotes worth $420 due by Fri, Dec 18 | ✓ |
| Roles | a manager sees Finance figures restricted, can't save goals; office can't see Marketing or Agent outcomes; no Reporting → refused | ✓ |
| Tenancy | two companies with the same external ids and dedupe keys stay apart | ✓ |
| Volumes above the old limits | 1,250 visits exact; a 3,001-visit comparison withheld, not truncated; 2,100 old deals don't crowd out the cohort | ✓ |

## Performance

- Overview subscribes to 8 queries: landing, view, goals, revenue, sales, retention, capacity and attention. Cash is
  added only when a cash headline or the Revenue tab needs it. The other tabs subscribe only while they are open.
- Every read uses a company index with a bound: at most 3,000 rows per status window, 300 cleaners, 50 campaigns,
  and so on. `asOf` is floored to five minutes, so a view reuses one result. Refresh moves it to now.
- No model is called on load or refresh. "Ask Selestial" only puts a question in Chat's composer.
- No chart or visualization package was added. The chart is one SVG component (`trend-chart.tsx`).

## Owner tasks, screen by screen

- **Change the period:** Performance › control strip › the period picker (presets, or the calendar button for custom
  dates) and *Compare with*. The header repeats the exact dates of both periods.
- **Correct missing inputs:** a tile's remedy link. *Review unpriced visits* opens the left-out visits in the evidence
  drawer. Capacity's *Open Cleaners* goes to where availability is set. Missing feeds are named under Needs attention.
- **Set goals:** Performance › Goals (Owner). Each change starts a new version from the day chosen. Nothing is filled in.
- **Verify a total:** click a tile, then *View records* (or a breakdown row's count). The drawer lists the records
  behind the figure and those left out, with reasons. *How this is calculated* gives the definition, and *Export CSV*
  writes the same rows with the period, comparison, filters, timezone, definition version and export time.

## Rollout, backfill, rollback

- **Rollout:** schema additions only: two new tables and one new index (`salesOpportunities.by_company_created`). No
  data migration. The first deploy builds the index. Members keep Today as their landing page until they choose
  otherwise.
- **Backfill:** none needed. Every figure is computed from existing records at read time. Daily summary tables are the
  future path past 3,000 rows a period, and the screens already say when a read was cut short.
- **Rollback:** revert the UI commit. `/app/insights` and Home's "This week" keep working from `overview.week`. The two
  new tables can stay empty. They hold no customer data, and company deletion and data export already include them.
