#!/usr/bin/env node
/**
 * Many signed-in people at once, on a large company, against the sandbox's real Convex backend (docs/launch/capacity.md).
 *
 *   node tests/load/signed-in.mjs setup            makes the test company and its people, and fills it (once)
 *   node tests/load/signed-in.mjs pages            each page's reads, one at a time: cold and again
 *   node tests/load/signed-in.mjs crowd 10,25,50   that many people at once, reading pages and changing records
 *
 * It needs CONVEX_DEV_URL and CONVEX_DEV_DEPLOY_KEY and takes nothing else: a production key is refused here, and the
 * seeding functions refuse production themselves. Everyone is made up (`load-N@example.com`), signs in through no
 * service, and works only in the company this made. Its agents are paused first, so nothing spends money.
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

const COMPANY = "Load test (made-up data)";
const SIZE = { customers: 5_000, cleaners: 400, jobs: 20_000 };
const PEOPLE = 100;
const DAY = 86_400_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const person = (n) => ({ issuer: "https://load.selestial.test", subject: `load_${n}`, tokenIdentifier: `https://load.selestial.test|load_${n}`, email: `load-${n}@example.com`, emailVerified: true, name: `Load Person ${n}` });
const as = (n) => {
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAdminAuth(key, person(n));
  return client;
};
const admin = new ConvexHttpClient(url, { logger: false });
admin.setAdminAuth(key);

const tool = { ...process.env, CONVEX_DEPLOY_KEY: key };
const letIn = () => new Set([...execFileSync("npx", ["convex", "data", "internalAccess", "--limit", "1000", "--format", "jsonLines"], { env: tool, encoding: "utf8" }).matchAll(/"email":\s*"([^"]+)"/g)].map((match) => match[1]));

/** Rows only a console can add: who the sandbox lets in, and the test company's people. */
function append(table, rows) {
  if (!rows.length) return;
  const file = path.join(mkdtempSync(path.join(tmpdir(), "load-")), `${table}.jsonl`);
  writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n"));
  try {
    execFileSync("npx", ["convex", "import", "--append", "--table", table, "-y", file], { env: tool, stdio: ["ignore", "pipe", "inherit"] });
  } catch (error) {
    throw new Error(`Couldn't add ${table}: ${String(error.stdout ?? "").slice(0, 600)}`);
  }
}

async function companyId() {
  const mine = await as(0).query("companies:mine", {}).catch(() => []);
  return mine.find((row) => row.name === COMPANY)?.companyId ?? null;
}

async function setup() {
  if (await companyId()) return console.log("The test company is already there.");
  const now = Date.now();
  const already = letIn();
  append("internalAccess", Array.from({ length: PEOPLE }, (_, n) => ({ email: person(n).email, name: person(n).name, role: "developer", status: "active", invitedBy: "tests/load/signed-in.mjs", invitedAt: now, updatedAt: now })).filter((row) => !already.has(row.email)));
  const owner = as(0);
  const made = await owner.mutation("companies:create", { acceptTerms: (await owner.query("agreements:currentTerms", {})).documentId, name: COMPANY, timezone: "America/Chicago" });
  await owner.mutation("companies:pauseAll", { companyId: made }).catch((error) => console.log("pauseAll:", error?.data?.message ?? error.message));
  append("members", Array.from({ length: PEOPLE - 1 }, (_, i) => ({ companyId: made, userId: `load_${i + 1}`, userIssuer: person(0).issuer, email: person(i + 1).email, name: person(i + 1).name, role: i % 4 === 0 ? "manager" : "office", status: "active", createdAt: now })));
  const seed = async (fn, args) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await admin.mutation(fn, { companyId: made, ...args });
      } catch (error) {
        if (attempt >= 6) throw error;
        await pause(1_000 * (attempt + 1));
      }
    }
  };
  const places = [];
  for (let offset = 0; offset < SIZE.customers; offset += 500) places.push(...(await seed("capacitySeed:customers", { offset, count: 500 })));
  await seed("capacitySeed:cleaners", { offset: 0, count: SIZE.cleaners });
  for (let offset = 0; offset < SIZE.jobs; offset += 500) {
    const at = ((offset / 500) * 125) % places.length;
    await seed("capacitySeed:jobs", { places: places.slice(at, at + 125), offset, count: 500, from: now - 45 * DAY, days: 90 });
  }
  // The app puts clients added by other means into its directory the first time someone opens Clients.
  for (let cursor = null; ; ) {
    cursor = (await owner.mutation("clients:prepareDirectory", { companyId: made, ...(cursor ? { cursor } : {}) })).cursor;
    if (!cursor) break;
  }
  console.log(`Made ${COMPANY}: ${SIZE.customers} clients, ${SIZE.cleaners} cleaners, ${SIZE.jobs} visits, ${PEOPLE} people.`);
}

/** What each page asks for when it opens. */
const pages = (id, now) => {
  const c = { companyId: id };
  const first = { paginationOpts: { numItems: 50, cursor: null } };
  const week = { from: now, to: now + 7 * DAY };
  return {
    Home: [["overview:today", { ...c, asOf: now }], ["overview:sidebar", { ...c, asOf: now }], ["overview:week", { ...c, asOf: now }], ["overview:decisionCount", c]],
    Schedule: [["overview:schedule", { ...c, asOf: now, view: "week" }], ["overview:sidebar", { ...c, asOf: now }]],
    Dispatch: [["dispatchViews:boardPage", { ...c, ...week, ...first }], ["dispatchViews:overview", { ...c, ...week }]],
    Clients: [["clients:directory", { ...c, view: "all", ...first }], ["clients:overview", c], ["clients:needYou", { ...c, view: "all" }]],
    Cleaners: [["workforce:directory", { ...c, asOf: now }]],
    Activity: [["settings:activity", { ...c, ...first }], ["auditLog:list", { ...c, ...first }]],
  };
};

const OWNER_ONLY = new Set(["Activity"]);
const said = (error) => String(error?.data?.message ?? error?.message ?? error).split("\n")[0].slice(0, 140);
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;

async function onePage() {
  const id = await companyId();
  if (!id) throw new Error("Run setup first.");
  const owner = as(0);
  for (const [page, reads] of Object.entries(pages(id, Date.now()))) {
    for (const [fn, args] of reads) {
      const times = [];
      let bytes = 0;
      let failed = null;
      for (let i = 0; i < 3 && !failed; i += 1) {
        const started = performance.now();
        try {
          bytes = JSON.stringify(await owner.query(fn, args)).length;
          times.push(Math.round(performance.now() - started));
        } catch (error) {
          failed = said(error);
        }
      }
      console.log(`${page.padEnd(9)} ${fn.padEnd(28)} ${failed ? `FAILED ${failed}` : `${String(times[0]).padStart(5)} ms first, ${String(Math.min(...times.slice(1))).padStart(4)} ms again, ${(bytes / 1024).toFixed(0)} KB`}`);
    }
  }
}

async function crowd(sizes, seconds) {
  const id = await companyId();
  if (!id) throw new Error("Run setup first.");
  const clients = (await as(0).query("clients:directory", { companyId: id, view: "all", paginationOpts: { numItems: 50, cursor: null } })).page;
  for (const people of sizes) {
    const reads = new Map();
    const failures = new Map();
    const note = (map, name, value) => map.set(name, [...(map.get(name) ?? []), value]);
    const end = Date.now() + seconds * 1_000;
    const ask = async (what, name, run) => {
      const started = performance.now();
      try {
        await run();
        note(reads, name, performance.now() - started);
      } catch (error) {
        failures.set(`${what} ${name}: ${said(error)}`, (failures.get(`${what} ${name}: ${said(error)}`) ?? 0) + 1);
      }
    };
    await Promise.all(
      Array.from({ length: people }, async (_, n) => {
        const client = as(n);
        // People don't all press at once.
        await pause(Math.random() * 3_000);
        for (let turn = 0; Date.now() < end; turn += 1) {
          const now = Math.floor(Date.now() / 60_000) * 60_000;
          const open = Object.entries(pages(id, now)).filter(([page]) => n === 0 || !OWNER_ONLY.has(page));
          const [, asked] = open[(n + turn) % open.length];
          await Promise.all(asked.map(([fn, args]) => ask("read", fn, () => client.query(fn, args))));
          // One turn in three changes something, half of those the same few records everyone is on.
          if (turn % 3 === 2) {
            const row = clients[turn % 2 ? n % clients.length : n % 3];
            if (n % 2) await ask("write", "customers:update", () => client.mutation("customers:update", { companyId: id, customerId: row.customerId, name: `Synthetic Customer ${n}-${turn}` }));
            else await ask("write", "customers:create", () => client.mutation("customers:create", { companyId: id, name: `Synthetic Late Customer ${n}-${turn}`, kind: "home" }));
          }
          await pause(2_000 + Math.random() * 3_000);
        }
      }),
    );
    const all = [...reads.values()].flat().sort((a, b) => a - b);
    const failed = [...failures.values()].reduce((sum, n) => sum + n, 0);
    console.log(`\n${people} people for ${seconds}s: ${all.length} calls (${(all.length / seconds).toFixed(0)}/s), half within ${Math.round(at(all, 0.5))} ms, 95% within ${Math.round(at(all, 0.95))} ms, slowest ${Math.round(all.at(-1) ?? 0)} ms, ${failed} failed`);
    for (const [fn, times] of [...reads].map(([fn, times]) => [fn, times.sort((a, b) => a - b)]).sort((a, b) => at(b[1], 0.95) - at(a[1], 0.95)).slice(0, 8)) console.log(`  ${fn.padEnd(28)} ${String(times.length).padStart(4)}×  half ${String(Math.round(at(times, 0.5))).padStart(5)} ms   95% ${String(Math.round(at(times, 0.95))).padStart(5)} ms`);
    for (const [words, count] of [...failures].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`  FAILED ${count}× ${words}`);
    await pause(3_000);
  }
}

const [command, list = "10,25,50", seconds = "25"] = process.argv.slice(2);
if (command === "setup") await setup();
else if (command === "pages") await onePage();
else if (command === "crowd") await crowd(list.split(",").map(Number).filter((n) => n > 0 && n <= PEOPLE), Number(seconds));
else console.log("setup | pages | crowd 10,25,50 [seconds]");
