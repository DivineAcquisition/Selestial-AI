import { existsSync, readFileSync as read } from "node:fs";

import { describe, expect, it } from "vitest";

import { combineReports, expectedFiles, focusedFiles, INCLUDED, MIN_TESTS, OUTSIDE_CI, verifyTests } from "./test-evidence.mjs";

const ROOT = "/repo";
const files = ["convex/a.test.ts", "src/b.test.tsx", "scripts/c.test.mjs"];
const passing = (n) => Array.from({ length: n }, () => ({ status: "passed" }));
const report = (overrides = {}, perFile = {}) => ({
  success: true,
  numPassedTests: MIN_TESTS,
  numFailedTests: 0,
  numPendingTests: 0,
  numTodoTests: 0,
  testResults: files.map((file) => ({ name: `${ROOT}/${file}`, status: "passed", assertionResults: perFile[file] ?? passing(3) })),
  ...overrides,
});
const verify = (value, list = files) => verifyTests(value, list, { root: ROOT });

describe("test evidence", () => {
  it("passes when every test file ran and the total is not short", () => {
    expect(verify(report())).toMatchObject({ ok: true, files: 3, passed: MIN_TESTS });
  });

  it("combines the shards' reports, so the proof covers the whole suite", () => {
    const shard = (names, passed) => ({ ...report({ numPassedTests: passed }), testResults: report().testResults.filter((row) => names.some((name) => row.name.endsWith(name))) });
    const combined = combineReports([shard(["a.test.ts"], MIN_TESTS / 2), shard(["b.test.tsx", "c.test.mjs"], MIN_TESTS / 2)]);
    expect(verify(combined)).toMatchObject({ ok: true, files: 3, passed: MIN_TESTS });
    // One shard's report alone proves less than the suite: files missing, total short.
    expect(verify(shard(["a.test.ts"], MIN_TESTS / 2)).ok).toBe(false);
    // A missing or unreadable shard report is no report at all, never "the other shards were enough".
    expect(combineReports([shard(["a.test.ts"], 1), undefined])).toBeUndefined();
    expect(combineReports([])).toBeUndefined();
    expect(combineReports([shard(["a.test.ts"], 1), { ...shard(["b.test.tsx"], 1), success: false, numFailedTests: 2 }])).toMatchObject({ success: false, numFailedTests: 2 });
  });

  it("fails without a report", () => {
    for (const value of [undefined, null, {}, { testResults: "no" }]) expect(verify(value).ok).toBe(false);
  });

  it("fails when a test file in the repository did not run", () => {
    const result = verify(report(), [...files, "convex/left-out.test.ts"]);
    expect(result).toMatchObject({ ok: false, reasons: [expect.stringMatching(/1 test file\(s\) in the repository did not run: convex\/left-out\.test\.ts/)] });
  });

  it("fails when a file ran no passing test (all skipped)", () => {
    const result = verify(report({}, { "src/b.test.tsx": [{ status: "skipped" }, { status: "skipped" }] }));
    expect(result.ok).toBe(false);
    expect(result.reasons.join()).toMatch(/src\/b\.test\.tsx/);
  });

  it("fails when far fewer tests passed than the suite holds, or any failed", () => {
    expect(verify(report({ numPassedTests: 12 })).reasons.join()).toMatch(/Only 12 tests passed/);
    expect(verify(report({ numFailedTests: 1, success: false })).ok).toBe(false);
  });

  it("allows the handful of skips the suite keeps, not a large share", () => {
    expect(verify(report({ numPendingTests: 2 })).ok).toBe(true);
    expect(verify(report({ numPendingTests: 500 })).ok).toBe(false);
  });

  it("lets only the named outside-CI files run no test, and each still skips for want of what CI lacks", () => {
    const file = Object.keys(OUTSIDE_CI)[0];
    const list = [...files, file];
    const withOutside = report({ testResults: [...report().testResults, { name: `${ROOT}/${file}`, status: "passed", assertionResults: [{ status: "skipped" }] }] });
    expect(verify(withOutside, list).ok).toBe(true);
    for (const [path, reason] of Object.entries(OUTSIDE_CI)) {
      expect(existsSync(new URL(`../${path}`, import.meta.url)), path).toBe(true);
      expect(read(new URL(`../${path}`, import.meta.url), "utf8"), path).toMatch(/describe\.skipIf\(/);
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it("finds a focused test", () => {
    // Joined at run time: written out whole, these samples would make this file look focused to the check it tests.
    const focus = (name, rest) => [name, `only${rest}`].join(".");
    expect(focusedFiles([{ file: "a", text: focus("it", "('x', () => {})") }, { file: "b", text: focus("describe", " (") }, { file: "c", text: "it('only works', () => {})" }])).toEqual(["a", "b"]);
  });

  it("does not count this file's own samples as a focused test", () => {
    expect(focusedFiles([{ file: "scripts/test-evidence.test.mjs", text: read(new URL(import.meta.url), "utf8") }])).toEqual([]);
  });

  it("selects the files Vitest includes", () => {
    expect(expectedFiles(["convex/x.test.ts", "convex/x.ts", "src/y.test.tsx", "tests/harness.ts", "scripts/z.test.mjs", "docs/a.md"])).toEqual(["convex/x.test.ts", "scripts/z.test.mjs", "src/y.test.tsx"]);
  });

  it("keeps its patterns in step with vitest.config.ts", () => {
    const config = read(new URL("../vitest.config.ts", import.meta.url), "utf8");
    const include = /include:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? "";
    const globs = [...include.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(globs).toEqual(["src/**/*.test.ts", "src/**/*.test.tsx", "convex/**/*.test.ts", "scripts/**/*.test.mjs"]);
    expect(INCLUDED).toHaveLength(3);
  });
});
