/** Every CI job tries its download again when the first try freezes (.github/workflows/ci.yml). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}[a-z_-]+:\n)/).slice(1);

describe("CI downloads", () => {
  it("are stopped when they freeze, and tried once more with the same settings", () => {
    expect(jobs.length).toBeGreaterThan(5);
    for (const job of jobs) {
      const steps = job.split(/\n(?= {6}- )/).filter((step) => step.includes("uses: actions/checkout@"));
      if (!steps.length) continue;
      const name = job.trim().split(":")[0];
      expect(steps.length, name).toBe(2);
      const [first, again] = steps;
      expect(first, name).toMatch(/- id: checkout\n/);
      expect(first, name).toMatch(/timeout-minutes: 3\n\s+continue-on-error: true/);
      expect(again, name).toContain("if: steps.checkout.outcome != 'success'");
      expect(again, name).not.toContain("continue-on-error");
      const settings = (step) => /\n\s+with:\n((?:\s{10}.*\n?)+)/.exec(`${step}\n`)?.[1].trim() ?? "";
      expect(settings(again), name).toBe(settings(first));
    }
  });
});
