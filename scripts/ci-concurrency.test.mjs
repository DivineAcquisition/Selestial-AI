/**
 * CI on main must never cancel itself. The release gate (scripts/release-gate.mjs) deploys a commit only when its
 * own checks passed, so a run cancelled by the next merge stops that commit's production build. On 14 Dec 2026 that
 * refused #325 and #323. Pull requests may still replace an older run with a newer push.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const block = /^concurrency:\n((?: {2}.*\n)+)/m.exec(workflow)?.[1] ?? "";
const value = (key) => new RegExp(`^ {2}${key}: (.+)$`, "m").exec(block)?.[1].trim() ?? "";

describe("CI concurrency", () => {
  it("gives every commit on main its own group, so one run never cancels, queues behind or replaces another", () => {
    expect(block).not.toBe("");
    const group = value("group");
    expect(group).toContain("github.sha");
    expect(group).toContain("github.event_name == 'pull_request'");
    // The old shared group (one per branch) would put consecutive main commits in the same group.
    expect(group).not.toBe("ci-${{ github.ref }}");
  });

  it("cancels an older run only on a pull request", () => {
    expect(value("cancel-in-progress")).toBe("${{ github.event_name == 'pull_request' }}");
  });
});
