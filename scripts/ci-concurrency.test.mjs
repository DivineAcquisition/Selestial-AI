/**
 * CI on main must never cancel a run that has started. The release gate (scripts/release-gate.mjs) deploys a commit only
 * when its own checks passed, so a run cancelled half way stops that commit's production build: on 14 Dec 2026 that
 * refused #325 and #323. Nor may every merge get a run of its own: on 28 Dec 2026 ten were in line, and nothing was
 * released for over an hour. One run at a time, with the newest merge next, does both. Pull requests may still replace an
 * older run with a newer push.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const block = /^concurrency:\n((?: {2}.*\n)+)/m.exec(workflow)?.[1] ?? "";
const value = (key) => new RegExp(`^ {2}${key}: (.+)$`, "m").exec(block)?.[1].trim() ?? "";

describe("CI concurrency", () => {
  it("runs main one commit at a time, apart from pull requests and runs started by hand", () => {
    expect(value("group")).toBe("${{ github.event_name == 'pull_request' && format('ci-pr-{0}', github.ref) || github.event_name == 'push' && 'ci-main' || format('ci-manual-{0}', github.run_id) }}");
  });

  it("cancels a run that has started only on a pull request", () => {
    expect(value("cancel-in-progress")).toBe("${{ github.event_name == 'pull_request' }}");
  });
});
