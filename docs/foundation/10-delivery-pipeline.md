# Delivery pipeline: from merge to live

How a change gets from a pull request to production, how long each stage takes, and which settings an owner
controls. The safety rules (the release gate, the backend-before-site order, rollback) are in
`docs/launch/release-checks.md` and `docs/foundation/06-deployments.md`; this page is about speed, and about
what was changed for speed without weakening any of them (December 14, 2026).

## The pipeline

```
merge to main ──┬── GitHub Actions: CI (.github/workflows/ci.yml), every job in parallel
                │     Change scope · Lint · Type-check the app · Type-check the Convex backend ·
                │     Tests (1/8)…(8/8) → Every test file ran · Build (deploys nothing) and smoke ·
                │     Interactions in a browser · Backend journeys (once their key exists)
                │     └─► Release readiness  (the one aggregate check)
                │
                └── Vercel production build (scripts/build.mjs)
                      Ignored Build Step (scripts/vercel-ignore-build.mjs): docs only? → no build at all
                      npx convex deploy --cmd "node scripts/next-build.mjs"
                        ├─ next build (no type check: CI proves it)      ┐ at the same time
                        └─ release gate: waits for Release readiness     ┘ (scripts/release-gate.mjs)
                      both succeeded → Convex pushes functions and schema (no type check: CI proves it)
                      → Vercel publishes the site
```

Nothing is pushed to the live backend and nothing is published until the release gate has seen
**Release readiness** succeed on the exact commit being built. The site compiles while CI runs, so when CI
passes only the backend push and Vercel's publishing remain.

## What was measured before the change (December 14, 2026)

From GitHub's API (26 successful CI runs on `main`) and Vercel's build logs (the last 10 production deployments).

| Stage | Median | P90 | Notes |
|---|---|---|---|
| CI, whole run | 12m 46s | 16m 47s | One job did lint, both type checks and all tests in sequence. |
| · Lint, types, tests job | 12m 27s | 16m 28s | `npm ci` 47s, lint 95s, app type check 236s, Convex type check 84s, tests 289s |
| · Build and smoke job | 6m 13s | 7m 19s | of which `next build` 314s, mostly its type check |
| · Interactions job | 2m 18s | | |
| Vercel queue before the production build started | 0s to 6m 30s | | Builds run one at a time; previews (about 6m 40s each) queue ahead of production. |
| Vercel production build | 11m to 20m | | Release gate waited 11 to 15 minutes, then the site build (type check 5m 18s), then the Convex push (2m 11s, type check about 1m 55s). |
| **Merge to live** | **21m 05s** | **27m 06s** | 9 deployments: 17m 14s to 27m 06s. A docs-only commit took 17 minutes. |

Causes, in order of size:

1. **Serial CI.** One job ran lint, two type checks and the whole test suite one after another.
2. **Serial release.** The production build waited for CI before it started compiling, then type-checked the
   site and the backend again (7 minutes of work CI had just done on the same commit).
3. **Shared build slot.** Previews and production share one build at a time, and the waiting gate held it.
4. **No change scoping.** A docs-only commit ran everything and rebuilt production.

## What changed

| Change | Where | Effect |
|---|---|---|
| CI split into parallel jobs; tests in 8 shards balanced by measured time | `.github/workflows/ci.yml`, `scripts/test-shards.mjs`, `vitest.config.ts` | The run takes as long as its slowest job instead of the sum. Times recorded again on December 30, 2026 for all 1,023 test files: about 262s of test time each. |
| One aggregate check, **Release readiness** | `ci.yml` job `readiness`, `scripts/release-readiness.mjs` | Fails on any failed, cancelled, skipped or unreported job, or a check that skipped itself without a planned reason, as well as on the journeys rules it already had. The gate needs only this one name. "Every test file ran" checks all eight shards' reports together. |
| Pull requests skip what a change cannot affect | `scripts/change-scope.mjs`, `.github/actions/scope` | Docs only: every check skipped. Site only: the backend's type check skipped. Backend journeys follow their own configuration job, not the scope. Anything else, and anything unrecognised: everything runs. `main` always runs everything. |
| Production builds skip documentation-only changes | `vercel.json` `ignoreCommand`, `scripts/vercel-ignore-build.mjs` | Compared with the last successful production deployment, not the previous commit. Any doubt builds. |
| Both type checks use TypeScript 7, the native compiler | `ci.yml`, `tools/typescript` | The app took 476 to 645s and was what every release waited for; it takes about 80s. The backend took 216s; it takes about 45s. No saved state is needed. Pinned with its own lockfile, apart from the site's dependencies: Next.js, ESLint, Convex and a build under `RELEASE_GATE_BYPASS` keep TypeScript 5. Checked on December 30, 2026: no errors on `main` with either, and it reported the two errors TypeScript 5 had found on a pull request and seven planted ones. |
| Site build and release gate run at the same time | `scripts/next-build.mjs` | A failed gate stops the build at once. |
| Production skips the type checks CI proved on the same commit | `scripts/build-plan.mjs`, `next.config.ts`, `scripts/build.mjs` | Only when the gate requires the aggregate (which includes both type checks), never under `RELEASE_GATE_BYPASS`. Previews skip the site type check (CI checks every pull request); `SELESTIAL_PREVIEW_TYPECHECK=on` turns it back on. |
| Release gate: 5-second polling with a token, conditional requests, rate limits, outages, missing checks, superseded commits | `scripts/release-gate.mjs` | See `docs/launch/release-checks.md`. |
| Caches | `.github/actions/setup`, `ci.yml` | See below. |
| Timing summaries | `scripts/pipeline-report.mjs`, the CI job **Pipeline timing**, `.github/workflows/deploy-report.yml` | In each run's summary. No outside service. |

### Caches, and what may never be in one

| Cache | Key | Restored from an older commit? |
|---|---|---|
| `node_modules` (`.github/actions/setup`) | OS, CPU, exact Node version, hash of `package.json` and `package-lock.json` | Never: exact key only. A changed lockfile or Node version installs fresh. |
| Next.js compiler cache (`.next/cache`, CI build job only) | OS, lockfile, `next.config.ts`, `tsconfig.json`, commit | Yes, the newest from `main`. Keyed by content inside, as on Vercel. |
| Playwright's browser download | OS, CPU, lockfile | Exact key only. |

CI holds no provider secret, no customer data and no production credential, so none can be cached: caches
are only saved by jobs that run with no keys, and the build job refuses to run if it sees a deploy key. The
compiler cache only saves from `main`, so a pull request cannot seed what `main` restores. ESLint
and Vitest caches were not added: lint is not on the critical path, and ESLint's cache does not track the
type information its rules read; the shard balancing replaces Vitest's run-order cache.

## What the change should take now

**Verified** (measured on December 14, 2026, on a 4-core machine like Vercel's standard build machine):

- `next build` without its type check: 33s from an empty cache, 6s with a warm cache (was 5m 18s of type
  check on Vercel plus the compile).
- Convex type check: 110s cold, 4s with its saved state; the Convex push without it skips about 1m 55s.
- App type check with saved state: 8s when nothing changed; a change to a widely imported file still re-checks
  most of the app (331s locally).
- One balanced test shard: 73s locally (the whole suite: 295s).
- The release gate notices a passed check within one 5-second poll (tests with a simulated GitHub).
- First real CI run on GitHub (pull request #328, every check run, every cache cold): 5m 37s from start to
  finish, against a 12m 46s median before. The app type check (5m 16s) set the critical path; the four test
  shards took 1m 59s to 2m 36s.

**Projected** (to be confirmed by the timing summaries after merge; do not treat as guarantees):

| Kind of change | Before | Expected now | Critical path |
|---|---|---|---|
| Routine production deploy | 21 min (P90 27) | about 5 to 6 min (P90 about 7 to 8) | CI's app type check (4 to 5 min cold, less with saved state), then the aggregate (about 15s), gate detection (≤5s), Convex push (about 15s), publishing (about 20 to 30s) |
| Frontend-only production deploy | about 21 min | about 3 to 6 min | Same; nearer 3 to 4 when the app type check's saved state covers most files |
| Docs-only commit on `main` | about 17 min, full rebuild | No production build (Vercel shows it as skipped); CI still runs on `main` | — |
| Preview | about 6m 40s of build | about 1 to 2 min of build, plus the Convex preview deploy when Preview holds a preview key | Clone, install from cache, `npx convex deploy` to that branch's preview backend, `next build` without type check, publish |

What still sets the floor: the app's type check (TypeScript 5.9 takes about 4 minutes on these machines), and
Vercel's single build slot when previews are queued.

## Settings an owner controls

**Vercel › selestial-ai › Settings**

- **Build and Deployment › On-Demand Concurrent Builds**: turn on (or at least prioritise production builds).
  Previews were measured holding production for up to 6m 30s. Costs build minutes; the release gate makes
  concurrent production builds safe (an older commit never replaces a newer release).
- **Git › Ignored Build Step**: leave on "Automatic" or empty. `vercel.json`'s `ignoreCommand` now decides;
  a dashboard command would override it.
- **Environment Variables (Production)**: `RELEASE_GATE_GITHUB_TOKEN` gives 5-second polling. Without it the gate asks
  once a minute after a quiet start and uses at most 15 of GitHub's 60 anonymous requests an hour, so about four releases an hour fit. Fine-grained token, this repository only,
  read-only **Checks**, **Contents** and **Metadata**. The build log's first gate line says whether it is
  there (`Release gate: waiting for … checking every 5s`, or "no RELEASE_GATE_GITHUB_TOKEN").
  A personal token shares its owner's 5,000 requests an hour with everything else signed in as them. When they are used up the
  gate asks without the token, once a minute, until they are back (on 31 Dec 2026 it stopped 6a5b155 instead).
- Optional: `SELESTIAL_PREVIEW_TYPECHECK=on` (Preview) to type-check previews too; `SELESTIAL_FORCE_BUILD=1` to
  build a commit the Ignored Build Step would skip.

**GitHub › Settings**

- Branch protection or a ruleset on `main`: require **Pull request readiness**, the aggregate's name on pull
  requests (on `main` and manual runs it is **Release readiness**). A run that skipped checks can never stand in
  for the full run production requires.
- If Vercel's Production environment sets `RELEASE_GATE_CHECKS` to the old check names, remove it: the old names
  no longer exist, and the gate would stop every build as missing (it could not be read from here).
- Actions caches are limited to 10 GB per repository; the Next.js cache is about 300 MB per save and only saves
  from `main`. Older entries are evicted automatically.

## Keeping it fast

- Test timings drift as tests change. Each CI run uploads `test-timings-N` artifacts; to rebalance, download
  them and run `node scripts/test-shards.mjs record test-timings-*.json`, then commit
  `tests/shard-timings.json`. A stale file still runs every test, just with less even shards.
- A file that code reads from `docs/` must be listed in `DOCS_READ_BY_CODE` in `scripts/change-scope.mjs`
  (`scripts/change-scope.test.mjs` fails until it is), or a change to it could skip the test that reads it.
- The next big step is the TypeScript 7 compiler (about 5 times faster here: 67s against 347s for the app), which
  needs its new errors in test files fixed first. Not part of this change.
