import { describe, expect, it } from "vitest";

import { JOB_PLAN_KEYS, releaseVerdict, verdictMarkdown } from "./release-checks.mjs";

const JOBS = Object.keys(JOB_PLAN_KEYS);
const plan = (overrides = {}, { mode = "full", category = "critical", skipped = {} } = {}) => ({
  result: "success",
  outputs: { category, mode, skipped: JSON.stringify(skipped), ...Object.fromEntries(Object.values(JOB_PLAN_KEYS).map((key) => [key, "true"])), ...overrides },
});
const allRan = (changes = plan()) => ({ changes, ...Object.fromEntries(JOBS.map((job) => [job, { result: "success", outputs: { ran: "true" } }])) });

describe("the aggregate check, Release checks passed", () => {
  it("passes when every job ran and passed", () => {
    expect(releaseVerdict(allRan(), { event: "push" }).ok).toBe(true);
  });

  it.each(["failure", "cancelled", "skipped"])("fails when a required job's result is %s", (result) => {
    for (const job of JOBS.filter((name) => name !== "journeys")) {
      const needs = allRan();
      needs[job] = { result, outputs: {} };
      const verdict = releaseVerdict(needs, { event: "push" });
      expect(verdict.ok, `${job} ${result}`).toBe(false);
      expect(verdict.rows.find((row) => row.job === job)?.verdict).toBe("fail");
    }
  });

  it("fails when a job is missing from the results", () => {
    const needs = allRan();
    delete needs.tests;
    expect(releaseVerdict(needs, { event: "push" }).ok).toBe(false);
  });

  it("fails when the change-scope job did not succeed", () => {
    expect(releaseVerdict(allRan({ result: "failure", outputs: {} }), { event: "pull_request" }).ok).toBe(false);
  });

  it("fails a job that succeeded without saying whether it ran its checks", () => {
    const needs = allRan();
    needs.lint = { result: "success", outputs: {} };
    expect(releaseVerdict(needs, { event: "push" }).ok).toBe(false);
  });

  it("never accepts a skipped check on a push to main or a manual run, even with a reason", () => {
    for (const event of ["push", "workflow_dispatch"]) {
      const needs = allRan(plan({ lint: "false" }, { mode: "scoped", category: "docs", skipped: { lint: "documentation only" } }));
      needs.lint = { result: "success", outputs: { ran: "false" } };
      expect(releaseVerdict(needs, { event }).ok, event).toBe(false);
    }
  });

  it("accepts a skip on a pull request only when the change-scope job planned it, with a reason", () => {
    const docs = allRan(plan(Object.fromEntries(Object.values(JOB_PLAN_KEYS).map((key) => [key, "false"])), { mode: "scoped", category: "docs", skipped: Object.fromEntries(Object.values(JOB_PLAN_KEYS).map((key) => [key, "documentation only"])) }));
    for (const job of JOBS) docs[job] = { result: "success", outputs: { ran: "false" } };
    expect(releaseVerdict(docs, { event: "pull_request" }).ok).toBe(true);

    const unplanned = allRan(plan({}, { mode: "scoped", category: "frontend" }));
    unplanned["typecheck-convex"] = { result: "success", outputs: { ran: "false" } };
    expect(releaseVerdict(unplanned, { event: "pull_request" }).ok).toBe(false);

    const noReason = allRan(plan({ typecheck_convex: "false" }, { mode: "scoped", category: "frontend" }));
    noReason["typecheck-convex"] = { result: "success", outputs: { ran: "false" } };
    expect(releaseVerdict(noReason, { event: "pull_request" }).ok).toBe(false);
  });

  it("treats journeys as information until they are required", () => {
    const needs = allRan();
    needs.journeys = { result: "success", outputs: { ran: "false" } };
    expect(releaseVerdict(needs, { event: "push" }).ok).toBe(true);
    expect(releaseVerdict(needs, { event: "push", requireJourneys: true }).ok).toBe(false);
  });

  it("writes a table naming every job", () => {
    const markdown = verdictMarkdown(releaseVerdict(allRan(), { event: "push" }));
    for (const job of ["changes", ...JOBS]) expect(markdown).toContain(`| ${job} |`);
  });
});
