#!/usr/bin/env node
/**
 * A company's whole past at volume, on a REAL Convex backend (docs/intelligence/context-and-history.md): HighLevel messages
 * read by several workers at once, half the clients imported before and half after, contacts matched, notes read, then the whole lot sent
 * again. Afterwards every row is checked against the person it was made for.
 *
 *   CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210 CONVEX_SELF_HOSTED_ADMIN_KEY=… bash tests/context/deploy.sh
 *   CONVEX_SELF_HOSTED_URL=… CONVEX_SELF_HOSTED_ADMIN_KEY=… node tests/context/scale.mjs [contacts:messages …]
 *
 * Everyone is made up, HighLevel is never called (there is no credential), no AI is asked and nothing is sent. Times are one
 * machine's: a deployment adds distance and runs on Convex's own hardware. Exits 1 if anything is lost, doubled or misfiled.
 */
import { writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";

const URL_ = process.env.CONVEX_SELF_HOSTED_URL ?? "";
const KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ?? "";
if (!URL_ || !KEY || new URL(URL_).hostname !== "127.0.0.1") throw new Error("A throwaway backend on this machine only.");
const WORKERS = Number(process.env.SCALE_WORKERS ?? 4);
const SIZES = (process.argv.slice(2).length ? process.argv.slice(2) : ["100:400", "1000:4000", "10000:30000", "50000:100000"]).map((one) => one.split(":").map(Number));
const DAY = 86_400_000;
const db = new ConvexHttpClient(URL_, { logger: false });
db.setAdminAuth(KEY);

let conflicts = 0;
let slow = 0;
/** Convex retries a conflicting write itself; one it gave up on is counted and sent again, as the real caller's retry does. */
async function call(client, name, args) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await client.function(name, undefined, args);
    } catch (caught) {
      const words = String(caught?.message ?? caught);
      // This machine's processors shared with everything else here can push a write past its second. Counted, and sent again.
      const late = /timed out \(maximum duration/.test(words);
      if (!late && !/OptimisticConcurrency|TooManyWrites|changed while|Overloaded|fetch failed/i.test(words) || attempt >= 10) throw caught;
      if (late) slow += 1; else conflicts += 1;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}
const at = (sorted, share) => Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] ?? 0);
const spread = (ms) => { const sorted = [...ms].sort((a, b) => a - b); return { calls: ms.length, p50: at(sorted, 0.5), p95: at(sorted, 0.95), max: at(sorted, 1) }; };
async function together(jobs, work, workers = WORKERS) {
  const ms = [];
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const from = performance.now();
      await work(job);
      ms.push(performance.now() - from);
    }
  }));
  return spread(ms);
}
const chunks = (count, size) => Array.from({ length: Math.ceil(count / size) }, (_, i) => [i * size, Math.min(count, (i + 1) * size)]);
/** One in a hundred shares a phone with the person before them: nobody may guess between the two. */
const shares = (i) => i % 100 === 1;
const phoneOf = (i) => `+1${2000000000 + (shares(i) ? i - 1 : i)}`;
/** No two alike: a word everyone shared would make the search for a client of the same name read them all. */
const nameOf = (i) => `P${String(i).padStart(6, "0")}`;
/** What each note says, and what should be read from it: nothing, for two of the eight. */
const NOTES = [
  ["Weekly, prefers Maria.", ["frequency", "cleaner"]], ["Pays $140.", ["old_price"]], ["We promised 10% off the next clean.", ["commitment"]], ["Do not text or call.", ["do_not_contact"]],
  ["Every other Friday.", ["frequency", "time_window"]], ["Lovely family.", []], ["Prefers Lena.", ["cleaner"]], ["Blue house on the corner.", []],
];

async function run(contacts, messages) {
  const now = Date.now();
  const subject = `owner-${contacts}-${now}`;
  const identity = { subject, issuer: "https://scale.test", tokenIdentifier: `https://scale.test|${subject}`, name: "Owner", email: "owner@example.com" };
  const { companyId, connectionId } = await call(db, "contextSandbox:open", { name: `Scale ${contacts}`, issuer: identity.issuer, subject, readFrom: now - 365 * DAY });
  const owner = new ConvexHttpClient(URL_, { logger: false });
  owner.setAdminAuth(KEY, identity);
  const out = { contacts, messages, workers: WORKERS };
  conflicts = 0;
  slow = 0;
  const message = (k) => {
    const i = k % contacts;
    const incoming = k % 2 === 0;
    return { id: `M${k}`, kind: "sms", direction: incoming ? "incoming" : "outgoing", body: `Message ${k} about person #${i}`, contactId: `CT${i}`, conversationId: `CV${i}`, locationId: `LOC-${companyId}`, occurredAt: now - (2 + (k % 300)) * DAY, ...(incoming ? { from: phoneOf(i), to: "+15125550199" } : { from: "+15125550199", to: phoneOf(i) }) };
  };
  const apply = async ([from, to]) => call(db, "highlevelSync:syncApply", { connectionId, messages: Array.from({ length: to - from }, (_, n) => message(from + n)), transcripts: [] });
  const seconds = (from) => Math.round((performance.now() - from) / 100) / 10;

  const rowOf = (i) => ({ name: nameOf(i), phone: phoneOf(i), externalId: `X${i}`, notes: NOTES[i % 8][0] + (NOTES[i % 8][0] ? ` #${i}` : "") });
  const commit = async ([from, to]) => call(owner, "clientImports:commit", { companyId, importKey: `file:${from}`, source: "csv", label: "clients.csv", rows: Array.from({ length: to - from }, (_, n) => ({ index: from + n, row: rowOf(from + n) })), addAnyway: Array.from({ length: to - from }, (_, n) => from + n).filter(shares), skip: [] });
  // Half the clients are there before HighLevel is read, and half arrive after. A file goes in one batch at a time, as the screen sends it.
  const files = chunks(contacts, 100);
  const first = files.slice(0, Math.floor(files.length / 2));
  let start = performance.now();
  out.importBefore = await together(first, commit, 1);
  out.importSeconds = seconds(start);
  start = performance.now();
  out.messagesBatch = await together(chunks(messages, 50), apply);
  out.messagesSeconds = seconds(start);
  start = performance.now();
  out.importAfter = await together(files.slice(first.length), commit, 1);
  out.importSeconds = Math.round((out.importSeconds + seconds(start)) * 10) / 10;

  // Matching runs by itself after an import. Waited for, not helped.
  start = performance.now();
  const shared = Array.from({ length: Math.min(contacts, messages) }, (_, i) => i).filter((i) => shares(i) || (shares(i + 1) && i + 1 < contacts)).length;
  for (let still = -1, same = 0; same < 15; ) {
    let left = 0;
    for (let cursor = null, first = true; first || cursor; first = false) { const page = await call(db, "contextSandbox:contacts", { connectionId, cursor }); left += page.rows.filter((row) => row.state !== "matched").length; cursor = page.cursor; }
    same = left === still ? same + 1 : 0;
    still = left;
    if (left === shared) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  out.matchingSeconds = seconds(start);

  const everyone = [];
  for (let cursor = null, first = true; first || cursor; first = false) { const page = await call(db, "contextSandbox:contacts", { connectionId, cursor }); everyone.push(...page.rows); cursor = page.cursor; }
  const matched = everyone.filter((row) => row.state === "matched");
  out.contactsMade = everyone.length;
  out.matched = matched.length;
  out.leftForAPerson = everyone.length - matched.length;
  out.sharedNumbers = shared;
  const keep = async (row) => call(db, "highlevelRecords:keep", { contact: row.id, kinds: ["note", "tag"], rows: [{ kind: "note", remoteId: `N${row.contactId}`, text: `Gate is on the left. Prefers Rosa. #${row.contactId.slice(2)}` }, { kind: "tag", remoteId: "vip", text: `vip #${row.contactId.slice(2)}` }] });
  const noted = matched.slice(0, 10_000);
  start = performance.now();
  out.recordsEach = await together(noted, keep);
  out.recordsSeconds = seconds(start);

  const ask = async (name, args) => { const ms = []; for (let turn = 0; turn < 40; turn += 1) { const from = performance.now(); await call(db, name, args(turn)); ms.push(performance.now() - from); } return spread(ms); };
  const pick = (turn) => matched[(turn * 7919) % matched.length];
  out.agentReadsOneClient = await ask("contextSandbox:brief", (turn) => ({ companyId, customerId: pick(turn).customerId, turn }));
  out.agentsReadingTogether = await together(Array.from({ length: 200 }, (_, n) => n), (turn) => call(db, "contextSandbox:brief", { companyId, customerId: pick(turn + 50).customerId, turn: turn + 1000 }));
  out.readiness = await ask("contextSandbox:ready", (turn) => ({ connectionId, turn }));
  const reviewed = []; for (let n = 0; n < 10; n += 1) { const from = performance.now(); await call(owner, "importedFindings:review", { companyId, ...(n % 2 ? { kind: "old_price" } : {}) }); reviewed.push(performance.now() - from); }
  out.reviewPage = spread(reviewed);

  const tally = async () => {
    const tables = {};
    for (const table of ["customers", "highlevelMessages", "highlevelRecords", "importedFindings"]) {
      const sum = { count: 0, wrong: 0, unfiled: 0, kinds: {} };
      for (let cursor = null, first = true; first || cursor; first = false) {
        const page = await call(db, "contextSandbox:audit", { companyId, table, cursor });
        sum.count += page.count; sum.wrong += page.wrong; sum.unfiled += page.unfiled; cursor = page.cursor;
        for (const kind of page.kinds) sum.kinds[kind] = (sum.kinds[kind] ?? 0) + 1;
      }
      tables[table] = sum;
    }
    return tables;
  };
  const before = await tally();
  // All of it again, from several workers at once: a resumed sync, the same file chosen twice, webhooks delivered again.
  start = performance.now();
  const again = Math.min(messages, 20_000);
  await together(chunks(again, 50), apply);
  await together(chunks(Math.min(contacts, 10_000), 100), async (range) => { const made = await commit(range); if (!made.repeated) throw new Error("the same batch was imported twice"); }, 1);
  await together(noted.slice(0, 2_000), keep);
  out.sentAgainSeconds = seconds(start);
  const after = await tally();
  out.rows = after;
  out.conflictsRetried = conflicts;
  out.overTheSecondRetried = slow;

  const expected = {};
  const want = (kind, n = 1) => (expected[kind] = (expected[kind] ?? 0) + n);
  for (let i = 0; i < contacts; i += 1) for (const kind of NOTES[i % 8][1]) want(kind);
  // "Prefers Rosa" from HighLevel, beside what the file said.
  want("cleaner", noted.length);
  out.findingsExpected = expected;
  const wrong = [];
  const check = (words, ok) => { if (!ok) wrong.push(words); };
  check("every message once", after.highlevelMessages.count === messages);
  check("every client once", after.customers.count === contacts);
  check("nothing under the wrong person", ["highlevelMessages", "highlevelRecords", "importedFindings"].every((table) => after[table].wrong === 0));
  check("every matched client's notes kept", after.highlevelRecords.count === noted.length * 2);
  check("shared numbers wait for a person", out.leftForAPerson === shared);
  check("sending it again changed nothing", JSON.stringify(before) === JSON.stringify(after));
  check("each note read as it should be", JSON.stringify(Object.entries(expected).sort()) === JSON.stringify(Object.entries(after.importedFindings.kinds).sort()));
  out.problems = wrong;
  return out;
}

const report = { ranAt: new Date().toISOString(), note: "One machine, synthetic people, HighLevel never called, no AI asked.", runs: [] };
for (const [contacts, messages] of SIZES) {
  const from = performance.now();
  const result = await run(contacts, messages);
  result.totalSeconds = Math.round((performance.now() - from) / 1000);
  report.runs.push(result);
  console.log(JSON.stringify(result));
  if (process.env.SCALE_REPORT) writeFileSync(process.env.SCALE_REPORT, JSON.stringify(report, null, 2));
}
process.exitCode = report.runs.some((one) => one.problems.length) ? 1 : 0;
