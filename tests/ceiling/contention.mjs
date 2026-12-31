#!/usr/bin/env node
/**
 * Whether the monthly AI ceiling holds when many workers ask at once, on a REAL Convex backend (docs/economics/11-ai-ceiling.md).
 * The unit tests can't show this: convex-test runs one transaction at a time.
 *
 *   CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210 CONVEX_SELF_HOSTED_ADMIN_KEY=… node tests/ceiling/contention.mjs [scenario …]
 *
 * It needs a throwaway backend on this machine with this code deployed. The provider is a stand-in on this machine that
 * keeps its own bill, so what was really "sent" is counted apart from what the ledger says. Companies are made up.
 *
 *   last-dollar  $0.10 is left under the limit; 100 different calls of up to $0.03 arrive together: at most three may go
 *   duplicates   the same piece of work asked for by many workers at once is sent once
 *   boundary     exactly the room left is allowed; one millionth more is not
 *   everyday     25 companies with two calls each in the air: what the ledger adds to a call when nothing is unusual
 *   tenants      25 companies, 100 jobs each at once, with failures and lost answers mixed in
 */
import { fork } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConvexHttpClient } from "convex/browser";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const CONVEX_URL = process.env.CONVEX_SELF_HOSTED_URL ?? "";
const ADMIN_KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ?? "";
if (!CONVEX_URL || !ADMIN_KEY || new URL(CONVEX_URL).hostname !== "127.0.0.1") throw new Error("A throwaway backend on this machine only.");
const LIMIT = Number(process.env.CEILING_LIMIT_MICROS ?? 45_000_000);
const WORKERS = Number(process.env.CEILING_WORKERS ?? 4);

const db = new ConvexHttpClient(CONVEX_URL, { logger: false });
db.setAdminAuth(ADMIN_KEY);
const call = (name, args) => db.function(name, undefined, args);

// ── A stand-in provider with its own bill ────────────────────────────────────────────────────────
const bill = { sends: new Map(), byOwner: new Map(), unmarked: 0, /** Every request that arrived, billed or not, by the permission it carried. */ arrived: [] };
let trouble = () => "ok";
const provider = createServer((request, response) => {
  let text = "";
  request.on("data", (chunk) => (text += chunk));
  request.on("end", () => {
    const body = JSON.parse(text || "{}");
    const attempt = body.attempt ?? request.headers["x-attempt"] ?? "none";
    const owner = body.owner ?? request.headers["x-owner"];
    bill.arrived.push(attempt);
    const answer = (status, value) => (response.writeHead(status, { "content-type": "application/json", "request-id": `req_${attempt}` }), response.end(JSON.stringify(value)));
    const charge = (micros) => {
      if (attempt === "none") bill.unmarked += 1;
      bill.sends.set(attempt, (bill.sends.get(attempt) ?? 0) + 1);
      bill.byOwner.set(owner, (bill.byOwner.get(owner) ?? 0) + micros);
    };
    if (request.url === "/quoted") {
      charge(body.micros);
      return setTimeout(() => answer(200, { micros: body.micros }), 50 + Math.random() * 100);
    }
    const kind = trouble();
    if (kind === "busy") return answer(429, { type: "error", error: { type: "rate_limit_error", message: "busy" } });
    const usage = { input_tokens: 20, output_tokens: Math.floor(Math.random() * body.max_tokens), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    charge(usage.input_tokens * 2 + usage.output_tokens * 10);
    // Billed, and then the answer is lost, broken, or late: the ledger must not take any of these for free.
    if (kind === "error") return answer(500, { type: "error", error: { type: "api_error", message: "x" } });
    if (kind === "lost") return request.socket.destroy();
    if (kind === "silent") return answer(200, { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: "end_turn" });
    setTimeout(() => answer(200, { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage }), 20 + Math.random() * 60);
  });
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
const PROVIDER = `http://127.0.0.1:${provider.address().port}`;

const bundle = path.join(mkdtempSync(path.join(os.tmpdir(), "ceiling-")), "worker.cjs");
await build({ entryPoints: [path.join(here, "worker.ts")], bundle: true, platform: "node", format: "cjs", outfile: bundle, logLevel: "error" });

/** Splits the jobs over worker processes that all start at once. */
async function together(jobs) {
  const workers = Array.from({ length: WORKERS }, () => fork(bundle, { env: { PATH: process.env.PATH, CONVEX_URL, ADMIN_KEY, PROVIDER } }));
  await Promise.all(workers.map((worker) => new Promise((resolve, reject) => (worker.once("message", resolve), worker.once("exit", (code) => code && reject(new Error(`worker ended ${code}`)))))));
  const began = performance.now();
  const answers = await Promise.all(workers.map((worker, n) => new Promise((resolve, reject) => (worker.once("message", resolve), worker.once("exit", (code) => code && reject(new Error(`worker ended ${code}`))), worker.send(jobs.filter((_, i) => i % WORKERS === n))))));
  return { results: answers.flat(), ms: performance.now() - began };
}

const run = Date.now().toString(36);
const made = (n) => call("ceilingSandbox:company", { name: `Ceiling ${run} ${n}` });
const month = (companyId) => call("ceilingSandbox:month", { companyId });
const tally = (results) => results.reduce((all, row) => ({ ...all, [row.outcome]: (all[row.outcome] ?? 0) + 1 }), {});
const percentile = (values, share) => Math.round([...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0);

const failures = [];
const check = (name, ok, detail) => {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `: ${detail}`}`);
  if (!ok) failures.push(name);
};
/** The ledger against itself and against the provider's own bill, for one company. */
function agrees(name, state, companyId, quiet = false) {
  const sum = (pick) => state.attempts.reduce((total, row) => total + pick(row), 0);
  const open = sum((row) => (row.state === "dispatched" || row.state === "reserved" ? row.heldMicros : 0));
  const unresolved = sum((row) => (row.state === "unresolved" ? row.heldMicros : 0));
  const settled = sum((row) => row.settledMicros ?? 0);
  const exposure = settled + open + unresolved;
  const billed = bill.byOwner.get(companyId) ?? 0;
  const problems = [
    state.period.settledMicros - state.period.broughtMicros !== settled && "settled",
    state.period.openMicros !== open && "open",
    state.period.unresolvedMicros !== unresolved && "unresolved",
    state.period.broughtMicros + exposure > LIMIT && "over the limit",
    billed > exposure && "billed more than is counted",
  ].filter(Boolean);
  if (!quiet || problems.length) check(name, problems.length === 0, problems.length ? problems.join(", ") : `exposure ${state.period.broughtMicros + exposure} of ${LIMIT}, provider billed ${billed}`);
  return { exposure, billed, problems };
}

const report = { ranAt: new Date().toISOString(), backend: "convex-local-backend on this machine", workers: WORKERS, limitMicros: LIMIT, scenarios: {} };
const scenarios = {
  async "last-dollar"() {
    const companyId = await made("last");
    await call("ceilingSandbox:spent", { companyId, micros: LIMIT - 100_000 });
    const agents = ["sales", "recruiter", "dispatch", "chat", "marketing"];
    const { results, ms } = await together(Array.from({ length: 100 }, (_, i) => ({ id: `a${i}`, companyId, agent: agents[i % 5], kind: "quoted", micros: 30_000, waitMs: 3_000 })));
    const outcomes = tally(results);
    check("at most three of 100 calls went out", (outcomes.completed ?? 0) <= 3, JSON.stringify(outcomes));
    check("all three that fit went out", outcomes.completed === 3);
    agrees("the ledger agrees with the provider's bill", await month(companyId), companyId);
    return { outcomes, ms: Math.round(ms) };
  },
  async duplicates() {
    const companyId = await made("same");
    await call("ceilingSandbox:spent", { companyId, micros: 0 });
    const { results } = await together(Array.from({ length: 60 }, (_, i) => ({ id: `d${i}`, companyId, agent: "studio", kind: "quoted", micros: 30_000, task: `media:${run}:${i % 3}`, once: true, waitMs: 1_000 })));
    const outcomes = tally(results);
    check("three pieces of work asked for 20 times each were sent once each", outcomes.completed === 3, JSON.stringify(outcomes));
    check("no send went out twice", [...bill.sends.values()].every((times) => times === 1));
    agrees("the ledger agrees", await month(companyId), companyId);
    return { outcomes };
  },
  async boundary() {
    const companyId = await made("edge");
    await call("ceilingSandbox:spent", { companyId, micros: LIMIT - 1_000 });
    const over = await together(Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, companyId, agent: "chat", kind: "quoted", micros: 1_001, waitMs: 0 })));
    check("one millionth too much is refused every time", !tally(over.results).completed, JSON.stringify(tally(over.results)));
    const exact = await together(Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, companyId, agent: "chat", kind: "quoted", micros: 1_000, waitMs: 2_000 })));
    check("exactly the room left goes out once", tally(exact.results).completed === 1, JSON.stringify(tally(exact.results)));
    const { exposure } = agrees("the ledger agrees", await month(companyId), companyId);
    return { exposure };
  },
  async everyday() {
    const companies = await Promise.all(Array.from({ length: 25 }, (_, i) => made(`e${i}`)));
    await Promise.all(companies.map((companyId) => call("ceilingSandbox:spent", { companyId, micros: 1_000_000 })));
    const all = [];
    for (let round = 0; round < 8; round += 1) all.push(...(await together(companies.flatMap((companyId, c) => [0, 1].map((i) => ({ id: `e${round}-${c}-${i}`, companyId, agent: "sales", kind: "claude", maxTokens: 500, waitMs: 8_000 }))))).results);
    const outcomes = tally(all);
    check("every call finished", outcomes.completed === all.length, JSON.stringify(outcomes));
    const states = await Promise.all(companies.map(month));
    check("25 ledgers agree", states.every((state, i) => agrees(`everyday ${i}`, state, companies[i], true).problems.length === 0));
    const waits = all.map((row) => row.ms);
    const facts = { jobs: all.length, outcomes, latencyMs: { p50: percentile(waits, 0.5), p95: percentile(waits, 0.95), max: percentile(waits, 1) } };
    console.log(`  ${JSON.stringify(facts)}`);
    return facts;
  },
  async tenants() {
    const companies = await Promise.all(Array.from({ length: 25 }, (_, i) => made(`t${i}`)));
    // A third have little room left, so refusals and successes happen together.
    await Promise.all(companies.map((companyId, i) => call("ceilingSandbox:spent", { companyId, micros: i % 3 === 0 ? LIMIT - 60_000 : i % 3 === 1 ? LIMIT - 400_000 : 1_000_000 })));
    let n = 0;
    const mix = ["ok", "ok", "ok", "ok", "ok", "ok", "busy", "error", "lost", "silent"];
    trouble = () => mix[(n += 1) % mix.length];
    const jobs = companies.flatMap((companyId, c) => Array.from({ length: 100 }, (_, i) => ({ id: `${c}-${i}`, companyId, agent: ["sales", "chat", "recruiter", "dispatch"][i % 4], kind: "claude", maxTokens: 500, waitMs: 8_000 })));
    // In waves, so each company still has about 20 calls racing at any moment without this machine becoming the test.
    const billedBefore = new Set(bill.sends.keys());
    const arrivedBefore = bill.arrived.length;
    const waves = 5;
    const all = [];
    let ms = 0;
    for (let wave = 0; wave < waves; wave += 1) {
      const done = await together(jobs.filter((_, i) => i % waves === wave));
      all.push(...done.results);
      ms += done.ms;
      // After every wave, not only at the end.
      const states = await Promise.all(companies.map(month));
      const bad = states.map((state, i) => agrees(`company ${i} after wave ${wave + 1}`, state, companies[i], true)).filter((row) => row.problems.length);
      check(`wave ${wave + 1}: 25 ledgers agree, none over the limit`, bad.length === 0);
    }
    trouble = () => "ok";
    const outcomes = tally(all);
    const states = await Promise.all(companies.map(month));
    const attempts = states.flatMap((state) => state.attempts);
    const ids = new Set(attempts.map((row) => row._id));
    const billedHere = [...bill.sends.keys()].filter((id) => !billedBefore.has(id));
    check("no billable call without the ledger's permission", bill.unmarked === 0 && billedHere.every((id) => ids.has(id)), `${billedHere.length} billed, ${billedHere.filter((id) => !ids.has(id)).length} not in the ledger, ${bill.unmarked} unmarked`);
    check("no permission used twice", [...bill.sends.values()].every((times) => times === 1));
    check("no send counted for another company", states.every((state, i) => state.attempts.every((row) => row.companyId === companies[i])));
    const lost = all.filter((row) => row.outcome.startsWith("denied:unavailable")).length;
    // A refused call has no permission, so if one had been sent it would show here as a request the ledger doesn't know.
    const arrived = bill.arrived.slice(arrivedBefore);
    check("everything that reached the provider was allowed, once", new Set(arrived).size === arrived.length && arrived.every((id) => ids.has(id)), `${arrived.length} requests arrived, ${attempts.length} allowed`);
    console.log(`  ${lost} of ${all.length} calls gave up waiting for the ledger and were not sent: how often is this machine's speed`);
    const waits = all.map((row) => row.ms);
    const facts = {
      jobs: all.length,
      gaveUpWaiting: lost,
      outcomes,
      sends: attempts.length,
      states: tally(attempts.map((row) => ({ outcome: row.state }))),
      billedMicros: companies.reduce((sum, id) => sum + (bill.byOwner.get(id) ?? 0), 0),
      highestExposureShare: Math.max(...states.map((state) => (state.period.settledMicros + state.period.openMicros + state.period.unresolvedMicros) / LIMIT)),
      latencyMs: { p50: percentile(waits, 0.5), p95: percentile(waits, 0.95), max: percentile(waits, 1) },
      ledgerCallsPerJob: Number((all.reduce((sum, row) => sum + row.calls, 0) / all.length).toFixed(2)),
      seconds: Math.round(ms / 1_000),
    };
    console.log(`  ${JSON.stringify(facts)}`);
    return facts;
  },
};

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenarios);
for (const name of wanted) {
  console.log(name);
  report.scenarios[name] = await scenarios[name]();
}
report.failed = failures;
if (process.env.CEILING_REPORT) writeFileSync(process.env.CEILING_REPORT, `${JSON.stringify(report, null, 2)}\n`);
provider.close();
console.log(failures.length ? `\n${failures.length} checks failed` : "\nEvery check passed");
process.exit(failures.length ? 1 : 0);
