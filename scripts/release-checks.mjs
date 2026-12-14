/**
 * The aggregate CI check, "Release checks passed" (.github/workflows/ci.yml, job `release`): the one check the
 * production release gate waits for (scripts/release-gate.mjs). It passes only when every applicable job passed.
 *
 *  - A job that failed, was cancelled, was skipped or did not report passes nothing.
 *  - Each job decides for itself, as its first step, whether the change can affect what it checks
 *    (.github/actions/scope, scripts/change-scope.mjs), and reports `ran`. A job that did not run its checks
 *    counts only on a pull request, and only when the change-scope job planned that skip for the same change.
 *    On a push to `main` or a manual run every job must have run its checks: anything else is a failure.
 *  - The change-scope job itself must have succeeded; without it nothing can be trusted.
 *
 * Usage in CI: NEEDS_JSON='${{ toJSON(needs) }}' EVENT_NAME=… node scripts/release-checks.mjs
 */
import { appendFileSync } from "node:fs";

/** Job id in ci.yml → the change-scope plan key that may skip it. */
export const JOB_PLAN_KEYS = {
  lint: "lint",
  "typecheck-app": "typecheck_app",
  "typecheck-convex": "typecheck_convex",
  tests: "tests",
  build: "build",
  interactions: "interactions",
  journeys: "journeys",
};

/** Decides the aggregate. Pure. Returns { ok, rows: [{ job, result, verdict, why }] }. */
export function releaseVerdict(needs, { event, requireJourneys = false } = {}) {
  const rows = [];
  const changes = needs?.changes;
  const scoped = event === "pull_request" && changes?.result === "success" && changes?.outputs?.mode === "scoped";
  let skipped = {};
  try {
    skipped = JSON.parse(changes?.outputs?.skipped || "{}");
  } catch {
    skipped = {};
  }
  rows.push(changes?.result === "success" ? { job: "changes", result: "success", verdict: "pass", why: `scope: ${changes.outputs?.category ?? "unknown"} (${changes.outputs?.mode ?? "unknown"})` } : { job: "changes", result: changes?.result ?? "missing", verdict: "fail", why: "the change-scope job must succeed" });
  for (const [job, key] of Object.entries(JOB_PLAN_KEYS)) {
    if (job === "journeys" && !requireJourneys) {
      rows.push({ job, result: needs?.[job]?.result ?? "not required", verdict: "info", why: "not required yet (REQUIRE_JOURNEYS)" });
      continue;
    }
    const result = needs?.[job]?.result;
    const ran = needs?.[job]?.outputs?.ran;
    if (result !== "success") rows.push({ job, result: result ?? "missing", verdict: "fail", why: result ? `the job ${result === "skipped" ? "was skipped" : result}` : "the job did not report" });
    else if (ran === "true") rows.push({ job, result, verdict: "pass", why: "" });
    else if (ran === "false" && scoped && changes?.outputs?.[key] === "false" && skipped[key]) rows.push({ job, result: "not needed", verdict: "pass", why: `skipped on purpose: ${skipped[key]}` });
    else if (ran === "false") rows.push({ job, result: "not run", verdict: "fail", why: scoped ? "the job skipped its checks without a planned reason" : "every job must run on main and manual runs" });
    else rows.push({ job, result, verdict: "fail", why: "the job did not say whether it ran its checks" });
  }
  return { ok: rows.every((row) => row.verdict !== "fail"), rows };
}

export function verdictMarkdown({ ok, rows }) {
  const lines = [`### Release checks: ${ok ? "passed" : "NOT passed"}`, "", "| Job | Result | Counts as | Why |", "|---|---|---|---|"];
  for (const row of rows) lines.push(`| ${row.job} | ${row.result} | ${row.verdict} | ${row.why} |`);
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS_JSON ?? "");
  } catch {
    console.error("NEEDS_JSON is missing or not JSON: the release checks cannot be judged, so they fail.");
    process.exit(1);
  }
  const verdict = releaseVerdict(needs, { event: process.env.EVENT_NAME, requireJourneys: process.env.REQUIRE_JOURNEYS === "true" });
  const markdown = verdictMarkdown(verdict);
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  process.exit(verdict.ok ? 0 : 1);
}
