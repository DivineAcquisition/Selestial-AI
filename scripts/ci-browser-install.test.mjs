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
const step = /- name: Install the browser\n\s+run: \|\n((?:\s{10}.*\n)+)/.exec(workflow)?.[1] ?? "";
const lines = step.split("\n").map((line) => line.trim()).filter(Boolean);

describe("Installing the browser in CI", () => {
  it("drops the Microsoft package source before apt runs", () => {
    const drop = lines.findIndex((line) => line.startsWith("sudo rm -f") && line.includes("microsoft-prod"));
    const install = lines.findIndex((line) => line.startsWith("timeout 120 npx playwright install --with-deps"));
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(install).toBeGreaterThan(drop);
  });

  it("goes on without the packages when they take too long, and says so", () => {
    expect(step).toMatch(/^\s*timeout 120 npx playwright install --with-deps chromium \|\| \{ echo "::warning::.+"; timeout 120 npx playwright install chromium; \}$/m);
  });

  it("is the only place the workflow installs a browser", () => {
    expect(workflow.match(/playwright install/g)).toHaveLength(step.match(/playwright install/g).length);
  });
});
