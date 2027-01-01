/**
 * The release gate. Vercel starts the production build the moment a commit lands on `main`, and that build
 * pushes the live Convex backend (scripts/build.mjs). Nothing used to wait for CI: on December 6, 2026 commit
 * c169ed1 went to production while its CI run was cancelled, and 03fb6f9's production build started one
 * second before its CI run did. Branch protection is not enough on its own either: it only covers merges
 * through a pull request, and it is off.
 *
 * So the production build asks GitHub for this exact commit's required check runs and goes on only when every
 * one has passed. A failed, cancelled, timed-out or skipped required check stops the build: nothing is
 * pushed and the previous site and backend stay live. If GitHub cannot be reached, or the checks do not
 * finish in time, the build stops too (fail closed).
 *
 * Since December 14, 2026 the site is compiled WHILE the gate waits (scripts/next-build.mjs); only the backend
 * push and Vercel's publishing wait for it. The gate also:
 *  - stops at once when any check the release depends on fails, without waiting for the rest;
 *  - tells a check that has not started yet from one that will never come (its CI run finished without it);
 *  - tells "GitHub could not be read" from "still running", and an invalid token from a rate limit;
 *  - polls every 5 seconds with a token. Without one it asks sparingly (ANONYMOUS below): GitHub allows 60 requests an
 *    hour, one release used 23 to 34 of them, and a second release within the hour could be stopped for it (9ca0196,
 *    29 Dec 2026), so releases were held an hour apart. It now uses at most 15, which leaves room for four an hour;
 *  - slows down to stay inside GitHub's rate limit, and waits for the limit's reset instead of failing on it;
 *  - asks without the token when the token's allowance is spent. A personal token shares its owner's 5,000 requests an hour
 *    with everything else signed in as them; on 31 Dec 2026 other work had used them all, and 6a5b155 was stopped although
 *    nothing was wrong with it. The checks are public, so the answer is the same and every check still has to pass;
 *  - lets a build whose own checks passed release even when main has moved on, unless something newer is live, or has
 *    passed and is about to be. It used to stop as soon as anything newer was merged: on 28 Dec 2026, with a merge
 *    every few minutes, every release was dropped for the next one and nothing went live for over an hour. An older build
 *    still never replaces a newer release, a "Redeploy" of an old commit still cannot push old backend code, and when
 *    GitHub cannot say what is live the older build stops;
 *  - reports how long it waited and how many requests it made.
 *
 * Settings (Vercel › selestial-ai › Settings › Environment Variables, Production):
 *   RELEASE_GATE_GITHUB_TOKEN    recommended: a read-only token (fine-grained, this repository, "Checks: read",
 *                                "Contents: read"). Without it GitHub allows 60 requests an hour per address,
 *                                shared with every other build on the same Vercel machine.
 *   RELEASE_GATE_CHECKS          optional: the required check names, comma-separated. Default below.
 *   RELEASE_GATE_TIMEOUT_MINUTES optional: how long to wait for checks to finish. Default 30, at most 40.
 *   RELEASE_GATE_BYPASS          emergency only: the full SHA of the one commit allowed through without
 *                                checks. It names a commit, so a forgotten setting lets nothing else through.
 *                                Remove it after use; the build log records the bypass. Never a speed-up.
 *   RELEASE_GATE_ALLOW_SUPERSEDED optional: the full SHA of one older commit that may be released although its
 *                                branch has moved on (a deliberate re-release). Checks still apply.
 *
 * See docs/launch/release-checks.md and docs/foundation/10-delivery-pipeline.md.
 */

/**
 * The one check CI reports for the whole release (.github/workflows/ci.yml, job `readiness`;
 * scripts/release-readiness.mjs): every job passed and ran its checks, backend journeys passed if they ran (and,
 * once REQUIRE_BACKEND_JOURNEYS is "true", ran at all). Only a full run (push or manual) carries this name.
 */
export const AGGREGATE_CHECK = "Release readiness";

/** The test suite runs in this many shards (.github/workflows/ci.yml, `tests` matrix). */
export const TEST_SHARDS = 8;

/** The browser journeys and how many shards each suite runs in (.github/workflows/ci.yml, `browser-journeys` matrix). */
export const BROWSER_SHARDS = { owner: 4, booking: 2 };

/**
 * The CI jobs the aggregate check depends on, by their check names. Any of them failing stops the gate at once,
 * before the aggregate has even reported. Kept equal to ci.yml's jobs by scripts/release-gate.test.mjs.
 */
export const CI_REQUIRED_JOBS = [
  "Change scope",
  "Lint",
  "Type-check the app",
  "Type-check the Convex backend",
  ...Array.from({ length: TEST_SHARDS }, (_, i) => `Tests (${i + 1}/${TEST_SHARDS})`),
  "Every test file ran",
  "Build (deploys nothing) and smoke",
  "Interactions in a browser",
  ...Object.entries(BROWSER_SHARDS).flatMap(([suite, count]) => Array.from({ length: count }, (_, i) => `Browser journeys (${suite}, ${i + 1}/${count})`)),
  "Backend journeys: configuration",
  // Skipped (no key) is not a failure here; the aggregate decides whether that is allowed.
  "Backend journeys (real sign-in, throwaway backend)",
  "A new owner's first day (real app, sign-up and backend)",
];

export const DEFAULT_REQUIRED_CHECKS = [AGGREGATE_CHECK];

/** Which checks prove that a commit's types were checked, so the production build need not check them again. */
const COVERAGE = {
  typecheck_app: ["Type-check the app"],
  typecheck_convex: ["Type-check the Convex backend"],
};

/**
 * Whether passing `required` proves `job` ran and passed on the exact commit. The aggregate check proves every
 * job on `main` (CI never scopes a push to main; ci.yml's `readiness` job, tested in release-gate.test.mjs).
 */
export function covers(required, job) {
  return required.includes(AGGREGATE_CHECK) || required.some((name) => (COVERAGE[job] ?? []).includes(name));
}

/**
 * How the gate waits without a token. CI on `main` takes about twelve minutes, so asking every few seconds from the start
 * only spends the hour's requests. A failure is still seen within `earlyMs`, and a pass within a minute. How often it
 * asks changes nothing about what has to pass.
 */
export const ANONYMOUS = { intervalMs: 60_000, quietMs: 8 * 60_000, earlyMs: 4 * 60_000, suitesEveryMs: 5 * 60_000, supersededEveryMs: 10 * 60_000 };

/** With this few requests left, or a wait longer than this for more, the token rests until its reset and the gate asks without it. */
const TOKEN_REST = { remaining: 10, waitMs: 60_000 };

const FAILED = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"]);

/**
 * What the gate makes of a commit's check runs. Pure, so it is tested without GitHub
 * (scripts/release-gate.test.mjs).
 *
 * A check can run more than once on a commit (a re-run): the newest attempt decides. A required check that
 * has not appeared yet is waited for. Only "success" passes; "neutral" and "skipped" do not, because a
 * required check that did not run has proved nothing. A check in `failFast` that failed stops everything at
 * once (a skipped one does not: CI skips work a change cannot affect, and the aggregate decides that).
 */
export function decide(checkRuns, required = DEFAULT_REQUIRED_CHECKS, failFast = CI_REQUIRED_JOBS) {
  const newest = new Map();
  const at = (row) => Date.parse(row.started_at ?? row.created_at ?? 0) || 0;
  for (const run of checkRuns ?? []) {
    if (!required.includes(run.name) && !failFast.includes(run.name)) continue;
    const seen = newest.get(run.name);
    if (!seen || at(run) > at(seen) || (at(run) === at(seen) && Number(run.id) > Number(seen.id))) newest.set(run.name, run);
  }
  const failed = [];
  const waiting = [];
  const notStarted = [];
  for (const name of required) {
    const run = newest.get(name);
    if (!run) {
      waiting.push(`${name} (not started)`);
      notStarted.push(name);
    } else if (run.status !== "completed") waiting.push(`${name} (${run.status})`);
    else if (run.conclusion !== "success") failed.push(`${name} (${run.conclusion})`);
  }
  for (const name of failFast) {
    if (required.includes(name)) continue;
    const run = newest.get(name);
    if (run?.status === "completed" && FAILED.has(run.conclusion)) failed.push(`${name} (${run.conclusion})`);
  }
  if (failed.length) return { verdict: "fail", failed, waiting, notStarted };
  if (waiting.length) return { verdict: "wait", failed, waiting, notStarted };
  return { verdict: "pass", failed, waiting, notStarted };
}

/**
 * Required checks that will never come: GitHub Actions has finished every run for the commit and they are not
 * among its checks (a workflow edited so the job no longer exists, or a run that failed to start). Pure.
 */
export function missingChecks(checkSuites, notStarted, { elapsedMs = 0, startGraceMs = 10 * 60_000, branch } = {}) {
  if (!notStarted.length) return null;
  // Only runs for the branch being built count: a pull request's finished run on the same commit (a fast-forward
  // merge) never carries the release check, and must not make the main run's check look missing before it starts.
  const actions = (checkSuites ?? []).filter((suite) => (suite.app?.slug ?? "github-actions") === "github-actions" && (!branch || !suite.head_branch || suite.head_branch === branch));
  if (!actions.length) {
    return elapsedMs >= startGraceMs ? `GitHub Actions has not started any run for this commit after ${Math.round(elapsedMs / 60_000)} minutes, so ${notStarted.join("; ")} cannot come` : null;
  }
  if (actions.every((suite) => suite.status === "completed")) return `CI finished without reporting ${notStarted.join("; ")}`;
  return null;
}

/** Reads the settings the gate runs with. Returns why it cannot run instead of guessing. */
export function gateSettings(env = process.env) {
  const sha = env.VERCEL_GIT_COMMIT_SHA?.trim();
  const owner = env.VERCEL_GIT_REPO_OWNER?.trim();
  const repo = env.VERCEL_GIT_REPO_SLUG?.trim();
  const required = (env.RELEASE_GATE_CHECKS ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const minutes = Number(env.RELEASE_GATE_TIMEOUT_MINUTES ?? 30);
  if (!sha || !/^[0-9a-f]{40}$/i.test(sha)) return { error: "The build does not say which commit it is (VERCEL_GIT_COMMIT_SHA)." };
  if (!owner || !repo) return { error: "The build does not say which repository it is (VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG)." };
  const token = env.RELEASE_GATE_GITHUB_TOKEN?.trim() || undefined;
  return {
    sha: sha.toLowerCase(),
    owner,
    repo,
    branch: env.VERCEL_GIT_COMMIT_REF?.trim() || undefined,
    required: required.length ? required : DEFAULT_REQUIRED_CHECKS,
    timeoutMs: (Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 40) : 30) * 60_000,
    token,
    intervalMs: token ? 5_000 : ANONYMOUS.intervalMs,
    bypass: env.RELEASE_GATE_BYPASS?.trim().toLowerCase() || undefined,
    previousSha: /^[0-9a-f]{40}$/i.test(env.VERCEL_GIT_PREVIOUS_SHA?.trim() ?? "") ? env.VERCEL_GIT_PREVIOUS_SHA.trim().toLowerCase() : undefined,
    allowSuperseded: env.RELEASE_GATE_ALLOW_SUPERSEDED?.trim().toLowerCase() || undefined,
  };
}

/** An answer from GitHub that is not the data: what kind, so the gate can react to each one differently. */
export class GitHubError extends Error {
  constructor(kind, message, { retryAtMs } = {}) {
    super(message);
    this.kind = kind; // "auth" | "forbidden" | "rate" | "unavailable" | "not_found"
    this.retryAtMs = retryAtMs;
  }
}

/**
 * A small GitHub reader: conditional requests (an unchanged answer costs no rate limit with a token), the
 * rate-limit headers remembered, and every failure classified. While the token's allowance is spent it asks without the
 * token (`state.anonymous`), and goes back to it after the reset. Exported for tests.
 */
export function githubReader({ owner, repo, token }, { fetchImpl = fetch, now = Date.now } = {}) {
  const etags = new Map();
  const state = { requests: 0, remaining: undefined, resetAtMs: undefined, anonymous: !token };
  let tokenBackAtMs = 0;
  const switchTo = (anonymous) => {
    Object.assign(state, { anonymous, remaining: undefined, resetAtMs: undefined });
    etags.clear();
  };
  const base = `https://api.github.com/repos/${owner}/${repo}`;
  async function get(path, { accept = "application/vnd.github+json", text = false } = {}) {
    if (token && state.anonymous && now() >= tokenBackAtMs) switchTo(false);
    const signed = !state.anonymous;
    const url = `${base}${path}`;
    const cached = etags.get(url);
    const headers = { accept, "x-github-api-version": "2022-11-28", "user-agent": "selestial-release-gate", ...(signed ? { authorization: `Bearer ${token}` } : {}), ...(cached ? { "if-none-match": cached.etag } : {}) };
    state.requests += 1;
    let response;
    try {
      response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      throw new GitHubError("unavailable", `GitHub could not be reached (${error?.name === "TimeoutError" ? "timed out" : error instanceof Error ? error.message : String(error)})`);
    }
    const header = (name) => response.headers?.get?.(name) ?? null;
    const remaining = Number(header("x-ratelimit-remaining"));
    const reset = Number(header("x-ratelimit-reset"));
    if (Number.isFinite(remaining) && header("x-ratelimit-remaining") !== null) state.remaining = remaining;
    if (Number.isFinite(reset) && reset > 0) state.resetAtMs = reset * 1000;
    const rest = (untilMs) => {
      tokenBackAtMs = untilMs;
      switchTo(true);
    };
    const nearlySpent = signed && state.remaining <= TOKEN_REST.remaining && state.resetAtMs - now() > TOKEN_REST.waitMs ? state.resetAtMs : undefined;
    if (response.status === 304 && cached) {
      if (nearlySpent) rest(nearlySpent);
      return cached.body;
    }
    if (response.ok) {
      const body = text ? (await response.text()).trim() : await response.json();
      const etag = header("etag");
      if (etag) etags.set(url, { etag, body });
      if (nearlySpent) rest(nearlySpent);
      return body;
    }
    const retryAfter = Number(header("retry-after"));
    if (response.status === 429 || (response.status === 403 && (state.remaining === 0 || Number.isFinite(retryAfter) && header("retry-after") !== null))) {
      const retryAtMs = Number.isFinite(retryAfter) && header("retry-after") !== null ? now() + retryAfter * 1000 : state.resetAtMs ?? now() + 60_000;
      if (signed && retryAtMs - now() > TOKEN_REST.waitMs) {
        rest(retryAtMs);
        return get(path, { accept, text });
      }
      // Whichever allowance comes back first is the one to wait for.
      const backAtMs = token && !signed ? Math.min(retryAtMs, tokenBackAtMs) : retryAtMs;
      throw new GitHubError("rate", `GitHub's rate limit is spent${!token ? " (anonymous: set RELEASE_GATE_GITHUB_TOKEN)" : signed ? "" : ", with the token and without it"}; it resets at ${new Date(backAtMs).toISOString()}`, { retryAtMs: backAtMs });
    }
    if (response.status === 401) throw new GitHubError("auth", "GitHub refused RELEASE_GATE_GITHUB_TOKEN (401): it is invalid, expired or revoked. Replace it in Vercel's Production settings");
    if (response.status === 403 && signed) throw new GitHubError("forbidden", `GitHub answered 403 for ${path}: RELEASE_GATE_GITHUB_TOKEN lacks access to this repository (it needs Checks: read and Contents: read)`);
    if (response.status === 404 || response.status === 422) throw new GitHubError("not_found", `GitHub answered ${response.status} for ${path}`);
    throw new GitHubError("unavailable", `GitHub answered ${response.status}`);
  }
  return { get, state };
}

async function checkRuns(reader, sha) {
  const runs = [];
  for (let page = 1; page <= 5; page += 1) {
    const body = await reader.get(`/commits/${sha}/check-runs?per_page=100&page=${page}`);
    runs.push(...(body.check_runs ?? []));
    if ((body.check_runs ?? []).length < 100) break;
  }
  return runs;
}

/**
 * Whether `sha` is still what its branch points at. Answers { current: true } or { current: false, why }, or
 * { unknown: reason } when GitHub could not say (the gate then goes on: the checks themselves are what protect).
 */
export async function supersession(reader, sha, branch) {
  try {
    const head = String(await reader.get(`/commits/${encodeURIComponent(branch)}`, { accept: "application/vnd.github.sha", text: true })).toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(head)) return { unknown: "the branch head could not be read" };
    if (head === sha) return { current: true, head };
    const compare = await reader.get(`/compare/${sha}...${head}`);
    if (compare.status === "identical") return { current: true, head };
    // The branch head is an ancestor of this commit: this build is the newer one, and GitHub's answer has not caught
    // up yet (it lags a few seconds after a push; on 15 Dec 2026 that stopped 38701e9, main's newest commit).
    if (compare.status === "behind") return { current: true, head, lagging: true };
    if (compare.status === "ahead") return { current: false, head, ahead: true, newer: newerMerges(compare, head), why: `${branch} has moved on to ${head.slice(0, 7)} (${compare.ahead_by ?? "some"} newer commit(s)); that newer commit's build releases this change` };
    return { current: false, head, why: `${sha.slice(0, 7)} is no longer on ${branch} (now ${head.slice(0, 7)}, ${compare.status})` };
  } catch (error) {
    return { unknown: error instanceof Error ? error.message : String(error) };
  }
}

/** The branch's own commits after this one, newest first: its head, and the merges on the way to it. */
function newerMerges(compare, head) {
  const merges = (compare.commits ?? []).filter((commit) => (commit.parents ?? []).length > 1).map((commit) => commit.sha).reverse();
  return [...new Set([head, ...merges])];
}

/** The environment Vercel reports this project's production releases under, on GitHub. */
export const PRODUCTION_ENVIRONMENT = "Production – selestial-ai";
/** How many newer merges are asked about, newest first. Beyond them the older build stops, as it always did. */
const NEWER_LIMIT = 12;

/**
 * Whether an older commit whose checks passed may still be released: null when it may, or why not. It may when
 *  1. it is still on the branch (only then does `moved.ahead` hold),
 *  2. it is newer than what is live: Vercel says which release was live when this build started
 *     (VERCEL_GIT_PREVIOUS_SHA), and GitHub's deployments say whether another one has gone live since, and
 *  3. no newer merge has passed its checks: one that has is about to be released, and it contains this commit.
 * Anything GitHub can't answer stops the older build, as before.
 */
export async function overtaken(reader, settings, moved, { startedAt = 0 } = {}) {
  const { sha } = settings;
  if (!moved.ahead) return moved.why;
  try {
    const releases = await reader.get(`/deployments?environment=${encodeURIComponent(PRODUCTION_ENVIRONMENT)}&per_page=30`);
    let live;
    for (const release of releases) {
      // Vercel reports a release when its build ends, so one from before this build started is what Vercel already named.
      if (settings.previousSha && Date.parse(release.created_at) < startedAt) break;
      const statuses = await reader.get(`/deployments/${release.id}/statuses?per_page=10`);
      if (statuses.some((status) => status.state === "success")) {
        live = String(release.sha).toLowerCase();
        break;
      }
    }
    live ??= settings.previousSha;
    if (!live) return `${moved.why}, and nothing says which release is live`;
    const since = await reader.get(`/compare/${live}...${sha}`);
    if (since.status !== "ahead") return `${live.slice(0, 7)} is live, and it is not older than this commit`;
    if (moved.newer.length > NEWER_LIMIT) return moved.why;
    for (const newer of moved.newer) {
      if (decide(await checkRuns(reader, newer), settings.required).verdict === "pass") return `${newer.slice(0, 7)} is newer and has passed its checks too; its build releases this change`;
    }
    return null;
  } catch (error) {
    return `${moved.why}, and GitHub could not say what is live (${error instanceof Error ? error.message : String(error)})`;
  }
}

/**
 * Waits for the commit's required checks. Resolves { ok: true, … } to go on, { ok: false, reason, outcome, … }
 * to stop. Every result carries waitedMs, polls and requests. `sleep` and `now` are injectable for tests.
 */
export async function waitForChecks(
  settings,
  { fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, log = console.log, intervalMs, supersededEveryMs, startGraceMs = 10 * 60_000 } = {},
) {
  const started = now();
  let polls = 0;
  const reader = settings.error ? null : githubReader(settings, { fetchImpl, now });
  const done = (result) => ({ ...result, waitedMs: now() - started, polls, requests: reader?.state.requests ?? 0 });
  if (settings.error) return done({ ok: false, outcome: "settings", reason: settings.error });
  if (settings.bypass) {
    if (settings.bypass === settings.sha) {
      log(`RELEASE GATE BYPASSED for ${settings.sha} by RELEASE_GATE_BYPASS. Remove the setting after this release and record why in docs/operations/00-decisions.md.`);
      return done({ ok: true, outcome: "bypassed", bypassed: true });
    }
    log(`RELEASE_GATE_BYPASS names ${settings.bypass.slice(0, 7)}, not this commit (${settings.sha.slice(0, 7)}); it is ignored.`);
  }
  const short = settings.sha.slice(0, 7);
  const base = intervalMs ?? settings.intervalMs ?? 20_000;
  let toldAnonymous = false;
  const deadline = started + settings.timeoutMs;
  const watchSupersession = Boolean(settings.branch) && settings.allowSuperseded !== settings.sha;
  if (settings.branch && settings.allowSuperseded === settings.sha) log(`Release gate: RELEASE_GATE_ALLOW_SUPERSEDED names ${short}; it may be released even if ${settings.branch} has moved on.`);
  let lastSupersessionAt = -Infinity;
  let lastSuitesAt = -Infinity;
  let last = "";
  let errorStreak = 0;
  const superseded = async (passed) => {
    lastSupersessionAt = now();
    const answer = await supersession(reader, settings.sha, settings.branch);
    if (answer.unknown) log(`Release gate: could not tell whether ${short} is still the head of ${settings.branch} (${answer.unknown}); going on.`);
    if (answer.current !== false) return null;
    // While it waits, a newer merge is no reason to stop: only leaving the branch is. The rest is asked once, at the end.
    if (!passed) return answer.ahead ? null : answer;
    const why = await overtaken(reader, settings, answer, { startedAt: started });
    if (!why) log(`Release gate: ${answer.why.split(";")[0]}, but nothing newer is live or ready, so ${short} is released now.`);
    return why ? { why } : null;
  };
  log(`Release gate: waiting for ${settings.required.join("; ")} on ${short}${settings.token ? "" : " (no RELEASE_GATE_GITHUB_TOKEN: anonymous, 60 requests an hour)"}; checking every ${Math.round(base / 1000)}s${settings.token ? "" : `, and less often for the first ${ANONYMOUS.quietMs / 60_000} minutes`}.`);
  for (;;) {
    polls += 1;
    let line;
    let pause = base;
    let waitingForReset = false;
    /** Asking without the token: there is none, or its allowance is spent. Then the gate asks sparingly. */
    const sparing = () => reader.state.anonymous;
    try {
      const result = decide(await checkRuns(reader, settings.sha), settings.required);
      errorStreak = 0;
      if (result.verdict === "fail") return done({ ok: false, outcome: "failed", reason: `Required checks did not pass on ${short}: ${result.failed.join("; ")}.` });
      if (result.verdict === "pass") {
        if (watchSupersession) {
          const moved = await superseded(true);
          if (moved) return done({ ok: false, outcome: "superseded", reason: `${short} is superseded: ${moved.why}. Nothing from this build is released.` });
        }
        log(`Release gate: every required check passed on ${short} (${settings.required.join("; ")}).`);
        return done({ ok: true, outcome: "passed" });
      }
      const elapsedMs = now() - started;
      // Without a token, whether CI will ever report is asked now and then, and once more when it should have started.
      const askSuites = !sparing() || now() - lastSuitesAt >= ANONYMOUS.suitesEveryMs || (elapsedMs >= startGraceMs && lastSuitesAt - started < startGraceMs);
      if (result.notStarted.length && askSuites) {
        lastSuitesAt = now();
        const suites = (await reader.get(`/commits/${settings.sha}/check-suites?per_page=100`)).check_suites;
        const missing = missingChecks(suites, result.notStarted, { elapsedMs: now() - started, startGraceMs, branch: settings.branch });
        if (missing) return done({ ok: false, outcome: "missing", reason: `Required checks are missing on ${short}: ${missing}. Check .github/workflows/ci.yml and RELEASE_GATE_CHECKS.` });
      }
      line = `waiting for ${result.waiting.join("; ")}`;
      if (sparing() && elapsedMs < ANONYMOUS.quietMs) pause = Math.max(pause, Math.min(ANONYMOUS.earlyMs, ANONYMOUS.quietMs - elapsedMs));
    } catch (error) {
      if (!(error instanceof GitHubError)) throw error;
      if (error.kind === "auth" || error.kind === "forbidden") return done({ ok: false, outcome: "credentials", reason: `${error.message}.` });
      errorStreak += 1;
      if (error.kind === "rate") {
        if (error.retryAtMs > deadline) return done({ ok: false, outcome: "rate_limited", reason: `${error.message}, after the gate's deadline.` });
        pause = Math.max(base, error.retryAtMs - now() + 1_000);
        waitingForReset = true;
        line = `GitHub is unavailable to the gate: ${error.message}; waiting for the reset`;
      } else {
        pause = Math.min(60_000, base * 2 ** Math.min(errorStreak, 4));
        line = `GitHub is unavailable to the gate (${error.message}); the checks' state is unknown, retrying`;
      }
    }
    if (settings.token && sparing() !== toldAnonymous) {
      toldAnonymous = sparing();
      log(`Release gate: ${toldAnonymous ? "RELEASE_GATE_GITHUB_TOKEN has used its hourly allowance (it shares its owner's with everything else signed in as them); asking without it until the reset" : "RELEASE_GATE_GITHUB_TOKEN has its allowance back; asking with it again"}.`);
    }
    if (settings.token && sparing()) pause = Math.max(pause, intervalMs ?? ANONYMOUS.intervalMs);
    if (watchSupersession && now() - lastSupersessionAt >= (supersededEveryMs ?? (sparing() ? ANONYMOUS.supersededEveryMs : 120_000))) {
      const moved = await superseded(false);
      if (moved) return done({ ok: false, outcome: "superseded", reason: `${short} is superseded: ${moved.why}. Stopped early; nothing from this build is released.` });
    }
    if (now() >= deadline) return done({ ok: false, outcome: "timeout", reason: `Release gate timed out after ${Math.round(settings.timeoutMs / 60_000)} minutes (${line}).` });
    if (line !== last) log(`Release gate (${Math.round((now() - started) / 1000)}s): ${line}.`);
    last = line;
    // Stay inside the rate limit: spread what is left of it over the time until it resets.
    const { remaining, resetAtMs } = reader.state;
    if (!waitingForReset && remaining !== undefined && resetAtMs !== undefined && resetAtMs > now()) pause = Math.max(pause, Math.ceil((resetAtMs - now()) / Math.max(remaining - 2, 1)));
    await sleep(Math.min(pause, Math.max(1_000, deadline - now())));
  }
}
