#!/usr/bin/env node
/**
 * Proof that the unit and integration tests really ran (docs/launch/release-checks.md, "Nothing passes without
 * running").
 *
 * Vitest already fails when it finds no test file at all. It does not fail when a file is left out by a bad
 * include pattern, when a whole file is skipped (`describe.skip`, a top-level `it.only` elsewhere), or when far
 * fewer tests run than the repository holds. CI writes Vitest's JSON report and this script reads it:
 *
 *   npx vitest run --reporter=default --reporter=json --outputFile=vitest-report.json
 *   node scripts/test-evidence.mjs vitest-report.json
 *
 * CI runs the suite in shards (.github/workflows/ci.yml, `tests`); the "Every test file ran" job passes every
 * shard's report, and they are combined first (`combineReports`), so the proof covers the whole suite.
 *
 * It fails unless every test file the configuration includes was run, at least one test passed in each, the
 * total is not below the floor, and no test was focused with `.only`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

/** The suite held 5,000+ tests when this was written; a run far below that did not run what the repository holds. */
export const MIN_TESTS = 4000;
/**
 * Test files that skip every test unless the machine holds something CI never has. Each needs a reason; anything
 * else that ran no passing test fails the run. scripts/test-evidence.test.mjs checks each still exists.
 */
export const OUTSIDE_CI = {
  "convex/lib/migration/sources/instantShine/dryrun.test.ts": "reads a customer's data snapshot kept outside Git",
  "convex/lib/migration/sources/instantShine/delta.dryrun.test.ts": "compares two customer snapshots kept outside Git",
};
/** The patterns vitest.config.ts includes, kept in step by scripts/test-evidence.test.mjs. */
export const INCLUDED = [/^src\/.*\.test\.tsx?$/, /^convex\/.*\.test\.ts$/, /^scripts\/.*\.test\.mjs$/];

/** The test files the repository holds, as Vitest would include them. */
export function expectedFiles(tracked) {
  return tracked.filter((file) => INCLUDED.some((pattern) => pattern.test(file))).sort();
}

/**
 * What the report proves. `report` is Vitest's JSON report; `files` the test files the repository holds; `root`
 * the checkout, to make the report's absolute paths relative. Returns { ok: true, ... } or { ok: false, reasons }.
 */
export function verifyTests(report, files, { root = process.cwd(), minTests = MIN_TESTS } = {}) {
  if (!report || typeof report !== "object" || !Array.isArray(report.testResults)) return { ok: false, reasons: ["No Vitest report was written, so nothing shows the tests ran."] };
  const reasons = [];
  const ran = new Map();
  for (const result of report.testResults) {
    const file = path.relative(root, result.name ?? "").split(path.sep).join("/");
    const passed = (result.assertionResults ?? []).filter((row) => row.status === "passed").length;
    ran.set(file, { passed, status: result.status });
  }
  const missing = files.filter((file) => !ran.has(file));
  if (missing.length) reasons.push(`${missing.length} test file(s) in the repository did not run: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}.`);
  const empty = [...ran].filter(([file, row]) => row.passed === 0 && !(file in OUTSIDE_CI)).map(([file]) => file);
  if (empty.length) reasons.push(`${empty.length} test file(s) ran no passing test: ${empty.slice(0, 5).join(", ")}${empty.length > 5 ? "…" : ""}.`);
  const total = report.numPassedTests ?? 0;
  if (total < minTests) reasons.push(`Only ${total} tests passed; the repository's suite holds at least ${minTests}.`);
  if ((report.numFailedTests ?? 0) > 0 || report.success === false) reasons.push(`${report.numFailedTests ?? "Some"} test(s) failed.`);
  const skipped = (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0);
  if (skipped > Math.max(25, total * 0.01)) reasons.push(`${skipped} tests were skipped: more than the handful the suite keeps for machines without a browser.`);
  return reasons.length ? { ok: false, reasons } : { ok: true, files: ran.size, passed: total, skipped: report.numPendingTests ?? 0 };
}

/**
 * Combines Vitest JSON reports from several shards into one. A missing or unreadable shard report stays missing
 * (undefined), so verifyTests fails rather than proving less than the whole suite.
 */
export function combineReports(reports) {
  if (!reports.length || reports.some((report) => !report || typeof report !== "object" || !Array.isArray(report.testResults))) return undefined;
  const sum = (key) => reports.reduce((total, report) => total + (Number(report[key]) || 0), 0);
  return {
    numPassedTests: sum("numPassedTests"),
    numFailedTests: sum("numFailedTests"),
    numPendingTests: sum("numPendingTests"),
    numTodoTests: sum("numTodoTests"),
    success: reports.every((report) => report.success !== false),
    testResults: reports.flatMap((report) => report.testResults),
  };
}

/** Whether a test file in the repository focuses a test with `.only`, which silently skips every other test in that file. */
export function focusedFiles(sources) {
  return sources.filter(({ text }) => /\b(it|test|describe)\.only\s*\(/.test(text)).map(({ file }) => file);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const reportPaths = process.argv.length > 2 ? process.argv.slice(2) : ["vitest-report.json"];
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  };
  const report = reportPaths.length === 1 ? read(reportPaths[0]) : combineReports(reportPaths.map(read));
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const files = expectedFiles(tracked);
  const result = verifyTests(report, files);
  const focused = focusedFiles(files.map((file) => ({ file, text: readFileSync(file, "utf8") })));
  const reasons = [...(result.ok ? [] : result.reasons), ...(focused.length ? [`.only focuses tests in ${focused.join(", ")}: every other test in those files was skipped.`] : [])];
  if (reasons.length) {
    for (const reason of reasons) console.error(`::error::${reason}`);
    process.exit(1);
  }
  console.log(`${result.passed} tests passed across ${result.files} files (${result.skipped} skipped); every test file in the repository ran.`);
}
