#!/usr/bin/env node
/**
 * The local critical journeys, in one command (docs/reliability/44-stress-pass.md):
 *
 *   npm run test:critical              one company from sign-up to its reports, My Work, then every browser journey
 *   npm run test:critical -- --quick   the server part only: no browser and no build
 *   npm run test:critical -- --stress  crowds and random walks on the booking pages as well
 *
 * Everything runs on this machine with stand-ins for Stripe, Square, Autumn, texts and email. So that nothing can reach a
 * real account or deploy whatever this shell holds, the suites are started with none of its keys.
 */
import { spawnSync } from "node:child_process";

/** Settings that name an account, a deployment or a secret. A suite sets its own made-up ones. */
const HELD_BACK = /^(?:CONVEX|VERCEL|CLERK|NEXT_PUBLIC|STRIPE|SQUARE|AUTUMN|TELNYX|RESEND|OPENROUTER|ANTHROPIC|GOOGLE|META|GH|GITHUB|AWS|QUO|CAL|HIGHLEVEL|GHL|JOBBER|QUICKBOOKS|MAILBOX|ACTION_LINK)_|_(?:SECRET|TOKEN|KEY|PASSWORD)(?:_|$)|_(?:SECRET|TOKEN|KEY)S?$/i;

/** This shell's settings without any of those. */
export function cleanEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !HELD_BACK.test(name)));
}

/** What runs, in order. One at a time: the browser suites share a build directory and ports. */
export function plan(args) {
  const server = { name: "One company from sign-up to its reports, and a cleaner's day", args: ["convex/reliabilityBusinessJourney.test.ts", "convex/reliabilityMyWork.test.ts"] };
  const browser = [
    { name: "Owner journeys in a browser (first trial, setup, purchase, going live, resilience)", args: ["--config", "tests/journey/vitest.config.ts"] },
    { name: "A customer booking and paying in a browser", args: ["--config", "tests/booking/vitest.config.ts"] },
  ];
  const stress = { name: "Crowds, random walks and bad connections on the booking pages", args: ["--config", "tests/stress/vitest.config.ts"] };
  return [server, ...(args.includes("--quick") ? [] : browser), ...(args.includes("--stress") ? [stress] : [])];
}

/** What was asked for that this command doesn't know. It runs nothing then: these suites take many minutes. */
export const unknownOptions = (args) => args.filter((arg) => !["--quick", "--stress"].includes(arg));

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  if (unknownOptions(process.argv.slice(2)).length) {
    console.error("Usage: npm run test:critical [-- --quick | --stress]\n--quick leaves out the browser journeys. --stress adds the stress suite.");
    process.exit(2);
  }
  const results = plan(process.argv.slice(2)).map((suite) => {
    console.log(`\n== ${suite.name}`);
    const started = Date.now();
    const { status } = spawnSync("npx", ["vitest", "run", ...suite.args], { stdio: "inherit", env: cleanEnv(process.env) });
    return { ...suite, passed: status === 0, seconds: Math.round((Date.now() - started) / 1000) };
  });
  console.log("");
  for (const row of results) console.log(`${row.passed ? "Passed" : "FAILED"}  ${row.name} (${row.seconds}s)`);
  // One suite failing never hides the ones after it, and never ends green.
  process.exit(results.every((row) => row.passed) ? 0 : 1);
}
