# End-to-end reliability: engineering report, December 23, 2026

Branch `claude/dreamy-mayer-mk6gif`, from `main` at `7e879f843f31ba886ae6f718a0669dee41a34065`. Not merged, not deployed.

## What this was measured against

| What | Evidence |
| --- | --- |
| Website in production | Vercel `selestial-ai`, production deployment `dpl_4XJFe2HgStKNwcu1MiukwsazV9Er`, READY, built from `7e879f8` |
| Backend in production | `https://api.selestial.io/health` answered `{"ok":true}`. **Which code it runs was not verified**: the build deploys both together, but a Vercel deployment proves only the site |
| Live booking pages | www `/book-a-call` and access `/ai-team` both serve the Cal.com calendar (read from their public scripts) |
| Production records | Read-only queries on `stoic-gazelle-731`, December 23, about 16:00 UTC, after Malik confirmed the key may be used here. Counts, states and setting names only. Nothing was written by those reads, except that one unsigned test request to `/webhooks/cal` was refused and counted |

The audit of December 22 was of `24eeab9`, one merge earlier. Its findings were checked again against the code, not copied.

## What production showed

| Read | Found | Means |
| --- | --- | --- |
| Demo bookings | **None, ever**, and no confirmation-page key either | The Setup funnel has never recorded a call |
| `/webhooks/cal` | Secret set; no delivery ever accepted; two refused on December 21 (16:48 and 20:06 UTC) for their signature | Most likely the secret in Cal.com and in Convex differ. Finding 2 below comes after this one: both have to be fixed |
| `/webhooks/crm` (customers' HighLevel) | About 3,400 refused since December 15, still arriving; none seen accepted. All three connections are disconnected | Check the public key against HighLevel's current one before anyone connects again |
| `/webhooks/autumn` | 88 refused since December 15; others accepted, the last on December 20 | Probably a second endpoint or environment posting to the same address with another secret |
| Prospects | 4: three in Booking Incomplete, one Call Booked (iClosed). None has a next step with a date | - |
| GoHighLevel sync | Parked jobs saying the pipeline's stages are missing; the last setup check found nothing missing; last success December 14 | Retry them from Settings › Bookings |
| Held texts | 4, for company messaging balance, 4.8 to 11.8 days old | Not quiet hours, registration or Telnyx. With this branch they close unsent |
| Telnyx | $16.15, key accepted | Low. The filing threshold needs a person in Telnyx |
| Agent runs, 7 days | Sales 7 and Retention 7, all daily checks, all done; company chat 2 | The other six agents had no event to act on |
| Hunter | Key accepted, Free plan, 50 credits; `HUNTER_PLATFORM_USE` was not set | Turned on later that day at Malik's request. The one setting changed in production |
| Growth senders, `TAX_ID_KEY`, `DEMO_CAL_EVENT_TYPE_IDS` | Not set | As the audit said. With no event list, every Cal.com event type counts as a sales call |
| Ad spend | No entry in either table | No cost figures can be shown |

## Root causes and fixes

| # | Finding | Root cause | Fix | Regression test |
| --- | --- | --- | --- | --- |
| 1 | 1/1, 2/2, 3/3 failed runs read "Healthy" | The rate rule needed four runs before it could say anything else | Every run failing is a problem from the first; small samples said apart; blocked, interrupted, partly done, awaiting approval, cancelled named. Thresholds from four runs up unchanged | `convex/agentHealthSmallSamples.test.ts` |
| 2 | **A Cal.com booking could not reach the pipeline** | `/webhooks/cal` wrote `demoBookings` only; GHL and iClosed had their own handoffs, Cal.com had none, and the prospect tables could not even name it | `convex/lib/prospects/cal.ts`, one writer used by the webhook, the host's word and reconciliation | `convex/calProspects.test.ts` |
| 3 | Campaign lost when a visitor closed the tab | The embed passed bare `utm_*`; Cal.com returns only `metadata[...]` in its webhook | Both forms are passed; the webhook reads them | `src/components/campaign/cal-widget.test.tsx` |
| 4 | Work lost when the AI model is down | The runtime claimed events, told workflows to stand down, then failed with no retry; with no key at all it still claimed them | Work stays with the workflow while no model can answer; a failed event run goes on after 5 and 30 minutes only if the runtime still has it | `convex/agents/runtimeRecovery.test.ts` |
| 5 | A record stuck for good | A queued run whose worker never began was invisible to the sweep, and every later event joined it | The sweep starts it again, or closes it after a day | same |
| 6 | Daily sweeps stopped at 2,000 settings rows and included closing companies | One bounded read; no closed check on that path | Pages through all; closed companies skipped everywhere | same |
| 7 | Readiness knew connections for Recruiter only | Hand-written per agent | Each action read from the same check Agent Controls uses, with the step and who takes it | `convex/intelligence/actionReadiness.test.ts` |
| 8 | Connected integrations read healthy on no, or ancient, evidence | Only Gmail passed any signal | Structured reasons, and every card's own last success; untested, stale, expired, permission missing apart | `convex/lib/integrationHealth.test.ts` |
| 9 | Held texts never expired (oldest 11 days) | Policy was re-asked, age was not | Closed unsent after 3 days, 7 when a person paused them | `convex/heldMessages.test.ts` |
| 10 | Quality verified corrections whatever the Owner set | No code read `quality.verify_correction` | Ask me first and Off now wait for a person | `convex/qualityAgent.test.ts` |
| 11 | Sales offered a Google Ads permission nothing carries out | The path was retired, the switch was not | Marked unavailable, with why. A test refuses any permission no code reads | `convex/lib/controls/enforced.test.ts` |
| 12 | Meta, Square and Jobber checks read as faults | A send-only token may not read a dataset; a bare 401 is also the answer to the check's made-up token | Said as unproven, with real use beside each key | `convex/keyHealth.test.ts` |
| 13 | Webhook secrets could never be shown as proven | Accepted deliveries were not recorded | Each route's last accepted delivery, at most one write in ten minutes | `convex/testingCenter.test.ts`, `convex/keyHealth.test.ts` |
| 14 | Two spend tables gave two costs | Setup and Growth each read their own | One reading; conflicts flagged | `convex/lib/growth/spend.test.ts` |
| 15 | Staff screens said iClosed books the calls | Written before December 9 | Corrected; an old link in Growth settings is flagged | - |

## Capabilities

Allowed results: Verified live, Verified sandbox, Automated tests only, Configured only, No activity, Blocked, Failed,
Planned. Nothing here is Verified sandbox: no sandbox credentials were available, so nothing was deployed to it. The
full table, one row per action and integration, is `docs/reliability/40-coverage.md`; Staff › Operations › Testing Center
adds each backend's own evidence.

| Capability | Environment and build | Expected outcome | Observed evidence | Result | Remaining action and owner |
| --- | --- | --- | --- | --- | --- |
| Cal.com booking → one prospect, one opportunity | Local, this branch | Repeats, moves, cancellations and late deliveries end in one place | 19 tests; a journey test replays every callback | Automated tests only | Malik: check GoHighLevel stage workflows, approve merge, book one test call |
| Ad → booking → payment → onboarding | Local, this branch | One Schedule, one Purchase, one customer, one intake, no message from Selestial | `convex/journeyAdToCustomer.test.ts` | Automated tests only | As above |
| Agent runtime, gate and approvals, eight agents and company chat | Local, this branch | An approval binds to the exact action; nothing runs twice | `convex/agents/*.test.ts` | Automated tests only | Engineer: run each agent once on the sandbox with a live test model |
| Recovery after a model outage | Local, this branch | One run, one charge, no double work | 10 tests | Automated tests only | Watch Agent health after release |
| Telnyx and Quo texting | Not reached | Only live texts whose time hasn't passed | Policy and expiry tests | Automated tests only | Malik: Telnyx balance and the account warning, in Telnyx |
| Resend | Not reached | Delivered, bounced and unsubscribed recorded | Existing suite | Automated tests only | Staff: Key health after release |
| Stripe, Autumn | Test stand-ins | Ownership, refunds and first payment counted once | Existing suite, journey test | Automated tests only | - |
| Square, Jobber, HighLevel, QuickBooks, Google | Provider stand-ins | OAuth, refresh, reconnect, revoke | Existing suites | Automated tests only | Engineer: connect one sandbox account of each |
| Hunter discovery | Production, `7e879f8` | Finds businesses inside a company's limit | Key accepted; `HUNTER_PLATFORM_USE=approved` set December 23 at Malik's request; rate card `2026-12p` in force the same day; no search has run | Configured only | Staff: finish one Prospector setup, run one small search and check the credits charged |
| Taxpayer numbers | Local | Nothing collected without a key | `convex/lib/cleaners/taxKey.test.ts` | Automated tests only | Malik: set `TAX_ID_KEY` before 1099 collection (`docs/operations/12-tax-key.md`) |
| Meta spend read from Meta | - | Spend read, not typed | No code writes a `meta_api` entry | Planned | Not started |
| QuickBooks Payments, PayPal, Meta Lead Ads, Outlook, OneDrive, Yelp, Facebook Reviews, Xero | - | Labelled planned, left out of working counts | Catalog and a test | Planned | - |

Execution, delivery and outcome are kept apart: a test proves execution against a stand-in. No delivery and no business
outcome was observed in this work.

## Verification

Run on December 23, 2026 on this branch, after `npm ci`, with no deploy key in the environment. Baseline: the same suite
on untouched `7e879f8`.

| Check | Before | After |
| --- | --- | --- |
| Full suite, four shards as CI runs them, checked by `scripts/test-evidence.mjs` | 6,434 tests: 6,409 passed, 0 failed, 25 skipped | 6,539 tests in 735 files: **6,514 passed, 0 failed, 25 skipped**; every test file ran |
| Type check, app and backend | - | Clean |
| Lint | - | 0 errors, 15 warnings (limit 50); none in changed files |
| Production build (`npm run build`, no backend deployed) | - | Built |
| Built site, smoke | - | 55 of 55 |
| Real browser: keyboard, dialogs, phone width | - | 115 of 115, four of them new for the Testing Center |
| Real browser: objectives | - | 18 of 18 |

The same 25 are skipped before and after: 19 live model evaluations and one Quality reader evaluation that are billed,
one waiting for real job-board samples, one that records screens, and three that read a customer import kept outside Git.
`convex/agents/runtime/stepWords.test.ts`, which could not load its imports in the audit's partial checkout, loads and
passes. The browser checks used this container's Chromium through `PLAYWRIGHT_CHROMIUM`.

Two mistakes made on the way were caught by these checks and are fixed: a new table named the same as the customer
webhooks' own (now `providerCallbacks`, with `convex/schemaTables.test.ts` guarding every name), and erasure of a person
who had booked a call (now covers the new prospect record, and a later callback can't bring them back).

Run again: `npm ci`, `npx vitest run`, `npm run typecheck`, `npx tsc --noEmit -p convex`, `npx eslint --max-warnings 50`,
`npm run build` (never with `CONVEX_DEPLOY_KEY` and `VERCEL_ENV=production` set: that deploys),
`node tests/interaction/run.mjs`, `node tests/objectives/run.mjs`.

## Not proven

- 27 rows in the coverage table have no automated test that names the action. They may be reached by a test under another
  name; none is claimed.
- The journeys of the brief that are covered by several tests rather than one: Recruiter signup to onboarding, prospect to
  quality review, two companies sharing contact data (`docs/reliability/35-regression-map.md` has where).
- The app's own screens signed in, in a browser: needs a Clerk test key.
- Whether Cal.com's live webhook sends `metadata[utm_…]` as its embed guide says. The first real booking shows it.

## Blocked for release

| Path | Why | Until |
| --- | --- | --- |
| Releasing any held text | Needs Malik's approval; expiry closes stale ones without sending | Never in bulk |
| Growth journeys and the demo follow-up going live | GoHighLevel owns those messages; both on would send twice | GoHighLevel's copy of each step is confirmed off |
| Selestial's own call bookings | Production refuses Cal.com's deliveries | The secrets match and a test booking arrives |

Nothing else found here loses a lead, sends or charges twice, crosses companies, bypasses an approval or hides a failure
once this branch is live **and the Cal.com secret matches**. Until then a Cal.com booking reaches neither Setup nor the
pipeline.

## Rollout

1. Make the Cal.com webhook's secret and `CAL_WEBHOOK_SECRET` the same, and send Cal.com's test. Until it is accepted no
   booking reaches Selestial at all, merged or not. Then, in GoHighLevel, check which stage workflows are active (`docs/sales/message-ownership.md`). Do both first.
2. Merge. Vercel's production build deploys the backend, then the site, after CI passes on the commit.
3. Within the hour: Staff › Key health › Check all keys; Operations › Testing Center; Growth › Settings › Bookings.
4. Book one test call on `/book-a-call`, move it, cancel it. Expect one prospect moving through 3, 4 and 5.
5. Compare Cal.com's own list of bookings since December 9 with Settings › Bookings. None was recorded, so any real one
   has to be added by hand.
6. A day later: Agent health, and the held messages list, which should hold nothing older than a week.

## Rollback

Schema changes only add: tables `providerCallbacks` and `testRuns`; optional fields `agentRuns.autoRetries` and `dueAt`,
an index, `cal` as a calendar. Nothing was removed or renamed, so the previous site works on the new backend.

- The site: promote the previous deployment in Vercel (Promote, not Redeploy).
- The backend: revert the code on `main` and let the build deploy it, but **keep three schema files as they are here**:
  `convex/agents/runtime/schema.ts`, `convex/lib/prospects/schema.ts` and `convex/lib/operations/schema.ts`. Convex
  refuses a schema that existing records don't fit, and minutes after release there are agent runs with `dueAt`. A full
  revert would fail its schema check and change nothing.
- Prospector's prices: `BILLING_RATE_CARD=2026-12r`. Hunter: remove `HUNTER_PLATFORM_USE`.
- One part at a time, without a deploy: `AGENT_EVENTS_DEFAULT=off` returns events to the workflows;
  `AGENT_RUNTIME_PAUSED=1` stops agents; clearing `CAL_WEBHOOK_SECRET` stops booking intake (bookings are then lost, so
  only in an emergency).

## Settings named here (names only)

`CAL_WEBHOOK_SECRET`, `DEMO_CAL_EVENT_TYPE_IDS`, `DEMO_CAL_ORGANIZERS`, `GHL_PRIVATE_INTEGRATION_TOKEN`, `GHL_LOCATION_ID`,
`GROWTH_EMAIL_FROM`, `GROWTH_REPLY_DOMAIN`, `GROWTH_SMS_FROM`, `GROWTH_SMS_PROFILE_ID`, `HUNTER_PLATFORM_USE`, `TAX_ID_KEY`,
`TAX_ID_KEY_PREVIOUS`, `AGENT_EVENTS_DEFAULT`, `AGENT_RUNTIME_PAUSED`, `SANDBOX`, `SANDBOX_DEPLOYMENT`, `SELESTIAL_RELEASE`.

## Staff screens

- Testing Center: https://app.selestial.io/staff/operations/testing
- Agent health: https://app.selestial.io/staff/operations/agent-health
- Key health: https://app.selestial.io/staff/keys
- Bookings and reconciliation: https://app.selestial.io/staff/growth/settings/booking
