import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { journeyState } from "./journey-evidence.mjs";
import { DEFAULT_REQUIRED_CHECKS } from "./release-gate.mjs";
import { JOURNEYS, MANUAL_CHECKS, readiness, REQUIRED_JOBS, summary } from "./release-readiness.mjs";

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
/** One job's block of the workflow, from its id to the next job. */
const job = (id) => {
  const start = ci.indexOf(`\n  ${id}:\n`);
  if (start < 0) return "";
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};
const needs = ({ checks = "success", build = "success", interactions = "success", state = "ready", config = "success", journeys = "success" } = {}) => ({
  checks: { result: checks, outputs: {} },
  build: { result: build, outputs: {} },
  interactions: { result: interactions, outputs: {} },
  "journeys-config": { result: config, outputs: state ? { state } : {} },
  journeys: { result: journeys, outputs: {} },
});

describe("release readiness", () => {
  it("is ready when every required job passed and the journeys ran and passed", () => {
    const result = readiness(needs());
    expect(result).toMatchObject({ ok: true, failures: [] });
    expect(result.rows.find((row) => row.name === JOURNEYS.name)).toMatchObject({ status: "success" });
  });

  it("stops on a required job that failed, was cancelled or did not run", () => {
    for (const outcome of ["failure", "cancelled", "skipped"]) {
      const result = readiness(needs({ build: outcome }));
      expect(result.ok, outcome).toBe(false);
      expect(result.failures[0]).toContain(REQUIRED_JOBS.build);
    }
    expect(readiness({}).ok).toBe(false);
  });

  it("stops when the journeys ran and failed, or were cancelled", () => {
    for (const outcome of ["failure", "cancelled"]) expect(readiness(needs({ journeys: outcome })).ok, outcome).toBe(false);
  });

  it("reports missing configuration without passing it off as a pass, and stops on it only once enforced", () => {
    const reported = readiness(needs({ state: "missing_configuration", journeys: "skipped" }));
    expect(reported.ok).toBe(true);
    const row = reported.rows.find((line) => line.name === JOURNEYS.name);
    expect(row).toMatchObject({ status: "missing_configuration", note: expect.stringMatching(/CLERK_SECRET_KEY/) });
    expect(summary(reported)).toMatch(/Missing configuration/);
    expect(summary(reported)).not.toMatch(/Backend journeys[^|]*\| ✅/);

    const enforced = readiness(needs({ state: "missing_configuration", journeys: "skipped" }), { requireJourneys: true });
    expect(enforced.ok).toBe(false);
    expect(enforced.failures.join()).toMatch(/missing configuration/);
  });

  it("does not run development credentials for a fork's pull request, and says so", () => {
    const result = readiness(needs({ state: "untrusted", journeys: "skipped" }));
    expect(result.ok).toBe(true);
    expect(result.rows.find((row) => row.name === JOURNEYS.name)?.status).toBe("untrusted");
  });

  it("stops when it cannot tell whether the journeys could run", () => {
    expect(readiness(needs({ config: "failure", state: null, journeys: "skipped" })).ok).toBe(false);
  });

  it("always lists what no machine can check", () => {
    const text = summary(readiness(needs()));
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
  it("names the required jobs as the workflow does, and the gate requires them and Release readiness", () => {
    for (const [id, name] of Object.entries(REQUIRED_JOBS)) {
      expect(job(id), id).toContain(`name: ${name}`);
      expect(DEFAULT_REQUIRED_CHECKS).toContain(name);
    }
    expect(job("readiness")).toContain("name: Release readiness");
    expect(DEFAULT_REQUIRED_CHECKS).toContain("Release readiness");
    expect(DEFAULT_REQUIRED_CHECKS).not.toContain(JOURNEYS.name);
  });

  it("starts the journeys job only when configuration says ready, and never skips its steps once started", () => {
    const journeys = job("journeys");
    expect(journeys).toContain(`name: ${JOURNEYS.name}`);
    expect(journeys).toContain("if: needs.journeys-config.outputs.state == 'ready'");
    expect(journeys).toContain("node scripts/journey-evidence.mjs preflight");
    expect(journeys).toContain("node scripts/journey-evidence.mjs verify journeys.json redesign-journeys.json");
    // No step-level condition: a step that skips itself is how the old job went green having checked nothing.
    expect(journeys.match(/^\s+- if: /gm) ?? []).toEqual(["      - if: "]);
    expect(journeys).toMatch(/- if: always\(\)\n\s+uses: actions\/upload-artifact/);
  });

  it("decides the journeys' state from whether the secret is set, never its value", () => {
    const config = job("journeys-config");
    expect(config).toContain("HAS_CLERK_SECRET_KEY: ${{ secrets.CLERK_SECRET_KEY != '' }}");
    expect(config).not.toMatch(/CLERK_SECRET_KEY: \$\{\{ secrets\.CLERK_SECRET_KEY \}\}/);
    expect(config).toContain("node scripts/journey-evidence.mjs state");
  });

  it("runs readiness after every job whatever their result, with their results and the enforcement switch", () => {
    const readinessJob = job("readiness");
    expect(readinessJob).toContain("if: always()");
    expect(readinessJob).toContain("needs: [checks, build, interactions, journeys-config, journeys]");
    expect(readinessJob).toContain("NEEDS: ${{ toJSON(needs) }}");
    expect(readinessJob).toContain("REQUIRE_BACKEND_JOURNEYS: ${{ vars.REQUIRE_BACKEND_JOURNEYS }}");
    expect(readinessJob).toContain("node scripts/release-readiness.mjs");
  });

  it("proves the unit tests ran, not just that Vitest exited", () => {
    const checks = job("checks");
    expect(checks).toContain("--reporter=json --outputFile=vitest-report.json");
    expect(checks).toContain("node scripts/test-evidence.mjs vitest-report.json");
  });
});
