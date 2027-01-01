#!/usr/bin/env node
/**
 * The restore drill (docs/operations/05-recovery-runbook.md, "Rehearsal"): proves, on this commit, that a large company's
 * backup comes back whole.
 *
 *   node tests/backend/restore-drill.mjs        Docker needed. GitHub runs it every week (.github/workflows/restore-drill.yml)
 *
 * Starts two throwaway backends on this machine, puts this commit and a large made-up company in the first, then runs
 * recovery-rehearsal.mjs: back up with files, restore into the empty second one, lock down, verify, and compare every table.
 * Nothing outside this machine is read or written, and it holds no key to anything.
 *
 *   DRILL_SIZE         clients,cleaners,visits (5000,400,20000)
 *   REHEARSAL_REPORT   where to write the result
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConvexHttpClient } from "convex/browser";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The same pinned image as the backend journeys (.github/workflows/ci.yml). */
const IMAGE = process.env.CONVEX_BACKEND_IMAGE ?? "ghcr.io/convex/convex-backend:26984c6a3edad03fda0d181642f0eb25b1107ed2";
const [customers, cleaners, visits] = (process.env.DRILL_SIZE ?? "5000,400,20000").split(",").map(Number);
const DAY = 86_400_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const started = Date.now();
const say = (words) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)} s] ${words}`);
/** Nothing of this machine's own settings reaches the tools: no deploy key, no address, no provider's key. */
const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND|NEXT_PUBLIC)/.test(name)));

const run = (command, args, env) =>
  new Promise((resolve, reject) => {
    spawn(command, args, { cwd: root, env, stdio: "inherit" }).on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.slice(0, 2).join(" ")} ended with ${code}`))));
  });

/** An empty backend with the two ports Convex uses, the second for its own pages. */
async function backend(name, port) {
  spawnSync("docker", ["rm", "-f", name]);
  const url = `http://127.0.0.1:${port}`;
  execFileSync("docker", ["run", "-d", "--name", name, "-e", "DISABLE_BEACON=true", "-p", `127.0.0.1:${port}:3210`, "-p", `127.0.0.1:${port + 1}:3211`, IMAGE], { stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; !(await fetch(`${url}/version`).then((response) => response.ok, () => false)); i += 1) {
    if (i === 90) throw new Error(`${name} did not start in 90 seconds.`);
    await pause(1000);
  }
  return { url, key: execFileSync("docker", ["exec", name, "./generate_admin_key.sh"], { encoding: "utf8" }).trim().split("\n").pop() };
}

async function fill({ url, key }) {
  const admin = new ConvexHttpClient(url, { logger: false });
  admin.setAdminAuth(key);
  const owner = new ConvexHttpClient(url, { logger: false });
  owner.setAdminAuth(key, { issuer: "https://drill.selestial.test", subject: "drill_owner", tokenIdentifier: "https://drill.selestial.test|drill_owner", email: "owner@example.com", emailVerified: true, name: "Drill Owner" });
  /** A new backend limits what is written a second, and may still be writing its indexes. */
  const patiently = async (client, name, args) => {
    for (let tries = 0; ; tries += 1) {
      try {
        return await client.mutation(name, args);
      } catch (error) {
        if (error?.data !== undefined || tries >= 20) throw error;
        await pause(2000);
      }
    }
  };
  const acceptTerms = (await owner.query("agreements:currentTerms", {})).documentId;
  const companyId = await patiently(owner, "companies:create", { acceptTerms, name: "Drill Cleaning", timezone: "America/Chicago" });
  const places = [];
  for (let offset = 0; offset < customers; offset += 500) places.push(...(await patiently(admin, "capacitySeed:customers", { companyId, offset, count: Math.min(500, customers - offset) })));
  await patiently(admin, "capacitySeed:cleaners", { companyId, offset: 0, count: cleaners });
  for (let offset = 0; offset < visits; offset += 500) {
    const at = ((offset / 500) * 125) % places.length;
    await patiently(admin, "capacitySeed:jobs", { companyId, places: places.slice(at, at + 125), offset, count: Math.min(500, visits - offset), from: Date.now() - 45 * DAY, days: 90 });
  }
}

try {
  const [source, target] = await Promise.all([backend("selestial-drill-source", 3310), backend("selestial-drill-copy", 3320)]);
  say("Two empty backends are up.");
  const tools = { ...bare, CONVEX_SELF_HOSTED_URL: source.url, CONVEX_SELF_HOSTED_ADMIN_KEY: source.key };
  await run("npx", ["convex", "env", "set", "CLERK_JWT_ISSUER_DOMAIN", "none"], tools);
  await run("npx", ["convex", "deploy", "--yes", "--codegen", "disable", "--typecheck", "disable"], tools);
  say("This commit is in the first.");
  await fill(source);
  say(`A company is in it: ${customers} clients, ${cleaners} cleaners, ${visits} visits.`);
  await run("node", ["tests/backend/recovery-rehearsal.mjs"], { ...bare, SOURCE_URL: source.url, SOURCE_ADMIN_KEY: source.key, TARGET_URL: target.url, TARGET_ADMIN_KEY: target.key });
  say("The backup came back whole.");
} finally {
  for (const name of ["selestial-drill-source", "selestial-drill-copy"]) spawnSync("docker", ["rm", "-f", name]);
}
