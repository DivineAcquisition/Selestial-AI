# Release checks, deployment and rollback

## What runs on every pull request

`.github/workflows/ci.yml`:

| Job | Steps |
|---|---|
| Lint, types, tests | `npx eslint --max-warnings 50` · `npm run typecheck` (the app) · `npx tsc --noEmit -p convex` (the backend) · `npx vitest run` with its JSON report · `scripts/test-evidence.mjs`: every test file in the repository ran and passed something, nothing is focused with `.only`, and the total is not far below the suite's size |
| Build (deploys nothing) and smoke | Fails if it holds `CONVEX_DEPLOY_KEY` or runs as a production build · `npm run build` with no backend and no keys · starts the built site and runs `tests/e2e/smoke.mjs`, which fails if fewer than its 38 checks ran or it found no script to scan for secrets |
| Interactions in a browser | Real screens over fixtures; mutations recorded, not sent (`tests/interaction/run.mjs`). Fails if fewer checks ran than the file defines; the fixture probe is refused in CI |
| Backend journeys: configuration | Decides whether the journeys can run: `ready` (the development key is offered to this run), `missing_configuration` (a trusted run without the `CLERK_SECRET_KEY` secret) or `untrusted` (a fork's pull request: development credentials are never offered to it). Reads whether the secret is set, never its value |
| Backend journeys (real sign-in, throwaway backend) | Starts **only** when configuration says `ready`; otherwise GitHub shows it as skipped, never as passed. Once started it fails closed: `journey-evidence.mjs preflight` (a development key, never `sk_live_`), a self-hosted Convex backend inside the job, this commit deployed to it, `tests/backend/journeys.mjs` and `redesign-journeys.mjs` with real development-instance tokens, then `journey-evidence.mjs verify` (both reports exist, name this commit, are fresh, finished, and every check the scripts define passed) |
| Release readiness | Runs last, whatever the others did (`scripts/release-readiness.mjs`). Writes a table to the run's summary: each job passed, failed, did not run, or is missing configuration, plus what no machine can check (pending manual verification). Fails on a required job that did not pass, on journeys that ran and failed, and on journeys missing their key once `REQUIRE_BACKEND_JOURNEYS` is `true`. The release gate requires it |

### Nothing passes without running (audit finding 04)

Until December 12, 2026 the journeys job reported success in seven seconds when its key was missing: every
step skipped itself. Now:

- A job that cannot run does not start, so it shows as **skipped**, and Release readiness names the reason.
  Skipped is never counted as passed by the release gate.
- A job that starts has no step that skips itself (`scripts/release-readiness.test.mjs` reads the workflow).
- Each runner fails if it checked less than it defines: Vitest's report against the repository's test files,
  the smoke run's 38 checks, the interaction runner's `check(` calls, the journeys' reports against the checks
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

The smoke run proves: public pages answer; the public offer is one plan at $299 with no trial and no plan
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

Last local run: 13 of 13 passed on December 6, 2026, against a self-hosted backend on the session machine.

Provider behaviour (duplicates, out-of-order events, 429s, timeouts) is covered with simulated providers in
the convex-test suite. That is not a provider sandbox: sandbox acceptance runs are listed under "Before the
first pilot company".

## Not in CI yet

- The signed-in browser runs (`tests/e2e/auth.mjs`, `cleaner-pages.mjs`, `applicant-pages.mjs`, `trust.mjs`).
  They need the running app as well as the backend. They can reuse the journeys job's backend once its
  secret exists.
- The journeys job uses the `latest` backend image. Pin it to a digest once it has run green.

## Branch protection (needs a repository administrator)

GitHub › Settings › Branches › Add branch ruleset for `main`:

- Require a pull request before merging.
- Require status checks to pass: **Lint, types, tests**, **Build (deploys nothing) and smoke** and
  **Interactions in a browser** and **Backend journeys (real sign-in, throwaway backend)**.
- Require branches to be up to date before merging.
- Block force pushes; do not allow deletion.
- Do not allow bypassing the above (include administrators).

This could not be applied from the session that added CI; it is listed as an owner action in `readiness.md`.

## The release gate: production builds wait for CI

Branch protection stops an unchecked merge, but Vercel builds every push to `main`, including a direct push
or a merge while checks are still running. So the production build checks for itself
(`scripts/release-gate.mjs`, called from `scripts/build.mjs` before anything is deployed):

- It asks GitHub for the check runs on the exact commit being built (`VERCEL_GIT_COMMIT_SHA`), and waits
  until every required check has finished. The newest attempt of each check counts.
- It proceeds only if every required check succeeded.
- A failed, cancelled, skipped or missing check stops the build, and so does a timeout (30 minutes by
  default, at most 40) or an unreadable answer from GitHub. Nothing is deployed, and the previous site and
  backend stay live.
- Required checks by default (`DEFAULT_REQUIRED_CHECKS`): **Lint, types, tests**, **Build (deploys nothing)
  and smoke**, **Interactions in a browser** and **Release readiness**. Override with `RELEASE_GATE_CHECKS`
  (comma-separated job names).
- **Backend journeys** are covered through Release readiness rather than by name: once they run, their failure
  fails Release readiness; while their key is missing they are reported, and they stop a release only once
  `REQUIRE_BACKEND_JOURNEYS` is `true` (see "Switching the journeys on").

Settings, all on Vercel's **Production** environment only:

| Setting | Purpose |
|---|---|
| `RELEASE_GATE_GITHUB_TOKEN` | Recommended. A fine-grained token with read-only "Checks" (and "Metadata") on this repository only. Without it the gate reads anonymously: GitHub allows 60 requests an hour per address, shared with other builds on the same machine. If it is rate-limited, the build stops (fail closed). |
| `RELEASE_GATE_TIMEOUT_MINUTES` | Optional, default 30, capped at 40 to stay inside Vercel's build limit. |
| `RELEASE_GATE_CHECKS` | Optional list of required job names. |
| `RELEASE_GATE_BYPASS` | Emergency only: the exact 40-character commit SHA to release without waiting. Matches nothing else. Remove it after use, and record the reason as an incident. |

`scripts/release-gate.test.mjs` covers:

- waiting;
- success;
- failure, cancellation and a missing check;
- reruns (the newest attempt wins);
- timeout;
- an unreachable GitHub;
- the bypass, which accepts only an exact SHA;
- a skipped required check stops a release.

`scripts/release-readiness.test.mjs` covers the readiness verdict (a failed, cancelled or skipped required job;
journeys that failed; missing configuration reported, then enforced; a fork's pull request) and reads the
workflow: the journeys job starts only when ready and has no step that skips itself, the configuration job reads
only whether the secret is set, readiness runs after every job, and the gate's names match the workflow's.

It has **not** run inside a real Vercel production build yet. The first production build after merge is
its first real run. Check that build's log for the line `Release gate: …`.

## How a release reaches production

1. Merge to `main`. Vercel's production build runs `scripts/build.mjs`.
2. The release gate waits for CI on that commit (above). If it does not pass, nothing is built or pushed.
3. The site is built. If that fails, nothing is pushed.
4. The Convex functions and schema are type-checked and pushed. If that fails, the build fails and the site
   that was just built is not published.
5. Vercel publishes the site.

Between 4 and 5, and for every browser tab already open, **the previous site talks to the new backend.** So:

- Never remove or rename a function, or add a required argument, in the same release as the site change
  that stops using the old form. Remove in a later release.
- Schema changes are additive: optional fields, new tables, new indexes, new values in a status list.
  Removing a field or narrowing a type is a second release after no row holds the old shape.

## Rolling back

The site and the backend roll back separately.

| | How | Careful |
|---|---|---|
| Site only | Vercel › selestial-ai › Deployments › the last good production deployment › **Promote** (or Instant Rollback). | Do **not** use "Redeploy" on an old commit: it re-runs the build and pushes that old backend code to live. |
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
