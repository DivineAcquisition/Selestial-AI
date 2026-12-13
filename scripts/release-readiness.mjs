#!/usr/bin/env node
/**
 * Release readiness: one check that says, for this commit, what ran, what passed, what did not run and why, and
 * what no machine can check (docs/launch/release-checks.md).
 *
 * It runs last in CI with `if: always()` and reads the other jobs' results (`toJSON(needs)`). It writes a table to
 * the run's summary and fails only on a real failure:
 *
 *   - a required job that failed, was cancelled or did not run;
 *   - backend journeys that ran and failed;
 *   - backend journeys that did not run for want of their key, once the repository variable
 *     REQUIRE_BACKEND_JOURNEYS is "true" (enforcement is switched on there, after the key exists, so a missing
 *     setting is reported for as long as needed before it blocks a production deploy).
 *
 * The release gate (scripts/release-gate.mjs) requires this check, so a production build waits for it.
 */
import { appendFileSync } from "node:fs";

/** The jobs every release needs, by their `needs` id, with the name GitHub shows. */
export const REQUIRED_JOBS = {
  checks: "Lint, types, tests",
  build: "Build (deploys nothing) and smoke",
  interactions: "Interactions in a browser",
};
export const JOURNEYS = { id: "journeys", name: "Backend journeys (real sign-in, throwaway backend)" };

/** What no CI job can check. Listed on every run so nobody reads a green run as covering them. */
export const MANUAL_CHECKS = [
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
  missing_configuration: "Missing configuration",
  untrusted: "Not run (fork pull request)",
  manual: "Pending manual verification",
};

/**
 * The verdict. `needs` is the workflow's `needs` context; `require` whether journeys are enforced. Pure, for tests.
 * Returns { ok, rows: [{ name, status, note }], failures: [string] }.
 */
export function readiness(needs, { requireJourneys = false } = {}) {
  const rows = [];
  const failures = [];
  for (const [id, name] of Object.entries(REQUIRED_JOBS)) {
    const result = needs?.[id]?.result ?? "skipped";
    rows.push({ name, status: result, note: result === "success" ? "" : result === "skipped" ? "A required job that did not run proves nothing." : "" });
    if (result !== "success") failures.push(`${name}: ${LABEL[result] ?? result}`);
  }

  const state = needs?.["journeys-config"]?.outputs?.state;
  const journeys = needs?.[JOURNEYS.id]?.result ?? "skipped";
  const configResult = needs?.["journeys-config"]?.result ?? "skipped";
  if (configResult !== "success" || !state) {
    rows.push({ name: JOURNEYS.name, status: "failure", note: "Whether the journeys could run was not decided." });
    failures.push(`${JOURNEYS.name}: its configuration check did not finish`);
  } else if (state === "ready") {
    rows.push({ name: JOURNEYS.name, status: journeys, note: journeys === "success" ? "Ran on this commit; every check passed (scripts/journey-evidence.mjs verify)." : "" });
    if (journeys !== "success") failures.push(`${JOURNEYS.name}: ${LABEL[journeys] ?? journeys}`);
  } else if (state === "missing_configuration") {
    rows.push({
      name: JOURNEYS.name,
      status: "missing_configuration",
      note: `The CLERK_SECRET_KEY Actions secret (development instance) is not set. ${requireJourneys ? "Required (REQUIRE_BACKEND_JOURNEYS=true): this stops the release." : "Not required yet: set the secret, see this run go green, then set REQUIRE_BACKEND_JOURNEYS=true."}`,
    });
    if (requireJourneys) failures.push(`${JOURNEYS.name}: missing configuration (CLERK_SECRET_KEY)`);
  } else {
    rows.push({ name: JOURNEYS.name, status: "untrusted", note: "Development credentials are never offered to a fork's pull request. They run on the merge." });
  }

  for (const [name, where] of MANUAL_CHECKS) rows.push({ name, status: "manual", note: where });
  return { ok: failures.length === 0, rows, failures };
}

/** The summary table, in GitHub's Markdown. */
export function summary(result) {
  const icon = { success: "✅", failure: "❌", cancelled: "❌", skipped: "⚪", missing_configuration: "⚠️", untrusted: "⚪", manual: "📝" };
  const lines = [
    `## Release readiness: ${result.ok ? "no automated check failed" : "the release is stopped"}`,
    "",
    `${result.rows.filter((row) => row.status === "success").length} passed · ${result.rows.filter((row) => ["skipped", "missing_configuration", "untrusted"].includes(row.status)).length} not run · ${result.rows.filter((row) => row.status === "manual").length} pending manual verification. A green run is not readiness on its own: rows not run or pending were not checked here.`,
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
  const result = readiness(needs, { requireJourneys: (process.env.REQUIRE_BACKEND_JOURNEYS ?? "").trim().toLowerCase() === "true" });
  const text = summary(result);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  for (const failure of result.failures) console.error(`::error::${failure}`);
  process.exit(result.ok ? 0 : 1);
}
