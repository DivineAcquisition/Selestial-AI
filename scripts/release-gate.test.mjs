import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { AGGREGATE_CHECK, ANONYMOUS, BROWSER_SHARDS, CI_REQUIRED_JOBS, covers, decide, DEFAULT_REQUIRED_CHECKS, gateSettings, missingChecks, supersession, githubReader, TEST_SHARDS, waitForChecks } from "./release-gate.mjs";

const SHA = "03fb6f935d98350b0ddf5af63f30c329b8146031";
const NEWER = "b".repeat(40);
const LIVE = "a".repeat(40);
const run = (name, status, conclusion, started = "2026-12-06T14:00:00Z", id = 1) => ({ name, status, conclusion, started_at: started, id });
const allPassed = () => [...DEFAULT_REQUIRED_CHECKS, ...CI_REQUIRED_JOBS].map((name) => run(name, "completed", "success"));
const settings = (extra = {}) => ({ ...gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r" }), ...extra });
const quiet = () => {};

/**
 * A fake GitHub. `checks` is a sequence of answers for the check-runs endpoint: an array of runs, a status code,
 * { status, headers } or a thrown Error. Other endpoints answer from `routes` (path suffix → body or function).
 */
function github(checks, { routes = {}, headers = {} } = {}) {
  const calls = [];
  let i = 0;
  const respond = (body, status = 200, extra = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { ...headers, ...extra } });
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const path = url.replace("https://api.github.com/repos/o/r", "");
    if (path.startsWith(`/commits/${SHA}/check-runs`)) {
      const next = checks[Math.min(i++, checks.length - 1)];
      if (next instanceof Error) throw next;
      if (typeof next === "number") return respond("{}", next);
      if (next && !Array.isArray(next) && next.status) return respond(next.body ?? "{}", next.status, next.headers);
      return respond({ check_runs: next });
    }
    for (const [suffix, answer] of Object.entries(routes)) {
      if (path.startsWith(suffix)) {
        const value = typeof answer === "function" ? answer(path) : answer;
        if (typeof value === "number") return respond("{}", value);
        return respond(value);
      }
    }
    return respond("{}", 404);
  };
  return { fetchImpl, calls };
}

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
}

describe("release gate: deciding from a commit's check runs", () => {
  it("passes only when every required check succeeded", () => {
    expect(decide(allPassed()).verdict).toBe("pass");
    expect(DEFAULT_REQUIRED_CHECKS).toEqual([AGGREGATE_CHECK]);
  });

  it("waits for a required check that has not started or not finished, and names it as not started", () => {
    const runs = allPassed().filter((row) => row.name !== AGGREGATE_CHECK);
    expect(decide(runs)).toMatchObject({ verdict: "wait", waiting: [`${AGGREGATE_CHECK} (not started)`], notStarted: [AGGREGATE_CHECK] });
    expect(decide([...runs, run(AGGREGATE_CHECK, "in_progress", null)])).toMatchObject({ verdict: "wait", notStarted: [] });
  });

  it("stops on a failed, cancelled, timed-out, skipped or neutral required check", () => {
    for (const conclusion of ["failure", "cancelled", "timed_out", "skipped", "neutral", "action_required"]) {
      const runs = allPassed().map((row) => (row.name === AGGREGATE_CHECK ? run(AGGREGATE_CHECK, "completed", conclusion) : row));
      expect(decide(runs).verdict, conclusion).toBe("fail");
    }
  });

  it("stops at once when a job the release depends on fails, before the aggregate reports", () => {
    const runs = [run(`Tests (2/${TEST_SHARDS})`, "completed", "failure"), run("Lint", "in_progress", null)];
    expect(decide(runs)).toMatchObject({ verdict: "fail", failed: [`Tests (2/${TEST_SHARDS}) (failure)`] });
    for (const conclusion of ["cancelled", "timed_out", "startup_failure"]) expect(decide([run("Lint", "completed", conclusion)]).verdict, conclusion).toBe("fail");
  });

  it("does not stop for a job CI skipped on purpose: the aggregate decides whether a skip was allowed", () => {
    expect(decide([run("Type-check the Convex backend", "completed", "skipped")]).verdict).toBe("wait");
  });

  it("lets the newest attempt of a re-run decide, either way", () => {
    const rest = allPassed().filter((row) => row.name !== AGGREGATE_CHECK);
    expect(decide([...rest, run(AGGREGATE_CHECK, "completed", "failure", "2026-12-06T14:00:00Z", 1), run(AGGREGATE_CHECK, "completed", "success", "2026-12-06T14:10:00Z", 2)]).verdict).toBe("pass");
    expect(decide([...rest, run(AGGREGATE_CHECK, "completed", "success", "2026-12-06T14:00:00Z", 1), run(AGGREGATE_CHECK, "completed", "failure", "2026-12-06T14:10:00Z", 2)]).verdict).toBe("fail");
    // A failed shard that was re-run and passed no longer stops anything.
    const shard = `Tests (1/${TEST_SHARDS})`;
    expect(decide([run(shard, "completed", "failure", "2026-12-06T14:00:00Z", 1), run(shard, "completed", "success", "2026-12-06T14:05:00Z", 2), run(AGGREGATE_CHECK, "completed", "success", "2026-12-06T14:06:00Z", 3)]).verdict).toBe("pass");
  });

  it("ignores checks that are not required (a preview comment app cannot pass the gate)", () => {
    expect(decide([run("Vercel Preview Comments", "completed", "success"), run("probe", "completed", "failure")]).verdict).toBe("wait");
  });

  it("tells a check that will never come from one that has not started yet", () => {
    expect(missingChecks([{ app: { slug: "github-actions" }, status: "in_progress" }], [AGGREGATE_CHECK])).toBeNull();
    expect(missingChecks([{ app: { slug: "github-actions" }, status: "completed" }], [AGGREGATE_CHECK])).toMatch(/CI finished without reporting Release readiness/);
    expect(missingChecks([], [AGGREGATE_CHECK], { elapsedMs: 60_000 })).toBeNull();
    expect(missingChecks([], [AGGREGATE_CHECK], { elapsedMs: 11 * 60_000 })).toMatch(/has not started any run/);
    expect(missingChecks([{ app: { slug: "vercel" }, status: "completed" }], [AGGREGATE_CHECK], { elapsedMs: 60_000 })).toBeNull();
    // A fast-forward merge: the pull request's finished run is on the same commit, main's run has not started yet.
    const pullRequestRun = { app: { slug: "github-actions" }, status: "completed", head_branch: "feature" };
    expect(missingChecks([pullRequestRun], [AGGREGATE_CHECK], { elapsedMs: 60_000, branch: "main" })).toBeNull();
    expect(missingChecks([pullRequestRun, { app: { slug: "github-actions" }, status: "completed", head_branch: "main" }], [AGGREGATE_CHECK], { branch: "main" })).toMatch(/CI finished without reporting/);
    expect(missingChecks([pullRequestRun], [AGGREGATE_CHECK], { elapsedMs: 11 * 60_000, branch: "main" })).toMatch(/has not started any run/);
  });

  it("knows which checks prove the types were checked", () => {
    expect(covers([AGGREGATE_CHECK], "typecheck_app")).toBe(true);
    expect(covers(["Type-check the Convex backend"], "typecheck_convex")).toBe(true);
    expect(covers(["Lint"], "typecheck_app")).toBe(false);
    expect(covers(["Lint"], "typecheck_convex")).toBe(false);
  });
});

describe("release gate: settings", () => {
  it("refuses to run without the commit or the repository", () => {
    expect(gateSettings({}).error).toMatch(/VERCEL_GIT_COMMIT_SHA/);
    expect(gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA }).error).toMatch(/VERCEL_GIT_REPO_OWNER/);
  });

  it("reads the required checks and caps the wait under Vercel's build limit", () => {
    const s = gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", RELEASE_GATE_CHECKS: "A, B", RELEASE_GATE_TIMEOUT_MINUTES: "500" });
    expect(s.required).toEqual(["A", "B"]);
    expect(s.timeoutMs).toBe(40 * 60_000);
  });

  it("polls every 5 seconds with a token and once a minute without", () => {
    expect(settings({}).intervalMs).toBe(60_000);
    expect(gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", RELEASE_GATE_GITHUB_TOKEN: "t" }).intervalMs).toBe(5_000);
  });
});

describe("release gate: waiting on GitHub", () => {
  it("goes on once the checks pass, sending the token, and reports how long it waited", async () => {
    const { fetchImpl, calls } = github([[], [], allPassed()], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [{ app: { slug: "github-actions" }, status: "in_progress" }] } } });
    const c = clock();
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...c, log: quiet });
    expect(result).toMatchObject({ ok: true, outcome: "passed", polls: 3, waitedMs: 10_000 });
    expect(result.requests).toBe(5);
    expect(calls[0].url).toContain(`/repos/o/r/commits/${SHA}/check-runs`);
    expect(calls[0].init.headers.authorization).toBe("Bearer t");
  });

  it("without a token, uses at most 15 of GitHub's 60 requests an hour for a release, and sees a pass within a minute", async () => {
    // As CI really runs on main: the jobs for 12 minutes, then the aggregate, which has not started until they are done.
    for (const passesAt of [9 * 60_000, 12 * 60_000 + 10_000, 14 * 60_000]) {
      const c = clock();
      const jobs = CI_REQUIRED_JOBS.map((name) => run(name, "in_progress", null));
      const { fetchImpl, calls } = github([[]], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [{ app: { slug: "github-actions" }, status: "in_progress" }] }, "/commits/main": SHA } });
      const timed = async (url, init) => (url.includes("/check-runs") ? (calls.push({ url }), new Response(JSON.stringify({ check_runs: c.now() >= passesAt ? allPassed() : jobs }))) : fetchImpl(url, init));
      const result = await waitForChecks(settings({ branch: "main" }), { fetchImpl: timed, ...c, log: quiet });
      expect(result, String(passesAt)).toMatchObject({ ok: true, outcome: "passed" });
      expect(result.requests, String(passesAt)).toBeLessThanOrEqual(15);
      expect(result.waitedMs - passesAt, String(passesAt)).toBeLessThanOrEqual(ANONYMOUS.intervalMs);
    }
  });

  it("without a token, still stops within minutes when a job fails early", async () => {
    const { fetchImpl } = github([[run("Lint", "in_progress", null)], [run("Lint", "completed", "failure")]], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [{ app: { slug: "github-actions" }, status: "in_progress" }] } } });
    const result = await waitForChecks(settings(), { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "failed" });
    expect(result.waitedMs).toBeLessThanOrEqual(ANONYMOUS.earlyMs);
  });

  it("detects a pass within one poll interval (5 seconds with a token)", async () => {
    const { fetchImpl } = github([[run(AGGREGATE_CHECK, "in_progress", null)], allPassed()]);
    const c = clock();
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...c, log: quiet });
    expect(result.ok).toBe(true);
    expect(result.waitedMs).toBeLessThanOrEqual(5_000);
  });

  it("stops at once when a required check fails (a failed security or unit test job)", async () => {
    const { fetchImpl } = github([[run(`Tests (3/${TEST_SHARDS})`, "completed", "failure"), run("Lint", "in_progress", null)]]);
    const result = await waitForChecks(settings(), { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "failed", polls: 1, waitedMs: 0 });
    expect(result.reason).toMatch(new RegExp(`Tests \\(3/${TEST_SHARDS}\\) \\(failure\\)`));
  });

  it("stops when the CI run was cancelled", async () => {
    const { fetchImpl } = github([[run("Build (deploys nothing) and smoke", "completed", "cancelled")]]);
    expect(await waitForChecks(settings(), { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "failed" });
  });

  it("stops when a required check is missing from a finished CI run, instead of waiting out the timeout", async () => {
    const { fetchImpl } = github([CI_REQUIRED_JOBS.map((name) => run(name, "completed", "success"))], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [{ app: { slug: "github-actions" }, status: "completed" }] } } });
    const result = await waitForChecks(settings(), { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "missing" });
    expect(result.reason).toMatch(/missing.*Release readiness/);
  });

  it("stops when CI never starts for the commit", async () => {
    const { fetchImpl } = github([[]], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [] } } });
    const result = await waitForChecks(settings(), { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "missing" });
    expect(result.waitedMs).toBeGreaterThanOrEqual(10 * 60_000);
    expect(result.waitedMs).toBeLessThan(12 * 60_000);
  });

  it("waits for a rate limit to reset instead of failing, then goes on", async () => {
    const c = clock();
    const limited = { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(120) } };
    const { fetchImpl } = github([limited, allPassed()]);
    const logs = [];
    const result = await waitForChecks(settings(), { fetchImpl, ...c, log: (line) => logs.push(line) });
    expect(result).toMatchObject({ ok: true });
    expect(result.waitedMs).toBeGreaterThanOrEqual(120_000);
    expect(logs.join("\n")).toMatch(/rate limit is spent \(anonymous: set RELEASE_GATE_GITHUB_TOKEN\)/);
  });

  it("fails closed when the rate limit only resets after the deadline", async () => {
    const limited = { status: 429, headers: { "retry-after": String(3_600) } };
    const result = await waitForChecks(settings({ timeoutMs: 60_000 }), { fetchImpl: github([limited]).fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "rate_limited" });
  });

  it("slows down to stay inside the rate limit", async () => {
    const c = clock();
    const nearlySpent = { "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(600) };
    const { fetchImpl } = github([[run(AGGREGATE_CHECK, "in_progress", null)], allPassed()], { headers: nearlySpent });
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...c, log: quiet });
    expect(result.ok).toBe(true);
    expect(result.waitedMs).toBeGreaterThan(5_000);
  });

  /** GitHub with two allowances: the token's, spent until `backAt`, and the address's own. Every answer is the same checks. */
  const spentToken = (c, backAt, answers, { remaining = 0, address = 60 } = {}) => {
    const calls = [];
    let i = 0;
    let left = address;
    return {
      calls,
      fetchImpl: async (url, init) => {
        const signed = Boolean(init.headers.authorization);
        calls.push({ at: c.now(), signed });
        const out = (body, status, headers) => new Response(JSON.stringify(body), { status, headers });
        if (signed && c.now() < backAt) {
          const headers = { "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": String(backAt / 1000) };
          return remaining ? out({ check_runs: answers[0] }, 200, headers) : out({}, 403, headers);
        }
        if (!signed && left <= 0) return out({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "7200" });
        if (!signed) left -= 1;
        return out({ check_runs: answers[Math.min(i++, answers.length - 1)] }, 200, { "x-ratelimit-remaining": signed ? "4000" : String(left), "x-ratelimit-reset": "7200" });
      },
    };
  };
  const waitingFor = (n) => [...Array(n).fill([run(AGGREGATE_CHECK, "in_progress", null)]), allPassed()];

  it("asks without the token when the token's hourly allowance is spent, and says so (6a5b155, 31 Dec 2026)", async () => {
    const c = clock();
    const { fetchImpl, calls } = spentToken(c, 35 * 60_000, waitingFor(3));
    const logs = [];
    const result = await waitForChecks(settings({ token: "secret", intervalMs: 5_000 }), { fetchImpl, ...c, log: (line) => logs.push(line) });
    expect(result).toMatchObject({ ok: true, outcome: "passed" });
    expect(calls.filter((call) => call.signed)).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(15);
    expect(logs.join("\n")).toMatch(/used its hourly allowance.*asking without it/);
    expect(logs.join("\n")).not.toContain("secret");
  });

  it("still stops for a failed check when it is asking without the token", async () => {
    const c = clock();
    const failed = [run("Lint", "completed", "failure")];
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl: spentToken(c, 35 * 60_000, [failed]).fetchImpl, ...c, log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "failed" });
  });

  it("rests the token before its last requests are gone, instead of waiting for the reset", async () => {
    const c = clock();
    const { fetchImpl } = spentToken(c, 35 * 60_000, waitingFor(2), { remaining: 4 });
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...c, log: quiet });
    expect(result.ok).toBe(true);
    expect(result.waitedMs).toBeLessThan(15 * 60_000);
  });

  it("goes back to the token once its allowance is back", async () => {
    const c = clock();
    const { fetchImpl, calls } = spentToken(c, 9 * 60_000, waitingFor(40));
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...c, log: quiet });
    expect(result.ok).toBe(true);
    expect(calls.slice(1).filter((call) => call.at < 9 * 60_000).every((call) => !call.signed)).toBe(true);
    expect(calls.at(-1).signed).toBe(true);
  });

  it("with both allowances spent, waits for the first one back, and fails closed when neither comes in time", async () => {
    const c = clock();
    const back = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl: spentToken(c, 12 * 60_000, [allPassed()], { address: 0 }).fetchImpl, ...c, log: quiet });
    expect(back.ok).toBe(true);
    expect(back.waitedMs).toBeGreaterThanOrEqual(12 * 60_000);
    expect(back.waitedMs).toBeLessThan(13 * 60_000);
    const d = clock();
    const never = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl: spentToken(d, 90 * 60_000, [allPassed()], { address: 0 }).fetchImpl, ...d, log: quiet });
    expect(never).toMatchObject({ ok: false, outcome: "rate_limited" });
    expect(never.reason).toMatch(/with the token and without it/);
  });

  it("tells an invalid token apart and stops at once (invalid deployment credentials)", async () => {
    const result = await waitForChecks(settings({ token: "bad" }), { fetchImpl: github([401]).fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "credentials", polls: 1 });
    expect(result.reason).toMatch(/invalid, expired or revoked/);
  });

  it("keeps retrying through a GitHub outage, says the state is unknown, and fails closed at the deadline", async () => {
    const logs = [];
    const result = await waitForChecks(settings({ timeoutMs: 5 * 60_000 }), { fetchImpl: github([503]).fetchImpl, ...clock(), log: (line) => logs.push(line) });
    expect(result).toMatchObject({ ok: false, outcome: "timeout" });
    expect(result.reason).toMatch(/timed out after 5 minutes.*unavailable/);
    expect(logs.some((line) => /state is unknown, retrying/.test(line))).toBe(true);
    const network = await waitForChecks(settings({ timeoutMs: 60_000 }), { fetchImpl: github([new TypeError("fetch failed")]).fetchImpl, ...clock(), log: quiet });
    expect(network).toMatchObject({ ok: false, outcome: "timeout" });
    expect(network.reason).toMatch(/could not be reached/);
  });

  it("recovers from a brief outage", async () => {
    const result = await waitForChecks(settings(), { fetchImpl: github([502, allPassed()]).fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: true, polls: 2 });
  });

  it("times out when the checks never finish", async () => {
    const stuck = await waitForChecks(settings({ timeoutMs: 60_000 }), { fetchImpl: github([[run(AGGREGATE_CHECK, "queued", null)]]).fetchImpl, ...clock(), log: quiet });
    expect(stuck).toMatchObject({ ok: false, outcome: "timeout" });
  });

  it("refuses to run with missing settings", async () => {
    expect(await waitForChecks({ error: "no commit" }, { fetchImpl: github([]).fetchImpl, log: quiet })).toMatchObject({ ok: false, outcome: "settings", reason: "no commit" });
  });

  it("honours a bypass only for the exact commit it names", async () => {
    const logs = [];
    expect(await waitForChecks(settings({ bypass: SHA }), { fetchImpl: github([403]).fetchImpl, ...clock(), log: (line) => logs.push(line) })).toMatchObject({ ok: true, bypassed: true, outcome: "bypassed" });
    expect(logs[0]).toMatch(/BYPASSED/);
    const other = await waitForChecks(settings({ bypass: "a".repeat(40), timeoutMs: 20_000 }), { fetchImpl: github([[]], { routes: { [`/commits/${SHA}/check-suites`]: { check_suites: [] } } }).fetchImpl, ...clock(), log: quiet });
    expect(other.ok).toBe(false);
  });

  it("uses conditional requests, so an unchanged answer costs nothing", async () => {
    const calls = [];
    let n = 0;
    const fetchImpl = async (url, init) => {
      calls.push(init.headers);
      n += 1;
      if (n === 1) return new Response(JSON.stringify({ check_runs: [run(AGGREGATE_CHECK, "in_progress", null)] }), { status: 200, headers: { etag: '"v1"' } });
      if (n === 2) return new Response(null, { status: 304 });
      return new Response(JSON.stringify({ check_runs: allPassed() }), { status: 200, headers: { etag: '"v2"' } });
    };
    const result = await waitForChecks(settings({ token: "t", intervalMs: 5_000 }), { fetchImpl, ...clock(), log: quiet });
    expect(result.ok).toBe(true);
    expect(calls[1]["if-none-match"]).toBe('"v1"');
  });
});

describe("release gate: superseded commits and concurrent production builds", () => {
  const routes = (head, status = "ahead") => ({
    "/commits/main": head,
    [`/compare/${SHA}...${NEWER}`]: { status, ahead_by: 2 },
  });

  it("releases the commit that is still the head of main", async () => {
    const { fetchImpl } = github([allPassed()], { routes: routes(SHA) });
    expect(await waitForChecks(settings({ branch: "main" }), { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: true, outcome: "passed" });
  });

  /**
   * Main has moved from SHA to NEWER. `live` is what Vercel named when the build started; `since` are the releases reported
   * after it (sha → state); `newer` are the newer commit's checks.
   */
  const moved = ({ since = [], newer = [run(AGGREGATE_CHECK, "in_progress", null)], liveToSha = "ahead", deployments } = {}) => ({
    "/commits/main": NEWER,
    [`/compare/${SHA}...${NEWER}`]: { status: "ahead", ahead_by: 2, commits: [] },
    [`/compare/${LIVE}...${SHA}`]: { status: liveToSha },
    [`/compare/${NEWER}...${SHA}`]: { status: "behind" },
    [`/commits/${NEWER}/check-runs`]: { check_runs: newer },
    "/deployments?": deployments ?? since.map(([sha], id) => ({ id, sha, created_at: new Date(1_000).toISOString() })),
    "/deployments/": (path) => [{ state: since[Number(path.split("/")[2])][1] }],
  });
  const older = settings({ branch: "main", previousSha: LIVE });

  it("releases a commit that passed although main has moved on, when nothing newer is live or ready", async () => {
    // 28 Dec 2026: a merge every few minutes stopped every release for the next one, and nothing went live for over an hour.
    const logs = [];
    const { fetchImpl } = github([allPassed()], { routes: moved() });
    expect(await waitForChecks(older, { fetchImpl, ...clock(), log: (line) => logs.push(line) })).toMatchObject({ ok: true, outcome: "passed" });
    expect(logs.join("\n")).toMatch(/main has moved on to bbbbbbb \(2 newer commit\(s\)\), but nothing newer is live or ready, so 03fb6f9 is released now/);
    // A newer build that ended without releasing anything changes nothing.
    const failed = github([allPassed()], { routes: moved({ since: [[NEWER, "failure"]] }) });
    expect(await waitForChecks(older, { fetchImpl: failed.fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: true });
  });

  it("never replaces a newer release", async () => {
    const { fetchImpl } = github([allPassed()], { routes: moved({ since: [[NEWER, "success"]] }) });
    const result = await waitForChecks(older, { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "superseded" });
    expect(result.reason).toMatch(/bbbbbbb is live, and it is not older/);
    // A Redeploy of an old commit: what is live already contains it.
    for (const liveToSha of ["behind", "identical", "diverged"]) {
      const old = github([allPassed()], { routes: moved({ liveToSha }) });
      expect(await waitForChecks(older, { fetchImpl: old.fetchImpl, ...clock(), log: quiet }), liveToSha).toMatchObject({ ok: false, outcome: "superseded" });
    }
  });

  it("steps aside for a newer commit that has passed its checks too", async () => {
    const { fetchImpl } = github([allPassed()], { routes: moved({ newer: allPassed() }) });
    const result = await waitForChecks(older, { fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "superseded" });
    expect(result.reason).toMatch(/bbbbbbb is newer and has passed its checks too/);
  });

  it("stops the older build when nothing says what is live", async () => {
    const outage = github([allPassed()], { routes: moved({ deployments: 503 }) });
    expect(await waitForChecks(older, { fetchImpl: outage.fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "superseded" });
    const unknown = github([allPassed()], { routes: moved() });
    expect(await waitForChecks(settings({ branch: "main" }), { fetchImpl: unknown.fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "superseded" });
  });

  it("still needs its own checks: a failure stops it whatever is newer", async () => {
    const { fetchImpl } = github([[run(AGGREGATE_CHECK, "completed", "failure")]], { routes: moved() });
    expect(await waitForChecks(older, { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "failed" });
  });

  it("keeps waiting for its checks when a newer commit lands, and stops early only when it has left main", async () => {
    const waiting = [run(AGGREGATE_CHECK, "in_progress", null)];
    const { fetchImpl } = github([...Array(100).fill(waiting), allPassed()], { routes: moved() });
    expect(await waitForChecks({ ...older, intervalMs: 5_000 }, { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: true });
    const gone = github([waiting], { routes: routes(NEWER, "diverged") });
    const result = await waitForChecks({ ...older, intervalMs: 5_000 }, { fetchImpl: gone.fetchImpl, ...clock(), log: quiet });
    expect(result).toMatchObject({ ok: false, outcome: "superseded" });
    expect(result.waitedMs).toBeLessThanOrEqual(5_000);
  });

  it("refuses a commit that is no longer on main (a rewritten branch, or a Redeploy of an old commit)", async () => {
    const { fetchImpl } = github([allPassed()], { routes: routes(NEWER, "diverged") });
    expect(await waitForChecks(settings({ branch: "main" }), { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "superseded" });
  });

  it("goes on when GitHub still shows main's previous head just after the push (a stale read, not a newer commit)", async () => {
    // 15 Dec 2026: 38701e9 was built four seconds after it reached main, GitHub still answered main = 466a39f (its
    // parent, so "behind"), and the gate stopped the newest commit as superseded. Main's head being behind this commit
    // means this build is the newer one; only "ahead" (main moved on) or "diverged" (this commit left main) supersede it.
    const { fetchImpl } = github([allPassed()], { routes: routes(NEWER, "behind") });
    expect(await waitForChecks(settings({ branch: "main" }), { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: true });
    const reader = githubReader({ owner: "o", repo: "r" }, { fetchImpl: github([], { routes: routes(NEWER, "behind") }).fetchImpl });
    expect(await supersession(reader, SHA, "main")).toMatchObject({ current: true });
  });

  it("lets one named older commit through on purpose, still requiring its checks", async () => {
    const { fetchImpl } = github([allPassed()], { routes: routes(NEWER) });
    expect(await waitForChecks(settings({ branch: "main", allowSuperseded: SHA }), { fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: true });
    const failing = github([[run(AGGREGATE_CHECK, "completed", "failure")]], { routes: routes(NEWER) });
    expect(await waitForChecks(settings({ branch: "main", allowSuperseded: SHA }), { fetchImpl: failing.fetchImpl, ...clock(), log: quiet })).toMatchObject({ ok: false, outcome: "failed" });
  });

  it("goes on with a warning when the branch head cannot be read: the checks are what protect", async () => {
    const logs = [];
    const { fetchImpl } = github([allPassed()], { routes: { "/commits/main": 503 } });
    expect(await waitForChecks(settings({ branch: "main" }), { fetchImpl, ...clock(), log: (line) => logs.push(line) })).toMatchObject({ ok: true });
    expect(logs.join("\n")).toMatch(/could not tell whether 03fb6f9 is still the head of main/);
  });

  it("reads the head as a bare SHA", async () => {
    const reader = githubReader({ owner: "o", repo: "r" }, { fetchImpl: github([], { routes: { "/commits/main": `${SHA}\n` } }).fetchImpl });
    expect(await supersession(reader, SHA, "main")).toMatchObject({ current: true });
  });
});

describe("the CI workflow and the gate agree", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const jobNames = [...workflow.matchAll(/^ {4}name: (.+)$/gm)].map((match) => match[1].trim().replace(/^"(.*)"$/, "$1"));

  it("names every job the gate fails fast on, and the aggregate check", () => {
    for (const name of CI_REQUIRED_JOBS.filter((name) => !/^(?:Tests|Browser journeys) \(/.test(name))) expect(jobNames, name).toContain(name);
    expect(jobNames).toContain("Tests (${{ matrix.shard }}/" + TEST_SHARDS + ")");
    expect(workflow).toMatch(new RegExp(`shard: \\[${Array.from({ length: TEST_SHARDS }, (_, i) => i + 1).join(", ")}\\]`));
    // Only a full run (push or manual) may carry the aggregate's name; a pull request's scoped run is named apart.
    expect(jobNames).toContain(`\${{ github.event_name == 'pull_request' && 'Pull request readiness' || '${AGGREGATE_CHECK}' }}`);
    expect(jobNames).not.toContain(AGGREGATE_CHECK);
  });

  it("runs every shard of both browser suites, each over its own suite's files", () => {
    expect(jobNames).toContain("Browser journeys (${{ matrix.suite }}, ${{ matrix.shard }})");
    const rows = [...workflow.matchAll(/- \{ suite: (\w+), config: (\S+), shard: (\d+\/\d+) \}/g)].map(([, suite, config, shard]) => `${suite} ${config} ${shard}`);
    const config = { owner: "tests/journey/vitest.config.ts", booking: "tests/booking/vitest.config.ts" };
    // A shard left out would leave its test files unrun with everything still green.
    expect(rows).toEqual(Object.entries(BROWSER_SHARDS).flatMap(([suite, count]) => Array.from({ length: count }, (_, i) => `${suite} ${config[suite]} ${i + 1}/${count}`)));
    expect(workflow).toContain("npx vitest run --config ${{ matrix.config }} --shard=${{ matrix.shard }}");
    // Real Chrome and ffmpeg: without them the videos these journeys make neither render nor play (31 Dec 2026).
    expect(workflow).toContain("JOURNEY_CHROMIUM: /usr/bin/google-chrome");
    expect(workflow).toContain("--no-install-recommends ffmpeg");
  });

  it("makes the aggregate depend on every required job and run even when one fails or is cancelled", () => {
    const release = workflow.slice(workflow.indexOf("\n  readiness:\n"), workflow.indexOf("\n  report:\n"));
    const needs = /needs: \[([^\]]+)\]/.exec(release)?.[1].split(",").map((job) => job.trim());
    expect(needs).toEqual(expect.arrayContaining(["changes", "lint", "typecheck-app", "typecheck-convex", "tests", "test-evidence", "build", "interactions", "browser-journeys", "journeys-config", "journeys", "first-day"]));
    expect(release).toMatch(/if: always\(\)/);
    // A skip only counts when the change-scope job planned it, and never on a push to main.
    expect(release).toContain("node scripts/release-readiness.mjs");
    expect(release).toContain("EVENT_NAME: ${{ github.event_name }}");
  });
});
