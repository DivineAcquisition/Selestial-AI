#!/usr/bin/env node
/**
 * Scans exported app bundles (npm run bundle:ios / bundle:android, written to dist/) for anything that must never
 * ship in the client: backend sources, Node-only or Next.js modules, server SDKs, and secret-looking values. A match
 * fails the run and names the file and the rule, never the matched value.
 *
 *   node scripts/check-bundle.mjs [dir ...]   (default: dist/ios dist/android)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RULES = [
  // This repository's backend code. The app reaches Convex only through api references (anyApi) and generated types;
  // the convex npm package's own builders (internalMutationGeneric and so on) are public library code, not ours.
  ["backend source", /convex\/lib\/|seedRefusal|MOBILE_DEV_SEED|CLERK_JWT_ISSUER_DOMAIN|ctx\.db\.(insert|patch|replace|delete)\(/],
  ["Convex deploy key name", /CONVEX_(PROD_)?DEPLOY_KEY/],
  ["Node-only module", /require\(["'](node:)?(fs|child_process|net|tls|crypto|worker_threads)["']\)/],
  ["Next.js module", /node_modules\/next\/|next\/navigation|next\/server|@clerk\/nextjs/],
  ["server SDK", /node_modules\/(stripe|openai|@anthropic-ai|resend|twilio)\//],
  // Secret-looking values. Publishable keys (pk_test_) are public by design and allowed.
  ["Stripe secret or restricted key", /\b(sk|rk)_(live|test)_[0-9a-zA-Z]{10,}/],
  ["Clerk secret key", /\bsk_(live|test)_[0-9a-zA-Z]{20,}/],
  ["model provider key", /\bsk-(ant-|proj-)?[0-9a-zA-Z_-]{20,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Clerk production key", /\bpk_live_[0-9a-zA-Z]+/],
  // A production address as a target. src/lib/env.ts lists the production host names only to refuse them.
  ["production backend address", /https:\/\/(stoic-gazelle-731\.convex\.(cloud|site)|(api|app)\.selestial\.io)/],
];

const SCANNED = /\.(js|hbc|map|json)$/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (SCANNED.test(name)) yield path;
  }
}

const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ["dist/ios", "dist/android"];
let scanned = 0;
const problems = [];
for (const dir of dirs) {
  let exists = false;
  try {
    exists = statSync(dir).isDirectory();
  } catch {
    exists = false;
  }
  if (!exists) {
    problems.push(`${dir}: not found. Run npm run bundle:ios and npm run bundle:android first.`);
    continue;
  }
  for (const file of files(dir)) {
    scanned += 1;
    // latin1 keeps every byte, so strings inside Hermes bytecode are matched too.
    const text = readFileSync(file).toString("latin1");
    for (const [rule, pattern] of RULES) if (pattern.test(text)) problems.push(`${relative(process.cwd(), file)}: ${rule}`);
  }
}

if (problems.length) {
  process.stderr.write(`Bundle check failed (${scanned} files scanned):\n${problems.map((p) => `  - ${p}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`Bundle check passed: ${scanned} files in ${dirs.join(", ")}; no backend code, server modules or secrets found.\n`);
