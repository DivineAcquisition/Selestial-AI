import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { journeyState } from "./journey-evidence.mjs";
import { AGGREGATE_CHECK, DEFAULT_REQUIRED_CHECKS } from "./release-gate.mjs";
import { FIRST_DAY, JOURNEYS, KEYED_JOBS, MANUAL_CHECKS, PLAN_KEYS, readiness, REQUIRED_JOBS, summary } from "./release-readiness.mjs";

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
/** One job's block of the workflow, from its id to the next job. */
const job = (id) => {
  const start = ci.indexOf(`\n  ${id}:\n`);
  if (start < 0) return "";
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};
const JOB_IDS = Object.keys(PLAN_KEYS);
/** The change-scope job's outputs: a full run unless told otherwise. */
const scope = ({ mode = "full", category = "critical", plan = {}, skipped = {} } = {}) => ({
  result: "success",
  outputs: { category, mode, skipped: JSON.stringify(skipped), ...Object.fromEntries(Object.values(PLAN_KEYS).map((key) => [key, "true"])), ...plan },
});
const needs = ({ changes = scope(), jobs = {}, state = "ready", config = "success", journeys = "success", firstDay = journeys } = {}) => ({
  changes,
  ...Object.fromEntries(JOB_IDS.map((id) => [id, { result: "success", outputs: { ran: "true" } }])),
  ...jobs,
  "journeys-config": { result: config, outputs: state ? { state } : {} },
  journeys: { result: journeys, outputs: {} },
  "first-day": { result: firstDay, outputs: {} },
});
const docsOnly = () => {
  const plan = Object.fromEntries(Object.values(PLAN_KEYS).map((key) => [key, "false"]));
  const skipped = Object.fromEntries(Object.values(PLAN_KEYS).map((key) => [key, "documentation only"]));
  return needs({ changes: scope({ mode: "scoped", category: "docs", plan, skipped }), jobs: Object.fromEntries(JOB_IDS.map((id) => [id, { result: "success", outputs: { ran: "false" } }])) });
};

describe("release readiness", () => {
  it("is ready when every required job ran and passed and the journeys ran and passed", () => {
    const result = readiness(needs(), { event: "push" });
    expect(result).toMatchObject({ ok: true, failures: [] });
    for (const { name } of KEYED_JOBS) expect(result.rows.find((row) => row.name === name), name).toMatchObject({ status: "success" });
  });

  it("stops on a required job that failed, was cancelled, was skipped or did not report", () => {
    for (const id of Object.keys(REQUIRED_JOBS)) {
      for (const outcome of ["failure", "cancelled", "skipped"]) {
        const result = readiness(needs({ jobs: { [id]: { result: outcome, outputs: {} } }, ...(id === "changes" ? { changes: { result: outcome, outputs: {} } } : {}) }), { event: "push" });
        expect(result.ok, `${id} ${outcome}`).toBe(false);
        expect(result.failures.join(), id).toContain(REQUIRED_JOBS[id]);
      }
    }
    expect(readiness({}, { event: "push" }).ok).toBe(false);
  });

  it("stops on a job that succeeded without saying whether it ran its checks", () => {
    expect(readiness(needs({ jobs: { lint: { result: "success", outputs: {} } } }), { event: "push" }).ok).toBe(false);
  });

  it("never accepts a skipped check on a push to main or a manual run, even with a planned reason", () => {
    for (const event of ["push", "workflow_dispatch"]) expect(readiness(docsOnly(), { event }).ok, event).toBe(false);
  });

  it("accepts a skip on a pull request only when the change-scope job planned it, with a reason", () => {
    const docs = readiness(docsOnly(), { event: "pull_request" });
    expect(docs.ok).toBe(true);
    expect(docs.rows.find((row) => row.name === REQUIRED_JOBS.lint)).toMatchObject({ status: "not_needed", note: "documentation only" });
    expect(summary(docs)).toMatch(/Not needed for this change/);

    const notRun = { "typecheck-convex": { result: "success", outputs: { ran: "false" } } };
    const unplanned = needs({ changes: scope({ mode: "scoped", category: "frontend" }), jobs: notRun });
    expect(readiness(unplanned, { event: "pull_request" }).ok).toBe(false);
    const noReason = needs({ changes: scope({ mode: "scoped", category: "frontend", plan: { typecheck_convex: "false" } }), jobs: notRun });
    expect(readiness(noReason, { event: "pull_request" }).ok).toBe(false);
    const planned = needs({ changes: scope({ mode: "scoped", category: "frontend", plan: { typecheck_convex: "false" }, skipped: { typecheck_convex: "frontend only" } }), jobs: notRun });
    expect(readiness(planned, { event: "pull_request" }).ok).toBe(true);
  });

  it("stops when the journeys ran and failed, or were cancelled", () => {
    for (const outcome of ["failure", "cancelled"]) expect(readiness(needs({ journeys: outcome }), { event: "push" }).ok, outcome).toBe(false);
  });

  it("stops when a new owner's first day broke, was cancelled or never reported, whatever the backend journeys did", () => {
    for (const outcome of ["failure", "cancelled", "skipped"]) {
      const result = readiness(needs({ firstDay: outcome }), { event: "pull_request" });
      expect(result.ok, outcome).toBe(false);
      expect(result.failures, outcome).toEqual([expect.stringContaining(FIRST_DAY.name)]);
    }
  });

  it("reports missing configuration without passing it off as a pass, and stops on it only once enforced", () => {
    const reported = readiness(needs({ state: "missing_configuration", journeys: "skipped" }), { event: "push" });
    expect(reported.ok).toBe(true);
    const row = reported.rows.find((line) => line.name === JOURNEYS.name);
    expect(row).toMatchObject({ status: "missing_configuration", note: expect.stringMatching(/CLERK_SECRET_KEY/) });
    expect(summary(reported)).toMatch(/Missing configuration/);
    expect(summary(reported)).not.toMatch(/Backend journeys[^|]*\| ✅/);

    const enforced = readiness(needs({ state: "missing_configuration", journeys: "skipped" }), { event: "push", requireJourneys: true });
    expect(enforced.ok).toBe(false);
    expect(enforced.failures.join()).toMatch(/missing configuration/);
  });

  it("does not run development credentials for a fork's pull request, and says so", () => {
    const result = readiness(needs({ state: "untrusted", journeys: "skipped" }), { event: "pull_request" });
    expect(result.ok).toBe(true);
    expect(result.rows.find((row) => row.name === JOURNEYS.name)?.status).toBe("untrusted");
  });

  it("stops when it cannot tell whether the journeys could run", () => {
    expect(readiness(needs({ config: "failure", state: null, journeys: "skipped" }), { event: "push" }).ok).toBe(false);
  });

  it("always lists what no machine can check", () => {
    const text = summary(readiness(needs(), { event: "push" }));
    for (const [name] of MANUAL_CHECKS) expect(text).toContain(name);
    expect(text).toMatch(/Pending manual verification/);
  });
});

describe("journey state", () => {
  const repo = "owner/app";
  it("runs only for a trusted event with the key", () => {
    expect(journeyState({ hasKey: "true", event: "push", repo })).toBe("ready");
    expect(journeyState({ hasKey: "true", event: "pull_request", headRepo: repo, repo })).toBe("ready");
    expect(journeyState({ hasKey: "false", event: "pull_request", headRepo: repo, repo })).toBe("missing_configuration");
    expect(journeyState({ hasKey: "", event: "push", repo })).toBe("missing_configuration");
  });

  it("never offers development credentials to a fork's pull request, key or not", () => {
    expect(journeyState({ hasKey: "true", event: "pull_request", headRepo: "someone/fork", repo })).toBe("untrusted");
    expect(journeyState({ hasKey: "true", event: "pull_request_target", headRepo: repo, repo })).toBe("untrusted");
    expect(journeyState({ hasKey: "true", event: "pull_request", headRepo: "", repo })).toBe("untrusted");
  });
});

describe("the workflow and the gate agree", () => {
  it("names the required jobs as the workflow does, and the gate requires only the aggregate", () => {
    for (const [id, name] of Object.entries(REQUIRED_JOBS)) {
      if (id === "tests") expect(job(id)).toContain("name: Tests (${{ matrix.shard }}/8)");
      else if (id === "browser-journeys") expect(job(id)).toContain("name: Browser journeys (${{ matrix.suite }}, ${{ matrix.shard }})");
      else expect(job(id), id).toContain(`name: ${name}`);
    }
    expect(job("readiness")).toContain(`name: \${{ github.event_name == 'pull_request' && 'Pull request readiness' || '${AGGREGATE_CHECK}' }}`);
    expect(DEFAULT_REQUIRED_CHECKS).toEqual(["Release readiness"]);
    for (const { name } of KEYED_JOBS) expect(DEFAULT_REQUIRED_CHECKS).not.toContain(name);
  });

  it("starts the journeys job only when configuration says ready, and never skips its steps once started", () => {
    const journeys = job("journeys");
    expect(journeys).toContain(`name: ${JOURNEYS.name}`);
    expect(journeys).toContain("if: needs.journeys-config.outputs.state == 'ready'");
    expect(journeys).toContain("node scripts/journey-evidence.mjs preflight");
    expect(journeys).toContain("node scripts/journey-evidence.mjs verify journeys.json redesign-journeys.json customer-links.json");
    // No step-level condition: a step that skips itself is how the old job went green having checked nothing.
    expect(journeys.match(/^\s+- if: /gm) ?? []).toEqual(["      - if: "]);
    expect(journeys).toMatch(/- if: always\(\)\n\s+uses: actions\/upload-artifact/);
  });

  it("goes through a new owner's first day by the same rules, on the same pinned backend", () => {
    const day = job("first-day");
    expect(day).toContain(`name: "${FIRST_DAY.name}"`);
    expect(day).toContain("if: needs.journeys-config.outputs.state == 'ready'");
    expect(day).toContain("node scripts/journey-evidence.mjs preflight");
    expect(day).toContain("node scripts/sign-in-parity.mjs");
    expect(day).toContain("FIRST_DAY_REPORT=first-day.json node tests/trial-owner/stack.mjs");
    expect(day).toContain("node scripts/journey-evidence.mjs verify first-day.json");
    // A run by link leaves signing up out, so CI must never be given one.
    expect(ci).not.toMatch(/STACK_SIGN_IN_LINK|STACK_PUBLISHABLE_KEY|STACK_BUILT/);
    expect(day.match(/^\s+- if: /gm) ?? []).toEqual(["      - if: "]);
    const image = (text) => /CONVEX_BACKEND_IMAGE: (\S+)/.exec(text)?.[1];
    expect(image(day)).toBe(image(job("journeys")));
  });

  it("decides the journeys' state from whether the secret is set, never its value", () => {
    const config = job("journeys-config");
    expect(config).toContain("HAS_CLERK_SECRET_KEY: ${{ secrets.CLERK_SECRET_KEY != '' }}");
    expect(config).not.toMatch(/CLERK_SECRET_KEY: \$\{\{ secrets\.CLERK_SECRET_KEY \}\}/);
    expect(config).toContain("node scripts/journey-evidence.mjs state");
  });

  it("runs readiness after every job whatever their result, with their results, the event and the enforcement switch", () => {
    const readinessJob = job("readiness");
    expect(readinessJob).toContain("if: always()");
    expect(readinessJob).toContain(`needs: [${Object.keys(REQUIRED_JOBS).join(", ")}, journeys-config, journeys, first-day]`);
    expect(readinessJob).toContain("NEEDS: ${{ toJSON(needs) }}");
    expect(readinessJob).toContain("EVENT_NAME: ${{ github.event_name }}");
    expect(readinessJob).toContain("REQUIRE_BACKEND_JOURNEYS: ${{ vars.REQUIRE_BACKEND_JOURNEYS }}");
    expect(readinessJob).toContain("node scripts/release-readiness.mjs");
  });

  it("proves the unit tests ran, not just that Vitest exited: every shard's report, checked together", () => {
    expect(job("tests")).toContain("--reporter=json --outputFile=vitest-report-${{ matrix.shard }}.json");
    expect(job("tests")).toContain("name: vitest-report-${{ matrix.shard }}");
    const evidence = job("test-evidence");
    expect(evidence).toContain("needs: tests");
    expect(evidence).toContain("node scripts/test-evidence.mjs vitest-report-1.json vitest-report-2.json vitest-report-3.json vitest-report-4.json vitest-report-5.json vitest-report-6.json vitest-report-7.json vitest-report-8.json");
  });

  it("scopes each required job itself and reports whether it ran", () => {
    for (const [id, key] of Object.entries(PLAN_KEYS)) {
      expect(job(id), id).toContain(`job: ${key}`);
      expect(job(id), id).toContain("ran: ${{ steps.scope.outputs.run }}");
    }
  });
});
