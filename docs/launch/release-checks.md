# Release checks, deployment and rollback

What to go through before merging is in [RELEASE_CHECKLIST.md](../../RELEASE_CHECKLIST.md). This page says what each check proves.

## What runs on every pull request

`.github/workflows/ci.yml`:

Every job runs in parallel (timings and caches: `docs/foundation/10-delivery-pipeline.md`).

| Job | Steps |
|---|---|
| Change scope | Classifies the change (`scripts/change-scope.mjs`): docs, frontend, backend or critical. Unknown is critical. |
| Lint | `npx eslint --max-warnings 50` |
| Type-check the app | `next typegen`, then TypeScript 7 (`tools/typescript`). `npm run typecheck` is the same check with the site's own TypeScript 5, slower |
| Type-check the Convex backend | TypeScript 7, `tsc --noEmit -p convex` |
| Tests (1/8) … Tests (8/8) | `npx vitest run --shard=N/8` with its JSON report; shards balanced by recorded file times (`scripts/test-shards.mjs`) |
| Every test file ran | `scripts/test-evidence.mjs` on all eight shards' reports together: every test file in the repository ran and passed something, nothing is focused with `.only`, and the total is not far below the suite's size |
| Build (deploys nothing) and smoke | Fails if it holds `CONVEX_DEPLOY_KEY` or runs as a production build · `npm run build` with no backend and no keys (its type check is the job above) · starts the built site and runs `tests/e2e/smoke.mjs`, which fails if fewer than its 55 checks ran or it found no script to scan for secrets |
| Interactions in a browser | Real screens over fixtures; mutations recorded, not sent (`tests/interaction/run.mjs`). Fails if fewer checks ran than the file defines; the fixture probe is refused in CI |
| Browser journeys (owner, 1/4) … (booking, 2/2) | The owner’s journeys and a customer’s booking in a real browser, over the app’s own server functions with stand-in providers (below, "Browser journeys") |
| Backend journeys: configuration | Decides whether the journeys can run: `ready` (the development key is offered to this run), `missing_configuration` (a trusted run without the `CLERK_SECRET_KEY` secret) or `untrusted` (a fork's pull request: development credentials are never offered to it). Reads whether the secret is set, never its value |
| Backend journeys (real sign-in, throwaway backend) | Starts **only** when configuration says `ready`; otherwise GitHub shows it as skipped, never as passed. Once started it fails closed: `journey-evidence.mjs preflight` (a development key, never `sk_live_`), a self-hosted Convex backend inside the job (`ghcr.io/convex/convex-backend`, pinned to a commit SHA), this commit deployed to it without regenerating API types (the backend type check is the job above), `tests/backend/journeys.mjs` and `redesign-journeys.mjs` with real development-instance tokens, `customer-links.mjs` in a real browser (below), then `journey-evidence.mjs verify` (every report exists, name this commit, are fresh, finished, and every check the scripts define passed) |
| A new owner's first day (real app, sign-up and backend) | The whole trial, from the marketing site to an invoice sent (below). Starts and fails closed as the backend journeys do, on the same key |
| Release readiness | The one aggregate check, and the only one the release gate requires. Runs last, whatever the others did (`scripts/release-readiness.mjs`). Writes a table to the run's summary: each job passed, failed, did not run, was not needed for this change, or is missing configuration, plus what no machine can check (pending manual verification). Fails on a required job that failed, was cancelled, was skipped, or skipped its checks without a planned reason; on journeys that ran and failed; and on journeys missing their key once `REQUIRE_BACKEND_JOURNEYS` is `true`. On pull requests it is named **Pull request readiness** |

On pull requests each job first asks `scripts/change-scope.mjs` whether the change can affect it: a docs-only
change skips every check, a site-only change skips the backend's type check. Pushes to `main` and manual runs
always run every check. Each skip is listed, with its reason, in Release readiness's table, and a skip that the
Change scope job did not plan fails it.

### Nothing passes without running (audit finding 04)

Until December 12, 2026 the journeys job reported success in seven seconds when its key was missing: every
step skipped itself. Now:

- A job that cannot run does not start, so it shows as **skipped**, and Release readiness names the reason.
  Skipped is never counted as passed by the release gate.
- A job that starts has no step that skips itself (`scripts/release-readiness.test.mjs` reads the workflow).
- Each runner fails if it checked less than it defines: Vitest's report against the repository's test files,
  the smoke run's 55 checks, the interaction runner's `check(` calls, the journeys' reports against the checks
  each script defines.

### Switching the journeys on (owner action, in this order)

1. Add the `CLERK_SECRET_KEY` Actions secret: the **development** instance's secret key (`sk_test_…`).
   GitHub › Settings › Secrets and variables › Actions. Never the production key: preflight refuses it.
2. Re-run CI on `main`. "Backend journeys: configuration" says `ready`, the journeys job runs, and Release
   readiness shows it passed. From this point a journeys failure stops the release (Release readiness fails).
3. When it has passed on a few commits, add the repository **variable** `REQUIRE_BACKEND_JOURNEYS` = `true`
   (Settings › Secrets and variables › Actions › Variables). From then on a missing or removed key stops the
   release too, instead of being reported.

Until step 1, every run reports "Missing configuration" for the journeys and nothing is blocked by it.

The build deploys the live backend only when `VERCEL_ENV=production` **and** `CONVEX_DEPLOY_KEY` is set
(`scripts/build.mjs`). CI sets neither and holds no provider secret. Never add `CONVEX_DEPLOY_KEY` to the
repository's Actions secrets.

The smoke run proves: public pages answer; the public offer is one plan at $299 with no trial but the 7-day one and no plan
that cannot be bought; `/app` and `/staff` fail closed without sign-in; link pages with a made-up token leak
nothing; no provider secret is in the browser bundle. It proves nothing that needs sign-in or a provider.

### Backend journeys: what they prove

Real tokens from the development sign-in instance against a real Convex runtime, with no provider key set,
on a backend that is not production by name, so it sends to nobody:

- `/health` is minimal;
- an unsigned caller is told nothing;
- company creation is idempotent;
- invitations bind the role and refuse the wrong account and a spent link;
- roles are enforced by the backend;
- another company's id answers like a missing one;
- role changes and removals take effect on the next call;
- the team two-step rule's Owner precondition holds;
- staff factor evidence is accepted only from a verified token of the same session;
- unsigned webhooks get a 4xx.

`tests/backend/customer-links.mjs` then opens a quote, pay, sign and portal link in a real browser on the built site and breaks
each one inside Convex. The customer sees what happened and can Retry, one report is sent, and it holds no name, contact detail,
typed words or part of the link. Stripe's script is blocked, not answered, so no card is ever entered.

Last local run: 13 of 13 passed on December 6, 2026, against a self-hosted backend on the session machine.

Provider behaviour (duplicates, out-of-order events, 429s, timeouts) is covered with simulated providers in
the convex-test suite. That is not a provider sandbox: sandbox acceptance runs are listed under "Before the
first pilot company".

## Browser journeys

Three browser suites cover what matters most to a new customer. CI runs the first two on every pull request and on `main`, in
shards, and a failure stops the merge and the release. They use the app's own server functions with stand-ins for Stripe, Square,
Autumn, texts and email. On a failure the job keeps its screenshots for 14 days.

| Suite | Command | What it covers |
|---|---|---|
| Owner journeys | `npm run test:journeys` | First trial, setup, purchase, going live, two tabs, lost answers, phone sizes |
| Customer booking | `npm run test:booking` | Booking and paying on the real website, plans, pairs, a finished visit |
| Booking under stress | `npm run test:stress` | Crowds, random walks, bad connections. `STRESS=2` doubles it; `STRESS_SEED=…` repeats one walk |

`npm run test:critical` runs the first two after the one-company journey on the server (`convex/reliabilityBusinessJourney.test.ts`),
with none of the shell's own keys. The third, and ten thousand applicants at one company, are only on Actions › **Browser
journeys** › Run workflow. That one is not a required check, so a green Release readiness says nothing about it.

A journey that fails without a cause in the change is **quarantined, never deleted**: skip it with `it.skip`, and put the link of
its GitHub issue in a comment on the line above. Until the issue is closed, what it covered is not covered.

## A new owner's first day

`tests/trial-owner/` is the whole trial, one step after another, from the marketing site to an invoice sent: sign up, finish setup,
start the trial, create a service, take a booking, see it on the Calendar on a computer and a phone, post a job, receive an applicant,
book the interview, send the offer, connect Stripe, send the invoice. The steps are written once (`steps.mjs`) and run twice on every
pull request and on `main`:

| Where | Real | Stood in for |
|---|---|---|
| Browser journeys (`tests/journey/trial-owner.journey.ts`) | The screens and the server functions | Sign-in, Next.js's own server, Convex's runtime, every provider |
| **A new owner's first day** (`stack.mjs`, `day.ts`) | This commit's built app under `next start`, sign-up on the development instance, this commit's functions and scheduler on a throwaway Convex backend | Billing and Stripe (answered inside the job under their own names); email and texts are the product's own mock |

A step that breaks, a page that throws, or an answer of 400 or more from the app fails the second one, and with it the pull request and
the release. Its screenshots, the app's log and the backend's are kept for 14 days as the `first-day` artifact. It uses the same
`CLERK_SECRET_KEY` and the same rules as the backend journeys. **Not covered:** Stripe's own pages and answers. That takes a Stripe test
key; until then see "Before the first pilot company".

On a machine with Docker and the development key: `CLERK_SECRET_KEY=sk_test_… node tests/trial-owner/stack.mjs`, about four minutes.

## Sign-in settings: development against live

CI signs up in Clerk's development instance, customers in the live one, and each is set by hand. `node scripts/sign-in-parity.mjs`
compares what the two ask of a new person, from the settings page each publishes (no key), and fails when they differ. The first-day job
runs it before anything else, so after changing one instance in the Clerk dashboard, change the other the same way.

## Not in CI yet

- The signed-in browser runs (`tests/e2e/auth.mjs`, `cleaner-pages.mjs`, `applicant-pages.mjs`, `trust.mjs`).
  They need the running app as well as the backend, which `tests/trial-owner/stack.mjs` now starts.

## Branch protection (needs a repository administrator)

GitHub › Settings › Branches › Add branch ruleset for `main`:

- Require a pull request before merging.
- Require status checks to pass: **Pull request readiness** (the aggregate's name on pull requests). It
  stands for every job; requiring the individual jobs as well is unnecessary.
- Require branches to be up to date before merging.
- Block force pushes; do not allow deletion.
- Do not allow bypassing the above (include administrators).

This could not be applied from the session that added CI; it is listed as an owner action in `readiness.md`.

## The release gate: production builds wait for CI

Branch protection stops an unchecked merge, but Vercel builds every push to `main`, including a direct push
or a merge while checks are still running. So the production build checks for itself
(`scripts/release-gate.mjs`, run by `scripts/next-build.mjs` inside Convex's `--cmd`, before anything is pushed
or published):

- It asks GitHub for the check runs on the exact commit being built (`VERCEL_GIT_COMMIT_SHA`) while the site
  compiles beside it. The newest attempt of each check counts.
- It proceeds only when **Release readiness** has succeeded (`DEFAULT_REQUIRED_CHECKS`; it replaces the three
  job names it used to list). Only a full run (push to `main`, or a manual run) carries that name, so a pull
  request's scoped run can never vouch for a production build. Override with `RELEASE_GATE_CHECKS`.
- It stops at once, without waiting for the aggregate, when any job the aggregate depends on fails, is
  cancelled or times out (`CI_REQUIRED_JOBS`).
- **Missing checks** are named: if CI finished on the commit without the required check, or no CI run started
  within 10 minutes, the build stops and says which check is missing. Only runs for the branch being built
  count here, so a pull request's finished run on the same commit cannot make main's check look missing.
- **A newer merge does not stop a release** whose own checks passed. Just before passing, if the branch has moved on, it
  releases the commit unless something newer is live, or a newer merge has passed its checks too (that build contains this
  commit). An older build never overwrites a newer release. It stops as superseded when the commit has left the branch,
  or when nothing can say what is live. What is live comes from `VERCEL_GIT_PREVIOUS_SHA` and GitHub's deployments. Set
  `RELEASE_GATE_ALLOW_SUPERSEDED` to the exact SHA to release an older commit on purpose.
- **CI on `main` runs one commit at a time**, and the newest merge goes next. A merge in between shows its checks as
  cancelled; its code is checked and released with the newer one.
- **GitHub problems are told apart:** a rejected token (401/403) stops at once (`credentials`); a rate limit waits
  for the reset if it comes before the deadline, else stops (`rate_limited`); an outage (5xx, timeouts) is
  logged as "state unknown" and retried with backoff up to a minute, never mistaken for "still pending".
- Polls every 5 seconds with a token. Without one it asks at 0, 4 and 8 minutes and then once a minute: at most 15 requests
  a release, of the 60 an hour GitHub allows, where it used up to 34 (`ANONYMOUS` in the script). It uses conditional requests, which do not count against the
  rate limit when nothing changed; it slows down when the remaining limit runs low.
- A timeout (30 minutes by default, at most 40) stops the build. Whatever stops it, nothing is pushed or
  published, and the previous site and backend stay live. The log says how long it waited, how many polls and
  requests it made, and why it stopped.
- Because the gate proves the type checks passed on this commit, the production build does not repeat them
  (`scripts/build-plan.mjs`); under `RELEASE_GATE_BYPASS` it type-checks the site and backend itself.
- **Backend journeys** are covered through Release readiness rather than by name: once they run, their failure
  fails Release readiness (and stops the gate at once); while their key is missing they are reported, and they
  stop a release only once `REQUIRE_BACKEND_JOURNEYS` is `true` (see "Switching the journeys on").

Settings, all on Vercel's **Production** environment only:

| Setting | Purpose |
|---|---|
| `RELEASE_GATE_GITHUB_TOKEN` | Needed for 5-second polling. A fine-grained token on this repository only, read-only **Checks**, **Contents** and **Metadata**. Without it, or while its hourly allowance is spent, the gate polls once a minute after a quiet start, anonymously: 60 requests an hour per address, shared with other builds on the same machine. The first gate line in the build log says whether it is set; its value never appears. |
| `RELEASE_GATE_TIMEOUT_MINUTES` | Optional, default 30, capped at 40 to stay inside Vercel's build limit. |
| `RELEASE_GATE_CHECKS` | Optional list of required check names (default: **Release readiness**). If it is set to the old names (**Lint, types, tests** …), remove it: those checks no longer exist and the gate would stop every build as missing. |
| `RELEASE_GATE_ALLOW_SUPERSEDED` | Optional: the exact SHA of an older commit to release even though its branch has moved on (a deliberate redeploy). Matches nothing else. |
| `RELEASE_GATE_BYPASS` | Emergency only: the exact 40-character commit SHA to release without waiting. Matches nothing else. The build then runs both type checks itself. Remove it after use, and record the reason as an incident. Never a way to deploy faster. |

`scripts/release-gate.test.mjs` covers, against a simulated GitHub: waiting; success within one 5-second poll;
a failed test shard and a cancelled job stopping the gate before the aggregate; missing checks (CI finished
without it, CI never started); reruns (the newest attempt wins); rate limits (wait for reset, or stop when the
reset is past the deadline); an invalid token; outages and recovery; timeout; the bypass, which accepts only an
exact SHA; superseded, diverged and still-current commits; and that `.github/workflows/ci.yml`'s job names match
the gate's. `scripts/release-readiness.test.mjs` covers the aggregate (a failed, cancelled, skipped or silent job; a skip on
main; a planned and an unplanned skip on a pull request; journeys that failed; missing configuration reported,
then enforced; a fork's pull request) and reads the workflow; `scripts/build-pipeline.test.mjs` runs the
production build scripts with a stand-in `npx`: a failed gate kills the site build, a failed Convex deploy fails
the build, and a preview never deploys a backend.

The gate has **not** run inside a real Vercel production build in this form yet. The first production build after
merge is its first real run. Check that build's log for the lines `Release gate: …` and `Release report for …`.

## How a release reaches production

1. Merge to `main`. Vercel's Ignored Build Step skips the build if everything since the live deployment is
   documentation (`scripts/vercel-ignore-build.mjs`); otherwise the production build runs `scripts/build.mjs`.
2. The site builds while the release gate waits for CI on that commit (above). If either fails, nothing is
   pushed or published.
3. The Convex functions and schema are pushed. If that fails, the build fails and the site that was just built
   is not published.
4. Vercel publishes the site. `.github/workflows/deploy-report.yml` then checks that production answers and
   records the timings.

Between 4 and 5, and for every browser tab already open, **the previous site talks to the new backend.** So:

- Never remove or rename a function, or add a required argument, in the same release as the site change
  that stops using the old form. Remove in a later release.
- Schema changes are additive: optional fields, new tables, new indexes, new values in a status list.
  Removing a field or narrowing a type is a second release after no row holds the old shape.

## Rolling back

The site and the backend roll back separately.

| | How | Careful |
|---|---|---|
| Site only | Vercel › selestial-ai › Deployments › the last good production deployment › **Promote** (or Instant Rollback). Promoting reuses the built deployment: no build, no gate, no backend push. | Do **not** use "Redeploy" on an old commit: it re-runs the build and would push that old backend code to live. The release gate now stops such a build as superseded unless `RELEASE_GATE_ALLOW_SUPERSEDED` names it. |
| Backend only | From a checkout of the last good commit, with the production deploy key: `npx convex deploy`. Functions return to that commit. | The schema must still accept every row written since. Additive changes make this safe; a field the newer code wrote stays in the rows and is ignored. Data is not rolled back. |
| Both | Site first (Promote), then backend. | Same as above. |
| Data | Restore from a backup into a **new** deployment and verify there (docs/operations/05-recovery-runbook.md). | Never restore over production as a test. Reconcile payments and messages with the providers before releasing restored work. |

After any rollback, open `/staff/operations`: checks should be fresh, alerts delivering, and `/health` 200.

## Before the first pilot company

Run, in this order, against the test backend and then once on production with a controlled company:

1. Buy the plan with a Stripe test card; confirm one subscription, the credits, and one invoice.
2. Refresh and revisit; confirm no second subscription.
3. One AI answer in Chat: one hold, one charge. Stop one mid-way: hold released.
4. Add messaging funds; send one text and one email to `TEST_RECIPIENTS`; compare the balance with the statement.
5. Fail a payment with Stripe's failing test card; confirm the lock, "I've paid, check again", and the unlock on payment.
6. Connect a Gmail mailbox; confirm the address confirmation step; disconnect.
7. Texting (production only, with approval): registration, one number, one text out, a reply, STOP, START.
8. One visit through Dispatch on a real phone: offer, accept, check-in, photos, submit, send back, resubmit, close.

Record each result, with date and commit, in `readiness.md` under its gate.
