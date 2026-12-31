/**
 * The browser check installs Chromium's system packages with apt. apt refuses to refresh when any one package source
 * fails, and the runner image ships a Microsoft source the job never uses: on 14 Dec 2026 it answered 403, Chromium
 * was never installed, "Interactions in a browser" failed and the release gate refused main's 0006a81e. The step drops
 * that source before apt runs. On 30 Dec 2026 Ubuntu's own mirror took 8 minutes, and the job's time ran out: the packages
 * now get two minutes, and the browser from the cache runs on what the runner has.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const steps = [...workflow.matchAll(/- name: Install the browser\n(?:\s+if: .+\n)?\s+run: \|\n((?:\s{10}.*\n)+)/g)].map((match) => match[1]);

describe("Installing the browser in CI", () => {
  it("happens in the two jobs that open one, the same way in both", () => {
    expect(steps).toHaveLength(2);
    expect(new Set(steps).size).toBe(1);
  });

  it("happens on an Ubuntu this Playwright version supports, not whichever one GitHub calls the latest", () => {
    const jobs = workflow.split(/\n(?= {2}[\w-]+:\n)/).filter((job) => job.includes("- name: Install the browser"));
    expect(jobs).toHaveLength(2);
    for (const job of jobs) expect(job).toMatch(/^ {4}runs-on: ubuntu-24\.04/m);
  });

  it("drops the Microsoft package source before apt runs", () => {
    for (const step of steps) {
      const lines = step.split("\n").map((line) => line.trim()).filter(Boolean);
      const drop = lines.findIndex((line) => line.startsWith("sudo rm -f") && line.includes("microsoft-prod"));
      const install = lines.findIndex((line) => line.startsWith("timeout 120 npx playwright install --with-deps"));
      expect(drop).toBeGreaterThanOrEqual(0);
      expect(install).toBeGreaterThan(drop);
    }
  });

  it("goes on without the packages when they take too long, and says so", () => {
    for (const step of steps) expect(step).toMatch(/^\s*timeout 120 npx playwright install --with-deps chromium \|\| \{ echo "::warning::.+"; timeout 120 npx playwright install chromium; \}$/m);
  });

  it("happens nowhere else in the workflow", () => {
    expect(workflow.match(/playwright install/g)).toHaveLength(steps.join("").match(/playwright install/g).length);
  });
});
