#!/usr/bin/env node
/**
 * Prospector's five views with many signed-in people at once, on the sandbox's real Convex backend (docs/prospector/09-release-review.md).
 *
 *   node tests/load/prospector.mjs setup <company id>             adds a hundred made-up people and 240 made-up businesses to that company (once)
 *   node tests/load/prospector.mjs crowd <company id> 25,50,100   that many people at once for a minute each, mostly looking, some saving
 *   node tests/load/prospector.mjs race <company id>              presses "Find contact" on every made-up business at the same moment, twice each,
 *                                                                 for far more than the company's credits, then adds its books up
 *
 * It needs CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY and takes nothing else: a production key is refused. The company is a test company with Prospector's
 * switches on for it. Everyone is made up (`load-N@example.com`) and every business looked up is on a `.example` domain, which the sandbox answers by
 * itself (convex/lib/presenter/prospectorSandbox.ts), so nothing is bought and nobody is contacted.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ConvexHttpClient } from "convex/browser";

const url = (process.env.CONVEX_DEV_URL ?? "").trim().replace(/\/+$/, "");
const key = (process.env.CONVEX_DEV_DEPLOY_KEY ?? "").trim();
const name = /^dev:([a-z0-9-]+)\|/.exec(key)?.[1];
if (!name || url !== `https://${name}.convex.cloud`) throw new Error("Set CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY to the sandbox's backend. A production key is never used.");

const [mode, companyId, sizes = "25,50,100"] = process.argv.slice(2);
if (!companyId) throw new Error("Name the test company: node tests/load/prospector.mjs <setup|crowd|race> <company id>");
const PEOPLE = 100;
const BUSINESSES = 240;
const MINUTE = 60_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const said = (error) => String(error?.data?.message ?? error?.message ?? error).split("\n")[0].slice(0, 120);

const person = (n) => ({ issuer: "https://load.selestial.test", subject: `load_${n}`, tokenIdentifier: `https://load.selestial.test|load_${n}`, email: `load-${n}@example.com`, emailVerified: true, name: `Load Person ${n}` });
const manages = (n) => n % 4 === 0;
const as = (n) => {
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAdminAuth(key, person(n));
  return client;
};
const admin = new ConvexHttpClient(url, { logger: false });
admin.setAdminAuth(key);
const fn = (view) => `prospectorDiscover:${view}`;
const c = { companyId };

async function setup() {
  const tool = { ...process.env, CONVEX_DEPLOY_KEY: key };
  const rows = (table) => execFileSync("npx", ["convex", "data", table, "--limit", "4000", "--format", "jsonLines"], { env: tool, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").flatMap((line) => (line.startsWith("{") ? [JSON.parse(line)] : []));
  const append = (table, add) => {
    if (!add.length) return;
    const file = path.join(mkdtempSync(path.join(tmpdir(), "prospector-")), `${table}.jsonl`);
    writeFileSync(file, add.map((row) => JSON.stringify(row)).join("\n"));
    execFileSync("npx", ["convex", "import", "--append", "--table", table, "-y", file], { env: tool, stdio: ["ignore", "pipe", "pipe"] });
  };
  const now = Date.now();
  const everyone = Array.from({ length: PEOPLE }, (_, n) => n);
  const letIn = new Set(rows("internalAccess").map((row) => row.email));
  append("internalAccess", everyone.filter((n) => !letIn.has(person(n).email)).map((n) => ({ email: person(n).email, name: person(n).name, role: "developer", status: "active", invitedBy: "tests/load/prospector.mjs", invitedAt: now, updatedAt: now })));
  const members = new Set(rows("members").filter((row) => row.companyId === companyId).map((row) => row.userId));
  append("members", everyone.filter((n) => !members.has(`load_${n}`)).map((n) => ({ companyId, userId: `load_${n}`, userIssuer: person(n).issuer, email: person(n).email, name: person(n).name, role: manages(n) ? "manager" : "office", status: "active", createdAt: now })));
  const list = Array.from({ length: BUSINESSES }, (_, i) => String(i).padStart(3, "0")).map((n) => ({ name: `Load Offices ${n} (made up)`, website: `load-offices-${n}-rockville.example`, street: `${n} Example St`, city: "Rockville", state: "MD", postalCode: "20850" }));
  const answer = await as(0).mutation("prospectorImports:importRows", { ...c, key: "load-240", fileName: "load.csv", rows: list, dryRun: false });
  console.log(`The company has ${PEOPLE} made-up people, and ${answer.kept} made-up businesses${answer.already ? " from before" : ""}.`);
}

const at = (sorted, share) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);
function report(times) {
  const all = [];
  for (const [what, list] of [...times.entries()].sort()) {
    const sorted = [...list].sort((a, b) => a - b);
    all.push(...list);
    console.log(`  ${what.padEnd(16)} ${String(list.length).padStart(5)} calls   middle ${String(at(sorted, 0.5)).padStart(5)} ms   95th ${String(at(sorted, 0.95)).padStart(5)} ms   slowest ${String(at(sorted, 1)).padStart(5)} ms`);
  }
  all.sort((a, b) => a - b);
  return { calls: all.length, middle: at(all, 0.5), high: at(all, 0.95) };
}

async function crowd(n) {
  const times = new Map();
  const refused = new Map();
  const until = Date.now() + MINUTE;
  const call = async (client, kind, view, args, label = view) => {
    const start = performance.now();
    try {
      const answer = await client[kind](fn(view), { ...c, ...args });
      times.set(label, [...(times.get(label) ?? []), performance.now() - start]);
      return answer;
    } catch (error) {
      refused.set(`${label}: ${said(error)}`, (refused.get(`${label}: ${said(error)}`) ?? 0) + 1);
      return null;
    }
  };
  const session = async (i) => {
    const me = as(i % PEOPLE);
    await pause(Math.random() * 3000);
    let page = null;
    while (Date.now() < until) {
      const dice = Math.random();
      if (!page || dice < 0.3) {
        [, page] = await Promise.all([call(me, "query", "shell", {}), call(me, "query", "businesses", {})]);
      } else if (dice < 0.45 && page.cursor) page = (await call(me, "query", "businesses", { cursor: page.cursor }, "next page")) ?? page;
      else if (dice < 0.6) await call(me, "query", "record", { id: page.rows[Math.floor(Math.random() * page.rows.length)].id });
      else if (dice < 0.7) await call(me, "query", "businesses", { search: ["dental", "school", "office", "clinic", "church"][i % 5] }, "search");
      else if (dice < 0.8) await call(me, "query", "accounts", {});
      else if (dice < 0.86) await call(me, "query", "opportunities", {});
      else if (dice < 0.92) await call(me, "query", "replies", {});
      else if (dice < 0.96) await call(me, "query", "campaigns", {});
      else if (manages(i % PEOPLE)) {
        const row = page.rows.find((one) => one.from === "directory" && !one.saved);
        const saved = row ? await call(me, "mutation", "save", { placeId: row.id }) : null;
        if (saved) await call(me, "mutation", "setSaved", { organizationId: saved.organizationId, saved: false }, "take mark off");
      }
      await pause(1000 + Math.random() * 3000);
    }
  };
  console.log(`\n${n} people at once, for a minute`);
  await Promise.all(Array.from({ length: n }, (_, i) => session(i)));
  const total = report(times);
  const errors = [...refused.values()].reduce((sum, count) => sum + count, 0);
  console.log(`  all: ${total.calls} calls, ${Math.round(total.calls / 60)} a second, middle ${total.middle} ms, 95th ${total.high} ms, ${errors} refused`);
  for (const [words, count] of refused) console.log(`    ${count} × ${words}`);
}

const books = () => admin.query("prospectorWallet:reconcile", c);

async function race() {
  const before = await as(0).query(fn("wallet"), c);
  const rows = [];
  for (const row of (await as(0).query(fn("accounts"), { ...c, view: "needs_contact", search: "Load Offices", limit: 300 })).rows) if (row.stage === "new") rows.push(row);
  console.log(`${before.available} credits for ${rows.length} businesses at 12 each: room for ${Math.floor(before.available / 12)}.`);
  const managers = Array.from({ length: PEOPLE }, (_, n) => n).filter(manages).map(as);
  const start = Date.now();
  const answers = await Promise.all(rows.flatMap((row, i) => [0, 1].map(async (press) => managers[(i + press) % managers.length].mutation(fn("findContact"), { ...c, organizationId: row.id, credits: 12, requestId: `race-${row.id}-${press}` }).then((a) => (a.created ? "started" : "already going"), said))));
  const tally = {};
  for (const answer of answers) tally[answer.replace(/\d+/g, "N")] = (tally[answer.replace(/\d+/g, "N")] ?? 0) + 1;
  console.log(`pressed ${answers.length} times in ${Date.now() - start} ms:`, JSON.stringify(tally, null, 2));
  let now = await as(0).query(fn("wallet"), c);
  for (let i = 0; i < 90 && now.held > 0; i += 1) {
    await pause(2000);
    now = await as(0).query(fn("wallet"), c);
  }
  await pause(3000);
  now = await as(0).query(fn("wallet"), c);
  const spent = before.available - now.available;
  console.log(`settled after ${Math.round((Date.now() - start) / 1000)} s: ${now.available} left, ${now.held} set aside, ${spent} spent (${spent / 12} lookups).`);
  console.log("books:", JSON.stringify(await books()));
}

if (mode === "setup") await setup();
else if (mode === "crowd") for (const n of sizes.split(",").map(Number).filter((n) => n > 0 && n <= 200)) await crowd(n);
else if (mode === "race") await race();
else throw new Error("Use: setup, crowd or race.");
