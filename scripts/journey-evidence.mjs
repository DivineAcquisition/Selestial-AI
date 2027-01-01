#!/usr/bin/env node
/**
 * Proof that the authenticated backend journeys really ran on this commit (docs/launch/release-checks.md).
 *
 * Until December 12, 2026 the "Backend journeys" job reported success in seven seconds when the development
 * CLERK_SECRET_KEY was missing: every substantive step was skipped (CI run 48865155688). A green check proved
 * nothing. Now:
 *
 *   node scripts/journey-evidence.mjs preflight
 *     Fails unless CLERK_SECRET_KEY is set and is a DEVELOPMENT key (sk_test_…). Prints neither the key nor any
 *     part of it. A production key (sk_live_…) is refused: the journeys create and delete people.
 *
 *   node scripts/journey-evidence.mjs verify journeys.json redesign-journeys.json customer-links.json
 *     Fails unless every report exists, parses, names this exact commit (GITHUB_SHA), was written in the last few
 *     hours, finished (complete: true), holds at least every check the script defines, and every check passed.
 *
 *   node scripts/journey-evidence.mjs state
 *     Run by "Backend journeys: configuration" before the journeys job: says whether the job will run (ready),
 *     has no key (missing_configuration) or is a fork's pull request (untrusted). Only "ready" starts the job, so
 *     a run without its key shows as skipped, never as a pass, and "Release readiness" names the missing setting.
 *
 * "A new owner's first day" (tests/trial-owner/stack.mjs) follows the same rules with a report of its own, first-day.json.
 *
 * When the job runs, it runs preflight and verify, so "Backend journeys" is green only when the journeys ran and
 * passed on this revision. "Release readiness" (scripts/release-readiness.mjs), which the release gate requires,
 * fails if they ran and failed; it fails on a missing key too once the repository variable
 * REQUIRE_BACKEND_JOURNEYS is "true".
 */
import { readFileSync, writeFileSync } from "node:fs";

/** The checks each script defines (`await check(` in its source, `await step(` in tests/trial-owner/day.ts); scripts/journey-evidence.test.mjs keeps these in step. */
export const MIN_CHECKS = { journeys: 16, "redesign-journeys": 9, "customer-links": 13, "first-day": 19 };
/** A report older than this is not evidence for this run. */
export const MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** Whether the job may run: a development sign-in key is present. Pure, for tests. */
export function preflight(env = process.env) {
  const key = (env.CLERK_SECRET_KEY ?? "").trim();
  if (!key) return { ok: false, reason: "CLERK_SECRET_KEY (the development sign-in instance's key) is not set, so the backend journeys cannot run. This check fails instead of passing without running: add the Actions secret (docs/launch/release-checks.md)." };
  if (key.startsWith("sk_live_")) return { ok: false, reason: "CLERK_SECRET_KEY is a production key. Backend journeys use the development instance only; replace the Actions secret with the development key (sk_test_…)." };
  if (!key.startsWith("sk_test_")) return { ok: false, reason: "CLERK_SECRET_KEY is not a development key (it should start with sk_test_)." };
  return { ok: true };
}

/**
 * Whether the journeys job should start on this event, decided before it starts so that a run without its key is
 * reported as "missing configuration" (a skipped job), never as a pass. Pure, for tests.
 *
 *   ready                  the development key is offered to this run: the job runs, and fails closed on anything wrong
 *   missing_configuration  a trusted run with no key: the job does not start, and Release readiness says why
 *   untrusted              a pull request from a fork: development credentials are never offered to it
 *
 * `hasKey` is whether the secret is non-empty (the workflow passes `secrets.X != ''`, never the value).
 */
export function journeyState({ hasKey, event, headRepo, repo }) {
  const trusted = event === "push" || event === "workflow_dispatch" || event === "merge_group" || (event === "pull_request" && !!headRepo && headRepo === repo);
  if (!trusted) return "untrusted";
  return hasKey === true || hasKey === "true" ? "ready" : "missing_configuration";
}

/**
 * What one report proves. `report` is the parsed file, or undefined when the file is missing or empty.
 * Returns { ok: true } or { ok: false, reason }.
 */
export function verifyReport(kind, report, { sha, now = Date.now(), maxAgeMs = MAX_AGE_MS, minChecks = MIN_CHECKS[kind] } = {}) {
  const no = (reason) => ({ ok: false, reason: `${kind}: ${reason}` });
  if (!sha || !/^[0-9a-f]{40}$/i.test(sha)) return no("the commit under test is unknown (GITHUB_SHA).");
  if (!minChecks) return no("nothing is known of a run by this name.");
  if (report === undefined || report === null) return no("no report was written.");
  if (typeof report !== "object" || Array.isArray(report)) return no("the report is not in the expected form (an older script, or a partial write).");
  if (report.kind !== kind) return no(`the report is for "${report.kind ?? "nothing"}", not ${kind}.`);
  if ((report.sha ?? "").toLowerCase() !== sha.toLowerCase()) return no(`the report is for commit ${String(report.sha ?? "unknown").slice(0, 7)}, not ${sha.slice(0, 7)}.`);
  const at = Date.parse(report.at ?? "");
  if (!Number.isFinite(at)) return no("the report does not say when it was written.");
  if (at > now + 5 * 60_000) return no("the report is dated in the future.");
  if (now - at > maxAgeMs) return no(`the report is stale (written ${Math.round((now - at) / 60_000)} minutes ago).`);
  if (report.complete !== true) return no("the run did not finish (setup failed or it was interrupted).");
  const results = Array.isArray(report.results) ? report.results : [];
  if (results.length < minChecks) return no(`only ${results.length} of at least ${minChecks} checks ran.`);
  const failed = results.filter((row) => row?.ok !== true);
  if (failed.length) return no(`${failed.length} check(s) failed: ${failed.map((row) => row?.name ?? "unnamed").slice(0, 5).join("; ")}.`);
  return { ok: true, checks: results.length };
}

function readReport(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return "unparseable";
  }
}

/** The commit a journey script is testing: CI's own, or the checkout's. */
export function testedSha(env = process.env, git = () => null) {
  const fromCi = env.GITHUB_SHA?.trim();
  if (fromCi) return fromCi.toLowerCase();
  return git()?.trim().toLowerCase() || null;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const [command, ...paths] = process.argv.slice(2);
  if (command === "state") {
    const state = journeyState({ hasKey: process.env.HAS_CLERK_SECRET_KEY, event: process.env.GITHUB_EVENT_NAME, headRepo: process.env.HEAD_REPO, repo: process.env.GITHUB_REPOSITORY });
    const said = {
      ready: "The development sign-in key is offered to this run: backend journeys run.",
      missing_configuration: "Missing configuration: the CLERK_SECRET_KEY Actions secret (development instance, sk_test_…) is not set, so backend journeys do not run. They are reported as not run, never as passed (docs/launch/release-checks.md).",
      untrusted: "A pull request from a fork: development credentials are never offered to it, so backend journeys do not run here.",
    }[state];
    console.log(said);
    if (state === "missing_configuration") console.log(`::warning::${said}`);
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `state=${state}\n`, { flag: "a" });
  } else if (command === "preflight") {
    const result = preflight();
    if (!result.ok) {
      console.error(`::error::${result.reason}`);
      process.exit(1);
    }
    console.log("A development sign-in key is set.");
  } else if (command === "verify") {
    const sha = process.env.GITHUB_SHA?.trim();
    let bad = 0;
    for (const path of paths.length ? paths : ["journeys.json", "redesign-journeys.json", "customer-links.json"]) {
      // A report is named after what it proves. One whose name says nothing known is never enough.
      const kind = path.split("/").pop().replace(/\.json$/, "");
      const report = readReport(path);
      const result = verifyReport(kind, report === "unparseable" ? "unparseable" : report, { sha });
      if (result.ok) console.log(`${kind}: ${result.checks} checks passed on ${sha.slice(0, 7)}.`);
      else {
        bad += 1;
        console.error(`::error::${result.reason}`);
      }
    }
    process.exit(bad ? 1 : 0);
  } else {
    console.error("Usage: node scripts/journey-evidence.mjs state | preflight | verify <report.json>…");
    process.exit(2);
  }
}
