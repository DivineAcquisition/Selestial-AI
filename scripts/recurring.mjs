#!/usr/bin/env node
/**
 * Recurring's own tests, by name (docs/recurring/07-testing.md):
 *
 *   npm run test:recurring              the functions: dates, money, people, agents, random offices. No browser, no Docker
 *   npm run test:recurring:e2e          the real screens in a browser
 *   npm run test:recurring:load         a real Convex backend in a container: size, many people, collisions
 *   npm run test:recurring:restore      a backup into a second backend
 *   npm run test:recurring:provider     the payment provider's own test mode. Says what is missing and stops
 *   npm run test:recurring:verify       the functions, then the browser, and one file with what each answered
 *
 *   FUZZ_SEEDS=1,2,3                    other random offices; a failure names its seed
 *   EVIDENCE=<directory>                where the results go as JSON
 *
 * Each starts with none of this shell's keys, and the ones with a backend refuse any address that isn't this machine
 * (tests/recurring/targets.mjs). It ends with an error when anything asked for didn't hold.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { cleanEnv } from "./critical-journeys.mjs";

export const SUITES = {
  functions: ["run", "convex/recurring", "convex/memberships.test.ts", "convex/planLinks.test.ts", "convex/servicePlansFuzz.test.ts", "convex/salesPlanFuzz.test.ts", "scripts/recurring-targets.test.mjs"],
  e2e: ["run", "--config", "tests/journey/vitest.config.ts", "tests/journey/recurring.journey.ts"],
};

/** Why the provider's suite can't start, or null. A live key is refused before anything is sent. */
export function providerBlocked(env) {
  const key = env.RECURRING_STRIPE_TEST_KEY ?? "";
  if (/^(sk|rk)_live_/.test(key)) return "That is a live key. This suite only ever uses Stripe's test mode.";
  if (!/^(sk|rk)_test_/.test(key)) return "Blocked: it needs RECURRING_STRIPE_TEST_KEY, a test-mode key of a Stripe platform with Connect, and RECURRING_STRIPE_TEST_ACCOUNT, a test account connected to it. Neither exists here, so the provider's own test mode is untested.";
  if (!/^acct_/.test(env.RECURRING_STRIPE_TEST_ACCOUNT ?? "")) return "Blocked: it needs RECURRING_STRIPE_TEST_ACCOUNT, a test account connected to that key.";
  return "Blocked: the scenarios in docs/recurring/07-testing.md, \"Provider sandbox\", are to be run by hand with those keys; they aren't automated yet.";
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const asked = process.argv[2] ?? "functions";
  const env = { ...cleanEnv(process.env), RECURRING_TESTS: "1" };
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const evidence = process.env.EVIDENCE ? path.resolve(process.env.EVIDENCE) : null;
  if (evidence) mkdirSync(evidence, { recursive: true });
  const vitest = (name) => {
    const file = evidence ? path.join(evidence, `${name}.json`) : null;
    const began = Date.now();
    const { status } = spawnSync("npx", ["vitest", ...SUITES[name], "--reporter=default", ...(file ? ["--reporter=json", `--outputFile.json=${file}`] : [])], { stdio: "inherit", env });
    if (file) {
      const all = JSON.parse(readFileSync(file, "utf8"));
      const tests = all.testResults.flatMap((one) => one.assertionResults.map((test) => ({ file: path.relative(process.cwd(), one.name), name: test.fullName, result: test.status, ms: Math.round(test.duration ?? 0) })));
      writeFileSync(file, `${JSON.stringify({ suite: name, commit, at: new Date(began).toISOString(), environment: name === "e2e" ? "this checkout's screens and functions in Chromium on one machine" : "convex-test, in memory", provider: "stand-in", seeds: process.env.FUZZ_SEEDS ?? "each file's own", seconds: Math.round((Date.now() - began) / 1000), passed: all.numPassedTests, failed: all.numFailedTests, notRun: all.numPendingTests, tests }, null, 1)}\n`);
    }
    return status ?? 1;
  };
  const node = (script) => spawnSync("node", [script], { stdio: "inherit", env: { ...env, COMMIT: commit, ...(evidence ? { REPORT: path.join(evidence, `${path.basename(script, ".mjs")}.json`) } : {}) } }).status ?? 1;
  const run = { functions: () => vitest("functions"), e2e: () => vitest("e2e"), load: () => node("tests/recurring/load.mjs"), restore: () => node("tests/recurring/restore.mjs"), provider: () => { console.error(providerBlocked(process.env)); return 2; }, verify: () => vitest("functions") || vitest("e2e") }[asked];
  if (!run) {
    console.error("Usage: node scripts/recurring.mjs functions | e2e | load | restore | provider | verify");
    process.exit(2);
  }
  process.exit(run());
}
