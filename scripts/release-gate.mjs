/**
 * The release gate. Vercel starts the production build the moment a commit lands on `main`, and that build
 * pushes the live Convex backend (scripts/build.mjs). Nothing used to wait for CI: on December 6, 2026 commit
 * c169ed1 went to production while its CI run was cancelled, and 03fb6f9's production build started one
 * second before its CI run did. Branch protection is not enough on its own either: it only covers merges
 * through a pull request, and it was off.
 *
 * So the production build asks GitHub for this exact commit's required check runs and goes on only when every
 * one has passed. A failed, cancelled, timed-out or skipped required check stops the build: nothing is
 * pushed and the previous site and backend stay live. If GitHub cannot be reached, or the checks do not
 * finish in time, the build stops too (fail closed).
 *
 * Settings (Vercel › selestial-ai › Settings › Environment Variables, Production):
 *   RELEASE_GATE_GITHUB_TOKEN   optional, recommended: a read-only token (fine-grained, this repository,
 *                               "Checks: read"). Without it GitHub allows 60 requests an hour per address,
 *                               shared with every other build on the same Vercel machine.
 *   RELEASE_GATE_CHECKS         optional: the required check names, comma-separated. Default below.
 *   RELEASE_GATE_TIMEOUT_MINUTES optional: how long to wait for checks to finish. Default 30.
 *   RELEASE_GATE_BYPASS         emergency only: the full SHA of the one commit allowed through without
 *                               checks. It names a commit, so a forgotten setting lets nothing else through.
 *                               Remove it after use; the build log records the bypass.
 *
 * See docs/launch/release-checks.md.
 */

/**
 * "Release readiness" is the CI job that reads every other job's result (scripts/release-readiness.mjs). It fails
 * when backend journeys ran and failed, and, once REQUIRE_BACKEND_JOURNEYS is "true", when they could not run for
 * want of their key. Backend journeys are not listed by name: without their key they do not start (skipped), and
 * Release readiness reports that as missing configuration instead of stopping every deploy before the key exists.
 */
export const DEFAULT_REQUIRED_CHECKS = ["Lint, types, tests", "Build (deploys nothing) and smoke", "Interactions in a browser", "Release readiness"];

/**
 * What the gate makes of a commit's check runs. Pure, so it is tested without GitHub
 * (scripts/release-gate.test.mjs).
 *
 * A check can run more than once on a commit (a re-run): the newest attempt decides. A required check that
 * has not appeared yet is waited for. Only "success" passes; "neutral" and "skipped" do not, because a
 * required check that did not run has proved nothing.
 */
export function decide(checkRuns, required = DEFAULT_REQUIRED_CHECKS) {
  const newest = new Map();
  for (const run of checkRuns ?? []) {
    if (!required.includes(run.name)) continue;
    const seen = newest.get(run.name);
    const at = (row) => Date.parse(row.started_at ?? row.created_at ?? 0) || 0;
    if (!seen || at(run) > at(seen) || (at(run) === at(seen) && Number(run.id) > Number(seen.id))) newest.set(run.name, run);
  }
  const failed = [];
  const waiting = [];
  for (const name of required) {
    const run = newest.get(name);
    if (!run) waiting.push(`${name} (not started)`);
    else if (run.status !== "completed") waiting.push(`${name} (${run.status})`);
    else if (run.conclusion !== "success") failed.push(`${name} (${run.conclusion})`);
  }
  if (failed.length) return { verdict: "fail", failed, waiting };
  if (waiting.length) return { verdict: "wait", failed, waiting };
  return { verdict: "pass", failed, waiting };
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
  return {
    sha: sha.toLowerCase(),
    owner,
    repo,
    required: required.length ? required : DEFAULT_REQUIRED_CHECKS,
    timeoutMs: (Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 40) : 30) * 60_000,
    token: env.RELEASE_GATE_GITHUB_TOKEN?.trim() || undefined,
    bypass: env.RELEASE_GATE_BYPASS?.trim().toLowerCase() || undefined,
  };
}

async function checkRuns({ owner, repo, sha, token }, fetchImpl) {
  const runs = [];
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`, {
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}${response.status === 403 || response.status === 429 ? " (rate limited: set RELEASE_GATE_GITHUB_TOKEN)" : ""}`);
    const body = await response.json();
    runs.push(...(body.check_runs ?? []));
    if ((body.check_runs ?? []).length < 100) break;
  }
  return runs;
}

/**
 * Waits for the commit's required checks. Resolves { ok: true } to go on, { ok: false, reason } to stop.
 * `sleep` and `now` are injectable for tests.
 */
export async function waitForChecks(settings, { fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, log = console.log, intervalMs = 20_000 } = {}) {
  if (settings.error) return { ok: false, reason: settings.error };
  if (settings.bypass) {
    if (settings.bypass === settings.sha) {
      log(`RELEASE GATE BYPASSED for ${settings.sha} by RELEASE_GATE_BYPASS. Remove the setting after this release and record why in docs/operations/00-decisions.md.`);
      return { ok: true, bypassed: true };
    }
    log(`RELEASE_GATE_BYPASS names ${settings.bypass.slice(0, 7)}, not this commit (${settings.sha.slice(0, 7)}); it is ignored.`);
  }
  const deadline = now() + settings.timeoutMs;
  let last = "";
  for (;;) {
    let line;
    try {
      const result = decide(await checkRuns(settings, fetchImpl), settings.required);
      if (result.verdict === "pass") {
        log(`Release gate: every required check passed on ${settings.sha.slice(0, 7)} (${settings.required.join("; ")}).`);
        return { ok: true };
      }
      if (result.verdict === "fail") return { ok: false, reason: `Required checks did not pass on ${settings.sha.slice(0, 7)}: ${result.failed.join("; ")}.` };
      line = `waiting for ${result.waiting.join("; ")}`;
    } catch (error) {
      line = `could not read the checks: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (now() >= deadline) return { ok: false, reason: `Release gate timed out after ${Math.round(settings.timeoutMs / 60_000)} minutes (${line}).` };
    if (line !== last) log(`Release gate: ${line}.`);
    last = line;
    await sleep(intervalMs);
  }
}
