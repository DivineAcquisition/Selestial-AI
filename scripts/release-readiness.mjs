#!/usr/bin/env node
/**
 * Release readiness: the one aggregate CI check (docs/launch/release-checks.md). For this commit it says what ran,
 * what passed, what did not run and why, and what no machine can check, and it is the check the production release
 * gate waits for (scripts/release-gate.mjs, AGGREGATE_CHECK).
 *
 * It runs last in CI with `if: always()` and reads the other jobs' results (`toJSON(needs)`). It writes a table to
 * the run's summary and fails on any of:
 *
 *   - a required job that failed, was cancelled, was skipped or did not report;
 *   - a required job that succeeded without running its checks, unless this is a pull request and the change-scope
 *     job planned that skip, with a reason (scripts/change-scope.mjs). On a push to `main` or a manual run every
 *     job must run its checks;
 *   - backend journeys, or a new owner's first day, that ran and failed;
 *   - either of them that did not run for want of the key they share, once the repository variable
 *     REQUIRE_BACKEND_JOURNEYS is "true" (enforcement is switched on there, after the key exists, so a missing
 *     setting is reported for as long as needed before it blocks a production deploy).
 *
 * On pull requests the job is named "Pull request readiness": a pull request's run may skip checks, and check runs
 * attach to the commit, so it must never be able to stand in for the full run production requires.
 */
import { appendFileSync } from "node:fs";

/** The jobs every release needs, by their `needs` id, with the name GitHub shows. */
export const REQUIRED_JOBS = {
  changes: "Change scope",
  lint: "Lint",
  "typecheck-app": "Type-check the app",
  "typecheck-convex": "Type-check the Convex backend",
  tests: "Tests (all shards)",
  "test-evidence": "Every test file ran",
  build: "Build (deploys nothing) and smoke",
  interactions: "Interactions in a browser",
  "browser-journeys": "Browser journeys (owner and booking, all shards)",
};

/** Job id → the change-scope plan key that may skip it on a pull request (scripts/change-scope.mjs JOBS). */
export const PLAN_KEYS = {
  lint: "lint",
  "typecheck-app": "typecheck_app",
  "typecheck-convex": "typecheck_convex",
  tests: "tests",
  "test-evidence": "tests",
  build: "build",
  interactions: "interactions",
  "browser-journeys": "browser_journeys",
};

export const JOURNEYS = { id: "journeys", name: "Backend journeys (real sign-in, throwaway backend)" };
/** The built app, real sign-up and a real backend, from the marketing site to an invoice sent (tests/trial-owner/stack.mjs). */
export const FIRST_DAY = { id: "first-day", name: "A new owner's first day (real app, sign-up and backend)" };
/** Both need the development sign-in key, so one configuration job decides for both. */
export const KEYED_JOBS = [JOURNEYS, FIRST_DAY];

/** What no CI job can check. Listed on every run so nobody reads a green run as covering them. */
export const MANUAL_CHECKS = [
  ["Crowds on the booking pages and ten thousand applicants at one company: this run does not include them", "Run the Browser journeys workflow by hand (docs/launch/release-checks.md › Browser journeys)"],
  ["Real card, text and email providers: the browser journeys use stand-ins for them", "docs/launch/release-checks.md › Before the first pilot company"],
  ["Branch protection on main (required checks, no force push)", "docs/launch/release-checks.md › Branch protection"],
  ["RELEASE_GATE_GITHUB_TOKEN set on Vercel production", "docs/launch/release-checks.md › The release gate"],
  ["Pilot acceptance runs (Stripe test card, messaging funds, texting, Dispatch on a phone)", "docs/launch/release-checks.md › Before the first pilot company"],
  ["Production provider settings (webhook secrets, sign-in second factor, alert phone)", "docs/reliability/99-report.md › Configuration checklist"],
  ["A backup restored into a separate deployment and checked there", "docs/operations/05-recovery-runbook.md"],
];

const LABEL = {
  success: "Passed",
  failure: "Failed",
  cancelled: "Cancelled",
  skipped: "Did not run",
  not_needed: "Not needed for this change",
  missing_configuration: "Missing configuration",
  untrusted: "Not run (fork pull request)",
  manual: "Pending manual verification",
};

/**
 * The verdict. `needs` is the workflow's `needs` context; `event` the GitHub event; `requireJourneys` whether the
 * journeys are enforced. Pure, for tests. Returns { ok, rows: [{ name, status, note }], failures: [string] }.
 */
export function readiness(needs, { requireJourneys = false, event } = {}) {
  const rows = [];
  const failures = [];
  const changes = needs?.changes;
  const scoped = event === "pull_request" && changes?.result === "success" && changes?.outputs?.mode === "scoped";
  let planned = {};
  try {
    planned = JSON.parse(changes?.outputs?.skipped || "{}");
  } catch {
    planned = {};
  }
  const fail = (name, status, note, why) => {
    rows.push({ name, status, note });
    failures.push(`${name}: ${why ?? LABEL[status] ?? status}`);
  };

  for (const [id, name] of Object.entries(REQUIRED_JOBS)) {
    const result = needs?.[id]?.result ?? "skipped";
    if (result !== "success") {
      fail(name, result, result === "skipped" ? "A required job that did not run proves nothing." : "");
      continue;
    }
    if (id === "changes") {
      rows.push({ name, status: "success", note: `${changes.outputs?.category ?? "unknown"} change, ${scoped ? "pull request (scoped)" : "full validation"}` });
      continue;
    }
    const ran = needs[id].outputs?.ran;
    const key = PLAN_KEYS[id];
    if (ran === "true") rows.push({ name, status: "success", note: "" });
    else if (ran === "false" && scoped && changes.outputs?.[key] === "false" && planned[key]) rows.push({ name, status: "not_needed", note: planned[key] });
    else if (ran === "false") fail(name, "skipped", scoped ? "It skipped its checks without a planned reason." : "Every job runs its checks on main and manual runs.", "skipped its checks");
    else fail(name, "failure", "It did not say whether it ran its checks.", "did not say whether it ran its checks");
  }

  const state = needs?.["journeys-config"]?.outputs?.state;
  const configResult = needs?.["journeys-config"]?.result ?? "skipped";
  for (const { id, name } of KEYED_JOBS) {
    const outcome = needs?.[id]?.result ?? "skipped";
    if (configResult !== "success" || !state) {
      rows.push({ name, status: "failure", note: "Whether it could run was not decided." });
      failures.push(`${name}: its configuration check did not finish`);
    } else if (state === "ready") {
      rows.push({ name, status: outcome, note: outcome === "success" ? "Ran on this commit; every check passed (scripts/journey-evidence.mjs verify)." : "" });
      if (outcome !== "success") failures.push(`${name}: ${LABEL[outcome] ?? outcome}`);
    } else if (state === "missing_configuration") {
      rows.push({
        name,
        status: "missing_configuration",
        note: `The CLERK_SECRET_KEY Actions secret (development instance) is not set. ${requireJourneys ? "Required (REQUIRE_BACKEND_JOURNEYS=true): this stops the release." : "Not required yet: set the secret, see this run go green, then set REQUIRE_BACKEND_JOURNEYS=true."}`,
      });
      if (requireJourneys) failures.push(`${name}: missing configuration (CLERK_SECRET_KEY)`);
    } else {
      rows.push({ name, status: "untrusted", note: "Development credentials are never offered to a fork's pull request. They run on the merge." });
    }
  }

  for (const [name, where] of MANUAL_CHECKS) rows.push({ name, status: "manual", note: where });
  return { ok: failures.length === 0, rows, failures };
}

/** The summary table, in GitHub's Markdown. */
export function summary(result) {
  const icon = { success: "✅", failure: "❌", cancelled: "❌", skipped: "⚪", not_needed: "➖", missing_configuration: "⚠️", untrusted: "⚪", manual: "📝" };
  const lines = [
    `## Release readiness: ${result.ok ? "no automated check failed" : "the release is stopped"}`,
    "",
    `${result.rows.filter((row) => row.status === "success").length} passed · ${result.rows.filter((row) => ["skipped", "not_needed", "missing_configuration", "untrusted"].includes(row.status)).length} not run · ${result.rows.filter((row) => row.status === "manual").length} pending manual verification. A green run is not readiness on its own: rows not run or pending were not checked here.`,
    "",
    "| Check | Result | Note |",
    "|---|---|---|",
    ...result.rows.map((row) => `| ${row.name} | ${icon[row.status] ?? ""} ${LABEL[row.status] ?? row.status} | ${row.note.replace(/\|/g, "\\|")} |`),
  ];
  if (result.failures.length) lines.push("", "**Stops the release:**", ...result.failures.map((line) => `- ${line}`));
  return `${lines.join("\n")}\n`;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS ?? "");
  } catch {
    console.error("::error::Release readiness was not given the other jobs' results (NEEDS).");
    process.exit(1);
  }
  const result = readiness(needs, { event: process.env.EVENT_NAME, requireJourneys: (process.env.REQUIRE_BACKEND_JOURNEYS ?? "").trim().toLowerCase() === "true" });
  const text = summary(result);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  for (const failure of result.failures) console.error(`::error::${failure}`);
  process.exit(result.ok ? 0 : 1);
}
