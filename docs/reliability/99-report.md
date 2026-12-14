# Reliability work: final report

Branch `claude/magical-pasteur-qhvi99`, from `main` at `b0ddd26`. The batches (findings 01–08 and batches 09–15)
were merged by the owner as PR #313 (`98b29aa`, December 13). The sections built after it (15 to 37 below) were
merged as PR #325 (`3145d58`, December 14) once every check passed, at the owner's request. A third pull request
from the same branch bounds the remaining whole-table reads, runs a Google outage through the real worker, and adds
browser checks for the recovery components and for leaving unsaved edits ("After PR #325" below). Nothing here
charged a card or sent a message. The batch-by-batch record is `docs/reliability/00-tracker.md`.

This report says what was changed and how it was checked. It does not say the platform is enterprise-ready.
Several checks need configuration this session doesn't have (see "Configuration checklist"). Until they run,
those parts are **implemented and tested here, not verified in production**.

## The eight audit findings

All eight were revalidated against `b0ddd26` before any change (tracker, "Audit findings").

| # | Finding | State | How it was checked |
| --- | --- | --- | --- |
| 01 | A processing payment shown as paid | Fixed | Only an invoice Stripe marks `paid` is paid. Processing is its own state, and Pay is never offered twice. Provisional unlock per the owner's decision. Tests: `billingWorkspace.test.ts`, `billingLock.test.ts` |
| 02 | Billing refresh fan-out, swallowed errors, endless polling | Fixed | One coalesced refresh per company, bounded polling, calm error with "Try again". Tests: `use-billing-refresh.test.ts`, `retry-policy.test.ts` |
| 03 | File inspection enforced unevenly | Fixed | One policy on every read path: hold while checking, hold after a failed check, never serve refused files. Email attachments were added in Batch 09. Tests: `fileIntake.test.ts`, `managedEmail.test.ts`, `failureSimulation.test.ts` |
| 04 | CI green when the signed-in journeys were skipped | Fixed in section 36 (without blocking deploys before the key exists) | The journeys job no longer skips its own steps. "Backend journeys: configuration" decides first: without `CLERK_SECRET_KEY` the job does not start, so GitHub shows it as skipped, never passed, and the new "Release readiness" job reports "Missing configuration". A fork's pull request is never offered the key. Once started, the job fails closed (preflight, then `verify` on reports bound to the commit). Release readiness is now required by the release gate: it fails when journeys ran and failed, and on a missing key once `REQUIRE_BACKEND_JOURNEYS=true`. Unit tests, smoke and interactions now fail if fewer checks ran than they define. Tests: `release-readiness.test.mjs`, `test-evidence.test.mjs`, `journey-evidence.test.mjs`. The journeys themselves still have not run in CI: that needs the secret (see the checklist). |
| 05 | Onboarding draft deleted on a revision mismatch | Fixed | Server drafts (14 days) plus a short local copy. Conflicts are kept side by side. Tests: `drafts.test.ts`, `autosave.test.ts` |
| 06 | Agent chat messages not deduplicated | Fixed | A client key per message on all six chat entry points. A resend finds the first message and run. Tests: `agents/chat.test.ts` |
| 07 | Swallowed promise failures | Fixed (37 converted; 21 left on purpose, each listed with why) | Failures are reported as kind, area and route, with hashed reporter. A repeated failure opens an incident. Tests: `clientFailures.test.ts`, `report-failure.test.ts` |
| 08 | Sign-in and workspace recovery | Fixed | Returns keep their query string. Automatic recovery has bounded backoff, then a calm "session not accepted" screen. Tests: `recovery.test.ts` |

## What else was built

| Batch | Area | State |
| --- | --- | --- |
| 09 | Integrations and messaging | Done. Email attachments are checked before opening, their downloads retry through brief outages, and one whose check didn't finish has "Check again" in the conversation. Connection health checks were reviewed, with no gap that needed code. |
| 10 | Tenant isolation | Done. Every entry point this work added is tested against another company's id. Four static scans over all company, manager and owner functions found one bug: `migration.addFile` could delete or read another company's file by its id. It is fixed and tested, and a new guard fails the build if a public function touches a file by a request id without an intake check. |
| 11 | Customer recovery components | Done inside the batches that needed them: the held-file note with "Try the check again"; the draft compare table; the "session not accepted" screen; the billing "couldn't refresh" note; the Inbox shortcut note; email attachment states with "Check again". Each uses the brand violets, with no large illustrations and no red panels. |
| 12 | Monitoring and incidents | Done for the new states: `client_failures`, `plan_payments` and `file_checks` checks, each with one incident per cause. |
| 13 | Staff › Reliability | Done. It shows scanner status, held and refused files with why, screen failures grouped by where, and the legacy file check. |
| 14 | Failure simulation | Done for outages: the virus scanner, the email service and Google, end to end (`failureSimulation.test.ts`, `managedEmail.test.ts`). Texting and QuickBooks outages were already simulated (`telnyxStress.test.ts`, `quickbooks.test.ts`). No load testing: no deployed backend is available here. |
| 15 | Release gates and verification | This report. The journeys gate was held until the secret exists; section 36 replaced the hold (finding 04). |

## Sections built after the batches (follow-up pull request)

Each is recorded in the tracker under its own heading, with what existed before and what was changed.

| Section | Area | State |
| --- | --- | --- |
| 13, 14, 16 | Transaction states, credit accounting, agent recovery identifiers | Revalidated and mapped onto existing records. No code change was needed. |
| 15, 30 | One execution lifecycle; Staff › Operations › Agent health | Done. Eleven lifecycle states read from both runtimes, why each run ended, a card per agent, and staff Cancel and Resume from checkpoint, each checked on the server and recorded. There is no repeat button. |
| 17 | Loop prevention | Done. The third identical call in a run is refused; two refusals pause it. |
| 18 | AI security | Done. The person who asked is checked again before delayed work and approvals; a stopped chat's proposals are withdrawn. |
| 19, 20 | Integration health; circuit breakers | Done. One set of health words on every integration card. Selestial's own text and email providers pause sends after five "try later" answers and probe. Sends are never switched to another provider. |
| 23 | Administrator protection | Done. A recent sign-in is required before an Owner widens access. |
| 24 | Messaging | Audited against the one sending policy; one test added. |
| 26 | Customer-facing recovery components | Done: one save indicator in four builders, the reconnecting notice, a partial completion card on Home, an integration recovery card, recorded-steps progress, and one in-app notice per problem that changes as it does. |
| 27 | One Reliability & security area | Done in the staff navigation, at the existing addresses. |
| 28 | The platform's condition in figures | Done on Staff › Operations. Each figure is measured, collecting, or "Not measured here" (availability, error-free sessions). None is invented. |
| 29 | Incident phases, reach, reopen count, release | Done. |
| 31 | Security event monitoring | Done: one log, Staff › Security, admins only, 395 days. |
| 32 | Tracking gaps | Done: background tasks that fail repeatedly, render failures in the app, and unhandled browser failures now reach the existing incident path. |
| 33 | Alert settings | Done: a staff admin sets the lowest severity that alerts, who receives them, critical texts and a cooldown. Each change is a security event. |
| 34 | Performance | Partly. Four reads that scanned whole tables now use indexes. Nothing was measured or load tested. |
| 35 | Regression scenarios | Mapped in `docs/reliability/35-regression-map.md`, with gaps. |
| 36 | Release gates (finding 04) | Done: Release readiness reports a missing key as missing configuration, never a pass. The journeys still need the key. |
| 37 | Backup and disaster recovery | Ten runbooks, and a test that every file and command they name exists. Backups themselves are owner checks. |

## Technical verification

### Files

About 135 files changed against `b0ddd26` (`git diff --stat b0ddd26`).

New modules:

- `convex/drafts.ts`, `convex/clientFailures.ts`, `convex/lib/failures.ts`;
- `convex/lib/files/inspect.ts`, `convex/lib/files/read.ts`;
- `convex/lib/billing/paymentState.ts`, `convex/lib/billing/provisional.ts`;
- `src/lib/app/report-failure.ts`, `src/lib/app/local-drafts.ts`, `src/lib/app/retry-policy.ts`;
- `src/lib/auth/recovery.ts`;
- `src/components/app/billing/use-billing-refresh.ts`;
- `src/components/app/file-hold.tsx`, `src/components/app/setup/compare.ts`;
- `src/components/staff/reliability.tsx` and its route.

### Schema

All schema changes are additive:

- **New table `drafts`:** `companyId`, `memberId`, `scope`, `recordKey`, `base`, `patch`, `savedAt`,
  `expiresAt`. It is in the company deletion plan, and is not exported (its reason is recorded).
- **`billingRequests.status`:** adds `processing` and `unconfirmed`; adds `checkedAt?`, `checks?` and the index
  `by_status_updated`.
- **`billingDunning`:** adds `processingSince?`, `processingIntentId?`, `processingCheckedAt?` and
  `processingFailedAt?`.
- **`fileChecks`:** adds `attempts?`.
- **`opsSignals.kind`:** adds `client_failure`; adds `reporter?` and `workspace?` (one-way hashes).
- **`agentThreadMessages`:** adds `clientKey?` and the index `by_member_client`.
- **`emailInbound.attachments[]`:** adds `tries?`.

### Scheduled jobs

New:

- `drafts.purge`, daily;
- `billingWorkspace.reconcilePayments`, every 15 minutes, reads only.

The `client_failures`, `plan_payments` and `file_checks` checks run on the existing operations tick.

### Environment variables

None added. The work uses ones that already exist:

- `FILE_SCAN_URL` and `FILE_SCAN_TOKEN`: optional virus scanner;
- `STRIPE_SECRET_KEY` and the billing webhook secret;
- `RESEND_API_KEY`.

### Tests

Full suite on the final code (`npx vitest run`, on the branch after it took in `main` up to #317):

- **545 test files passed, 2 skipped;**
- **4,768 tests passed, 25 skipped;**
- exit 0, in 245 s.

Before that merge, the branch alone gave 537 files and 4,707 tests passed. The other 61 come from `main`
(#314, #317).

Against the baseline (527 files and 4,641 tests passed, 25 skipped):

- the same 25 tests are skipped;
- none of their files were changed;
- they need live keys or large fixtures (`ai.eval`, `readerEval`, migration dry runs, `financeRemindersScale`
  and similar).

Other checks on the final commit:

- **Type checks:** app and Convex `tsc --noEmit`, both exit 0.
- **Guard:** `convex/guard.test.ts`, including the new rule on files taken by a request id.
- **Lint:** `eslint --max-warnings 50 .` gives 0 errors and 16 warnings, all present before this work.
- **Browser interaction suite:** `tests/interaction/run.mjs`, 47 of 47 passed (run during Batch 08).
- **CI on the PR:**
  - "Lint, types, tests", "Build (deploys nothing) and smoke" and "Interactions in a browser" pass.
  - "Backend journeys" failed on every commit while it was enforced, only because `CLERK_SECRET_KEY` is not
    set. Since `2b50d42` it warns "did not run" and passes, as on main.

### The follow-up pull request

About 126 files changed against the merged `e9e3fa7` (sections 15 to 37).

New modules:

- agents and runs: `convex/agents/runtime/person.ts`, `convex/lib/executionLifecycle.ts`, `convex/agentHealth.ts`;
- sign-in and security: `convex/lib/recentSignIn.ts`, `convex/lib/security/` (`catalog`, `record`, `schema`,
  `staffAudit`), `convex/securityEvents.ts`;
- integrations and sending: `convex/lib/integrationHealth.ts`, `convex/lib/providerBreaker.ts`;
- operations: `convex/reliabilityOverview.ts`, `convex/alertSettings.ts`, `convex/lib/operations/alertSettings.ts`;
- release checks: `scripts/release-readiness.mjs`, `scripts/test-evidence.mjs`;
- screens: `src/components/app/confirm-sign-in.tsx`, `src/lib/app/recent-sign-in.ts`,
  `src/components/app/unhandled-failures.tsx`, `src/components/staff/` (`agent-health`, `alert-settings`,
  `reliability-figures`, `security`) and the `/staff/security` route;
- docs: `docs/operations/10-security-events.md`, `docs/operations/11-disaster-recovery.md`,
  `docs/reliability/35-regression-map.md`.

Schema, all additive:

- **New tables:** `securityEvents` (in the company deletion plan with its details removed; not exported, with
  the reason recorded), `providerBreakers` and `alertSettings` (both Selestial-wide, with no company data).
- **`incidents.kind`:** adds `provider_paused` and `scheduled_function_failing`.
- **`memberNotices`:** `updatedAt?` (section 26: one notice per problem, changed in place).
- **`agentRuns`:** `endReason?`, `resumes?`, `repeats?` and the index `by_created`.
- **`agentRoutines`:** `stoppedWhy?`. **Selestial AI chat runs:** the index `by_started`.
- **`incidents`:** `reopens?` and `release?`. **`staffAlerts`:** the index `by_incident_at`.
- **`messages.holdReason`:** adds `provider_paused`.
- **Indexes for section 34:** `companySetups.by_started`, `hiringOffers.by_envelope`, Quo connections
  `by_status`.

Tests, full suite on the follow-up rebased onto `main` (`npx vitest run`, December 14):

- **576 test files passed, 2 skipped; 4,933 tests passed, 25 skipped;** exit 0, in 328 s;
- the same 25 skipped as the baseline (they need live keys or large fixtures);
- app and Convex `tsc --noEmit` exit 0; `eslint` on every changed file, 0 errors.

The first full run after the rebase had 3 failures, all from section 32. The workspace error screen needed a Convex
client to render, and the unhandled-failure listener read an error's words where the guard didn't expect it. Both
were fixed (tracker, section 32), not skipped.

Scheduled jobs: `securityEvents.purge`, daily. The `scheduled_functions` check runs on the existing operations
tick.

Environment: `SELESTIAL_RELEASE` (optional, Convex) and the repository variable `REQUIRE_BACKEND_JOURNEYS`
(optional, GitHub). Neither is secret.

Rollback: revert the commits. Before the schema goes back:

- empty `securityEvents`, `providerBreakers` and `alertSettings`;
- clear `holdReason` on messages held as `provider_paused`. They stay held and go at their retry time;
- delete incidents of the two new kinds (diagnostics only).

The optional fields and indexes need nothing: the old code ignores them.

### Rollback of the batches (PR #313)

- **Code:** revert the PR's commits. Nothing here deletes data.
- **Schema:** the old validators reject only rows that use the new values. Patch these before reverting:
  - `billingRequests` rows in `processing` or `unconfirmed`: set them to `pending`;
  - `opsSignals` rows of kind `client_failure`: delete them (diagnostics only);
  - `drafts` rows: drop them (the old code doesn't read them).
- **Optional fields:** `attempts`, `tries`, `clientKey`, `reporter`, `workspace` and the processing fields are
  ignored by the old code, and the old validators accept rows without them. A revert of only the code, keeping
  the schema, is also safe.

## Readiness matrix

"Verified here" means automated tests in this repository, with synthetic data. "Not verified" means it needs
the configuration below, or a deployed backend.

| Area | Implemented | Verified here | Not verified |
| --- | --- | --- | --- |
| Payment state and provisional unlock | Yes | Unit and backend tests | A real bank debit's webhooks and timing on Stripe test mode |
| Billing refresh | Yes | Unit tests | Behaviour under real Stripe latency |
| File intake on every read path | Yes | Backend tests, outage simulation | The virus scanner in production (`FILE_SCAN_URL` not confirmed). Older files stay served until the legacy check runs. |
| Email attachments | Yes | Through the receive path with a stubbed email service, including an outage and "Check again" | The real Resend receiving API |
| Drafts and conflicts | Yes | Backend and unit tests | Multi-device use in a browser |
| Chat dedupe | Yes | Backend tests | A real dropped connection |
| Failure reporting and incidents | Yes | Backend and unit tests | Volume in production |
| Sign-in recovery | Yes | Unit tests, browser interaction suite | Real Clerk sessions in CI (needs `CLERK_SECRET_KEY`) |
| Signed-in journeys gate (section 36) | Yes: a run without the key is skipped and reported as missing configuration, never passed | `release-readiness.test.mjs`, `test-evidence.test.mjs`, `journey-evidence.test.mjs` | The journeys themselves: they need the development `CLERK_SECRET_KEY` |
| Tenant isolation | Yes | Isolation tests; static scans of all public functions; guard on file ids | Patterns the scans don't look for. A review by a second person is still worth doing. |
| Staff › Reliability | Yes | Render and access tests | Use by staff on a deployment |
| Agent authorization re-checked before delayed work (18) | Yes | `agents/personAccess.test.ts`; four tests fail on the old code | Real model runs on a deployment |
| Recent sign-in for sensitive Owner changes (23) | Yes | `recentSignIn.test.ts` | The Owner's emailed-code confirmation on a real backend |
| Send checks on every message path (24) | Audited; one test added | `compliance.test.ts` | Real provider delivery |
| One execution lifecycle, Agent health (15, 30) | Yes | `executionLifecycle.test.ts`, `agentHealth.test.ts`, `agent-health.test.tsx` | Use by staff on a deployment |
| Loop prevention (17) | Yes | `agents/runtime.test.ts` | A real model repeating itself |
| Integration health words (19) | Yes | `lib/integrationHealth.test.ts`, `integrations.test.ts` | Real provider states |
| Sending-provider circuit breaker (20) | Yes | `providerBreaker.test.ts` | A real provider outage |
| Customer-facing recovery components (26) | Yes | `recovery-components.test.tsx`, `recovery.test.ts`; in Chromium, `tests/interaction/run.mjs` "recovery: …" (offline and back, the notice's delay, keyboard, phone width) | On real data in a signed-in workspace |
| One Reliability & security area, figures (27, 28) | Yes | `reliabilityOverview.test.ts`, `reliability-figures.test.tsx` | Availability and error-free sessions are not measured; the page says "Not measured here" instead of a number |
| Incident phases, reach, reopen count, release (29) | Yes | `lib/operations/incidents.test.ts`, `operations.test.ts` | The release shows only once `SELESTIAL_RELEASE` is set |
| Security events (31) | Yes | `securityEvents.test.ts`, `security.test.tsx` | Volume in production |
| Failing background tasks, render and unhandled browser failures (32) | Yes | `reliabilityChecks.test.ts`, `unhandled-failures.test.tsx`, `report-failure-connected.test.tsx` | Noise from real browsers and extensions |
| Staff alert settings (33) | Yes | `alertSettings.test.ts`, `alert-settings.test.tsx` | A real staff text: it needs a confirmed phone and texting on a deployment |
| Load and performance (34) | Partly: four unbounded reads use indexes; the four whole-table sweeps page through; Staff › Finance, presenter readiness and search audits are bounded | Backend tests on the changed paths; `boundedSweeps.test.ts` crosses page boundaries | No baseline was measured and nothing was load tested: that needs a deployed backend. About 160 bounded `take(2000+)` reads and a partner's lifetime ledger remain |
| Regression scenarios (35) | Mapped | `docs/reliability/35-regression-map.md` | The gaps listed there, mostly signed-in browser journeys |
| Backup and disaster recovery (37) | Ten runbooks | `scripts/runbooks.test.mjs` | Whether backups are on, how long they're kept, whether they include files; a restore from a production backup |

## Configuration checklist

These are for the owner to do. None was done here, because each touches production settings or credentials.

1. **GitHub Actions secret `CLERK_SECRET_KEY`:** the **development** Clerk instance's `sk_test_…` key, under
   Settings › Secrets and variables › Actions. This session's own Clerk connection is the **production**
   instance, so it must not be used for this, and the journeys were not run here. Preflight refuses a
   production key.
2. **Run the journeys:** re-run CI on `main`. "Backend journeys: configuration" says `ready`, the journeys run,
   and Release readiness shows whether they passed. From then on a journeys failure stops the release.
3. **Enforce the key:** once they have passed on a few commits, add the repository **variable**
   `REQUIRE_BACKEND_JOURNEYS` = `true`. Then a missing or removed key stops the release too.
   - Under **branch protection on `main`**, require "Release readiness", not "Backend journeys": GitHub counts a
     skipped job as passing there (`docs/launch/release-checks.md`).
   - **`RELEASE_GATE_GITHUB_TOKEN`** (Vercel production build) must still read check runs, so the release gate
     sees Release readiness (`scripts/release-gate.mjs`).
4. **Virus scanner:**
   - deploy `scripts/file-scanner` (ClamAV) and set `FILE_SCAN_URL` and `FILE_SCAN_TOKEN` on the production
     Convex deployment;
   - without them, files pass the type check and show as "not scanned", never as safe. Staff › Reliability
     shows which mode is on.
5. **Legacy file check:** after deploying, an admin presses "Check older files" on Staff › Reliability
   (`fileChecks.startLegacyCheck`). It type-checks files stored before intake existed and holds only a mismatch.
6. **Stripe billing webhook:** confirm the platform billing endpoint subscribes to `invoice.payment_failed`,
   `invoice.paid`, `invoice.voided`, `invoice.marked_uncollectible` and `invoice.payment_action_required`
   (`DUNNING_EVENTS`). A processing payment is also read from Stripe by `reconcilePayments`, so a missed event
   is caught within hours.
7. **`SELESTIAL_RELEASE`** on the production Convex deployment: the commit or version being deployed, set by
   the deploy. Incidents record it when they open or reopen, and Staff › Operations shows it under deployment.
   Without it both say "Not set". It is optional and holds nothing secret.
8. **Backups** (`docs/operations/11-disaster-recovery.md` › 1): in the Convex dashboard, confirm scheduled
   backups are on for the production deployment, how long they are kept, and that "Include file storage" is
   ticked. Then rehearse a restore into a **new** deployment, never production.
9. **Staff alert settings:** a staff admin opens Staff › Operations and checks who receives alerts. Until then
   the defaults apply: high and critical incidents, every active admin and support member, critical texts on,
   60-minute cooldown. A text needs the recipient's phone confirmed.
10. **Generated API types:** on a non-production deployment, confirm `npx convex dev` regenerates
   `convex/_generated/api.d.ts` with no difference. It was edited by hand here, because no deployment was available
   for codegen. (PR #313 and #325 are merged; the journeys still need item 1.)

## Not done

- **The signed-in journeys have never run in CI.** They need the development `CLERK_SECRET_KEY` (checklist 1–3).
  Until then Release readiness reports them as missing configuration.
- **Load testing and performance baselines.** Nothing was measured: that needs a deployed backend. The whole-table
  sweeps now page through, and the reads that grew without limit are bounded (tracker, Section 34). About 160 reads
  that take 2,000 rows or more, and a partner's lifetime ledger, remain.
- **Availability and error-free sessions are not measured.** Staff › Operations says "Not measured here" for
  both. Availability belongs to the uptime workflow and the deployment's own self-check; sessions are not
  tracked anywhere.
- **The gaps in the regression map** (`docs/reliability/35-regression-map.md`): signed-in browser journeys (the
  Clerk key), the workspace's "preparing" state and company switching in a browser, a refused plan change at Autumn,
  and a session that expires mid-edit as one scenario.
- **Owner checks:** backups, a restore rehearsal from a production backup, the virus scanner, the Stripe
  webhook events (checklist).
- A line-by-line manual review of all ~1,000 public functions. Batch 10 used static scans and a guard instead.
- Twenty-one `catch` blocks left as they were, each with a reason (`docs/reliability/04-errors.md`).
- Three slow tests had their time limits raised to 20 seconds rather than made faster (one each in
  `setupProgress.test.ts`, `retentionAgent.test.ts` and `quo.test.ts`). Each timed out at Vitest's five-second
  default in a full run on this machine. The `quo` test took 4.4 to 4.6 seconds alone, before and after the
  section 34 change.
