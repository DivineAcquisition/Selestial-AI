#!/usr/bin/env node
/**
 * Recurring on a real Convex backend: many clients, many people at once, and the same thing asked for many times together
 * (docs/recurring/07-testing.md). Run by hand; Docker is needed.
 *
 *   node tests/recurring/load.mjs                         Startup, Growing and Established, then the collisions
 *   PROFILES=large node tests/recurring/load.mjs          startup, growing, established, large, enterprise
 *   USERS=10,50,100 SECONDS=10                            how many people read at once, and for how long each time
 *   NOTICES=10000                                         how many of the provider's notices; about ten a second on one machine
 *   REPORT=<file>                                         the numbers, as JSON
 *   KEEP=1                                                leaves the backend running and prints nothing secret
 *
 * It makes a throwaway backend in a container, puts this checkout on it and takes it away afterwards. It reaches nothing else:
 * no provider key is set, texting and email are the product's own mock, and targets.mjs refuses any other address.
 * It fails when something is done twice, lost, or slower than the brief allows (reads 500 ms and changes 800 ms, at p95).
 */
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

import { build } from "esbuild";

import { deploy, patiently, pause, root, signedIn, start, stop, WEBHOOK_SECRET } from "./backend.mjs";

const PROFILES = { startup: [50, 5], growing: [250, 25], established: [750, 75], large: [2_500, 200], enterprise: [10_000, 800] };
const wanted = (process.env.PROFILES ?? "startup,growing,established").split(",");
const USERS = (process.env.USERS ?? "10,50,100").split(",").map(Number);
const SECONDS = Number(process.env.SECONDS ?? 10);
const NOTICES = Number(process.env.NOTICES ?? 2_000);
const DAY = 86_400_000;
const began = Date.now();
const report = { at: new Date().toISOString(), commit: process.env.COMMIT ?? null, environment: "throwaway Convex backend in a container on one machine", provider: "none", profiles: [], collisions: [], failures: [] };
const say = (words) => console.log(`[${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s] ${words}`);
const must = (what, ok, detail = "") => {
  report.collisions.push({ what, ok, detail: String(detail) });
  say(`${ok ? "ok    " : "FAILED"} ${what}${detail === "" ? "" : ` (${detail})`}`);
  if (!ok) report.failures.push(`${what}: ${detail}`);
};
const at = (list, p) => (list.length ? list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] : 0);

async function spec() {
  const out = await build({ stdin: { contents: 'export { blankSpec } from "./convex/lib/services/spec"', resolveDir: root, loader: "ts" }, bundle: true, write: false, platform: "node", format: "esm", logLevel: "error" });
  const { blankSpec } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
  const plain = { ...blankSpec("residential"), name: "Standard clean", summary: "A full clean.", included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }], pricing: { method: "bed_bath", baseCents: 12_000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2_000, perBathroomCents: 2_500, perHalfBathCents: 1_000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 } };
  return { plain, monthly: { ...plain, name: "Twice a month", pricing: { method: "recurring_package", monthlyCents: 39_900, schedule: "twice_per_month", basis: "schedule", includedVisits: 2, extraVisitCents: null, laborMinutesPerVisit: 120 } } };
}
const today = (ahead = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + ahead * DAY));

async function company(backend, admin, name, specs) {
  const owner = signedIn(backend, `owner_${name}`);
  const acceptTerms = (await owner.query("agreements:currentTerms", {})).documentId;
  const companyId = await patiently(() => owner.mutation("companies:create", { acceptTerms, name: `Load ${name}`, timezone: "America/Chicago" }));
  const publish = async (one) => {
    const { serviceId } = await owner.mutation("services:startDraft", { companyId, category: one.category, spec: one, origin: "manual" });
    const notice = { required: false, note: "" };
    const { changeId } = await owner.mutation("services:submit", { companyId, serviceId, expectedRevision: 1, reason: "Launch", customerNotice: notice, contractReview: notice });
    await owner.mutation("services:approve", { companyId, changeId, hash: (await owner.query("services:change", { companyId, changeId })).hash, publish: true });
    return serviceId;
  };
  const serviceId = await publish(specs.plain);
  const client = async (who, line1) => {
    const made = await owner.mutation("clients:create", { companyId, type: "person", name: who, kind: "home", contact: { name: who, phone: "512-555-0100", email: "client@example.com" }, property: { address: { line1, city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
    return { customerId: made.customerId, propertyId: (await owner.query("clients:profile", { companyId, customerId: made.customerId })).properties[0].id };
  };
  const where = await client("Template Client", "1 Load Test Ave");
  const plan = async (place, more = {}) => (await owner.mutation("servicePlans:create", { companyId, ...place, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: today(1), startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, scopeNote: "", start: true, ...more })).planId;
  const planId = await plan(where);
  const jobId = await admin.mutation("recurringLoad:finishFirst", { planId });
  await owner.mutation("finance:createInvoice", { companyId, jobId });
  return { owner, companyId, serviceId, client, plan, publish, where, planId };
}

async function counts(admin, table) {
  let total = 0;
  for (let cursor = null, done = false; !done; ) {
    const page = await admin.query("recurringLoad:count", { table, cursor });
    total += page.count;
    ({ cursor, done } = page);
  }
  return total;
}

/** `users` people, each opening what an office opens, one thing after another, until the time is up. */
async function readers(c, users, seconds, sample) {
  const page = { paginationOpts: { numItems: 30, cursor: null } };
  const now = Date.now();
  const screens = [
    ["recurring:overview", () => ({ asOf: now })],
    ["recurring:plans", () => page],
    ["recurring:plans", () => ({ ...page, attention: true })],
    ["recurring:plans", () => ({ ...page, search: `Client ${String(Math.floor(Math.random() * 500)).padStart(6, "0")}` })],
    ["recurring:issues", () => ({})],
    ["recurring:visits", () => ({ ...page, from: now, to: now + 7 * DAY })],
    ["recurring:plan", () => ({ ref: sample[Math.floor(Math.random() * sample.length)] })],
    ["recurring:planVisits", () => ({ ref: sample[Math.floor(Math.random() * sample.length)] })],
    ["recurringMoney:summary", () => ({})],
    ["recurringMoney:bills", () => ({ ...page, tab: "drafts" })],
  ];
  const took = {};
  const errors = [];
  const until = Date.now() + seconds * 1000;
  await Promise.all(
    Array.from({ length: users }, async (_, i) => {
      const client = signedIn(c.backend, `owner_${c.name}`);
      await pause(Math.random() * 1_000);
      for (let n = i; Date.now() < until; n += 1) {
        const [name, args] = screens[n % screens.length];
        const from = performance.now();
        try {
          await client.query(name, { companyId: c.companyId, ...args() });
          (took[name] ??= []).push(performance.now() - from);
        } catch (error) {
          errors.push(`${name}: ${String(error.data?.message ?? error.message).slice(0, 160)}`);
        }
        // A person looks at what opened before opening the next thing.
        await pause(400 + Math.random() * 1_200);
      }
    }),
  );
  const every = Object.values(took).flat();
  const words = (list) => ({ calls: list.length, p50: Math.round(at(list, 0.5)), p95: Math.round(at(list, 0.95)), p99: Math.round(at(list, 0.99)), max: Math.round(Math.max(0, ...list)) });
  return { users, seconds, errors: errors.length, firstErrors: [...new Set(errors)].slice(0, 5), all: words(every), by: Object.fromEntries(Object.entries(took).map(([name, list]) => [name, words(list)])) };
}

async function profile(backend, admin, name, specs) {
  const [clients, cleaners] = PROFILES[name];
  const c = { backend, name, ...(await company(backend, admin, name, specs)) };
  let from = Date.now();
  for (let offset = 0; offset < cleaners; offset += 200) await patiently(() => admin.mutation("recurringLoad:cleaners", { companyId: c.companyId, offset, count: Math.min(200, cleaners - offset) }));
  let visits = 0;
  // Several at once, as far as this one machine writes without refusing.
  const offsets = Array.from({ length: Math.ceil(clients / 20) }, (_, i) => i * 20);
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let offset = offsets.shift(); offset !== undefined; offset = offsets.shift()) {
        const made = await patiently(() => admin.mutation("recurringLoad:clients", { companyId: c.companyId, offset, count: Math.min(20, clients - offset), today: today() }));
        visits += made.visits;
      }
    }),
  );
  const seeded = Math.round((Date.now() - from) / 1000);
  say(`${name}: ${clients} clients, ${cleaners} cleaners, ${visits} visits made in ${seeded} s`);

  from = Date.now();
  await c.owner.mutation("recurring:prepare", { companyId: c.companyId });
  for (;;) {
    const access = await c.owner.query("recurring:access", { companyId: c.companyId });
    const rows = access.list === "ready" ? await counts(admin, "recurringDirty") : 1;
    if (access.list === "ready" && rows === 0) break;
    if (Date.now() - from > 2_400_000) throw new Error(`${name}: the list wasn't ready in 40 minutes`);
    await pause(500);
  }
  const listed = Math.round((Date.now() - from) / 100) / 10;
  const first = await c.owner.query("recurring:overview", { companyId: c.companyId, asOf: Date.now() });
  const { running, paused, pending, ended } = first.plans;
  must(`${name}: every plan is in the list once`, running + paused + pending + ended === clients + 1, `${running + paused + pending + ended} of ${clients + 1}, in ${listed} s`);
  const sample = (await c.owner.query("recurring:plans", { companyId: c.companyId, paginationOpts: { numItems: 50, cursor: null } })).page.map((row) => row.ref);

  const stages = [];
  for (const users of USERS) {
    const stage = await readers(c, users, SECONDS, sample);
    stages.push(stage);
    must(`${name}: ${users} people reading`, stage.errors === 0 && stage.all.p95 <= 500, `p50 ${stage.all.p50} ms, p95 ${stage.all.p95} ms, p99 ${stage.all.p99} ms, ${stage.all.calls} screens, ${stage.errors} errors${stage.firstErrors.length ? `: ${stage.firstErrors[0]}` : ""}`);
  }
  // Changes, by ten people at once, each to a client of their own; and before that by one person, with nobody else about.
  const alone = [];
  const mutated = [];
  const rows = (await c.owner.query("recurring:plans", { companyId: c.companyId, state: "running", paginationOpts: { numItems: 50, cursor: null } })).page;
  const change = async (row, took) => {
    const shown = await c.owner.query("recurringChanges:preview", { companyId: c.companyId, ref: row.ref, change: { kind: "pause", from: today(9) } });
    const person = signedIn(backend, `owner_${name}`);
    const t = performance.now();
    await person.mutation("servicePlans:pause", { companyId: c.companyId, planId: row.ref.slice(8), expectedRevision: shown.count, from: today(9), shown: shown.visits.map((visit) => visit.jobId) });
    took.push(performance.now() - t);
  };
  for (const row of rows.slice(40, 50)) await change(row, alone);
  await Promise.all(Array.from({ length: 10 }, async (_, i) => { for (const row of rows.slice(i * 4, i * 4 + 4)) await change(row, mutated); }));
  say(`${name}: one person pausing ${alone.length} plans: p50 ${Math.round(at(alone, 0.5))} ms, p95 ${Math.round(at(alone, 0.95))} ms`);
  must(`${name}: pausing ${mutated.length} plans, ten people at once`, at(mutated, 0.95) <= 800, `p50 ${Math.round(at(mutated, 0.5))} ms, p95 ${Math.round(at(mutated, 0.95))} ms`);
  report.profiles.push({ name, clients, cleaners, visits, seededSeconds: seeded, listSeconds: listed, stages, changesAlone: { calls: alone.length, p50: Math.round(at(alone, 0.5)), p95: Math.round(at(alone, 0.95)) }, changes: { calls: mutated.length, p50: Math.round(at(mutated, 0.5)), p95: Math.round(at(mutated, 0.95)) } });
  return c;
}

/** The same thing by many people in the same moment. Exactly one of them may be the one that did it. */
async function collisions(backend, admin, specs) {
  const c = await company(backend, admin, "collide", specs);
  const settledAll = async (list) => {
    const answers = await Promise.allSettled(list.map((work) => work()));
    const odd = answers.filter((one) => one.status === "rejected" && one.reason?.data === undefined).map((one) => String(one.reason?.message).slice(0, 160));
    return { won: answers.filter((one) => one.status === "fulfilled").length, odd };
  };
  const planOf = async () => (await c.owner.query("servicePlans:forClient", { companyId: c.companyId, customerId: c.where.customerId })).plans.find((row) => row.id === c.planId);

  // 1,000 edits: 20 rounds of 50 people changing the same plan as each saw it.
  let [wins, odd] = [0, []];
  for (let round = 0; round < 20; round += 1) {
    const before = await planOf();
    const shown = (await c.owner.query("servicePlans:affected", { companyId: c.companyId, planId: c.planId, from: today(2) })).visits.map((row) => row.id);
    const startTime = `${String(8 + (round % 8)).padStart(2, "0")}:30`;
    const answer = await settledAll(Array.from({ length: 50 }, () => () => c.owner.mutation("servicePlans:changeSeries", { companyId: c.companyId, planId: c.planId, expectedRevision: before.revision, from: today(2), shown, startTime })));
    wins += answer.won;
    odd.push(...answer.odd);
  }
  must("1,000 edits of one plan: one wins each round and the rest are told", wins === 20 && !odd.length, `${wins} of 20 rounds, ${odd.length} unexplained${odd.length ? `: ${odd[0]}` : ""}`);

  // A draft started from 100 tabs.
  const other = await c.client("Two Tabs", "2 Load Test Ave");
  const draft = await c.owner.mutation("recurringEnroll:save", { companyId: c.companyId, step: 4, ...other, serviceId: c.serviceId, cadence: "every_14_days", startsOn: today(3), startTime: "10:00", quoteInput: { bedrooms: 2, bathrooms: 1 }, collect: "link" });
  const look = await c.owner.query("recurringEnroll:get", { companyId: c.companyId, draftId: draft.draftId });
  await c.owner.mutation("recurringEnroll:review", { companyId: c.companyId, draftId: draft.draftId, hash: look.hash });
  const starts = await Promise.all(Array.from({ length: 100 }, () => c.owner.mutation("recurringEnroll:start", { companyId: c.companyId, draftId: draft.draftId, hash: look.hash })));
  const made = (await c.owner.query("servicePlans:forClient", { companyId: c.companyId, customerId: other.customerId })).plans.length;
  must("one plan from 100 presses of Start", made === 1 && new Set(starts.map((one) => one.planId)).size === 1, `${made} plan`);

  // The last included visit, wanted by 40 people for 40 visits.
  const serviceId = await c.publish(specs.monthly);
  await c.owner.mutation("recurringControls:set", { companyId: c.companyId, control: "memberships", on: true, reason: "Load test" });
  const terms = { name: "Two a month", summary: "", serviceId, alsoServiceIds: [], cadence: "twice_per_month", monthlyCents: 39_900, visits: 3, extraVisitDiscountBps: 0, firstClean: null, propertyKinds: [], rolloverMonths: 0, mostHeld: 0, minimumMonths: 0, cancellation: "Tell us two weeks before your next month begins.", atEnd: "expire" };
  const offer = await c.owner.mutation("memberships:saveOffer", { companyId: c.companyId, terms });
  await c.owner.mutation("memberships:publishOffer", { companyId: c.companyId, offerId: offer.offerId, expectedRevision: offer.revision });
  const [version] = await c.owner.query("memberships:current", { companyId: c.companyId, offerIds: [offer.offerId] });
  const third = await c.client("A Member", "3 Load Test Ave");
  const join = await c.owner.mutation("recurringEnroll:save", { companyId: c.companyId, step: 4, ...third, serviceId, cadence: "twice_per_month", startsOn: today(), startTime: "23:30", quoteInput: {}, collect: "draft", offerVersionId: version.versionId });
  const joined = await c.owner.query("recurringEnroll:get", { companyId: c.companyId, draftId: join.draftId });
  await c.owner.mutation("recurringEnroll:review", { companyId: c.companyId, draftId: join.draftId, hash: joined.hash });
  const { planId } = await c.owner.mutation("recurringEnroll:start", { companyId: c.companyId, draftId: join.draftId, hash: joined.hash });
  await admin.mutation("memberships:sweep", {});
  await pause(1_500);
  const member = await c.owner.query("memberships:forPlan", { companyId: c.companyId, planId });
  const jobs = await admin.mutation("recurringLoad:lastOne", { membershipId: member.id, count: 40, day: today(4) });
  const free = member.units.free;
  const used = await settledAll(jobs.map((jobId) => () => c.owner.mutation("memberships:useFor", { companyId: c.companyId, membershipId: member.id, jobId })));
  const after = await c.owner.query("memberships:forPlan", { companyId: c.companyId, planId });
  must("the last included visit goes to one of 40", free === 1 && used.won === 1 && after.units.free === 0 && !used.odd.length, `${free} left, ${used.won} got it, ${after.units.free} after${used.odd.length ? `: ${used.odd[0]}` : ""}`);

  // 500 changes by agents and people together: ten for each of 50 plans, all prepared from the same look.
  const refs = [];
  for (let i = 0; i < 50; i += 1) refs.push(await c.plan(await c.client(`Agents ${i}`, `${10 + i} Load Test Ave`), { startsOn: today(1 + (i % 5)) }));
  const looks = await Promise.all(refs.map(async (id) => ({ id, look: await c.owner.query("retentionAgent:planPreview", { companyId: c.companyId, plan: { kind: "service", id }, change: "pause_service", from: today(8) }) })));
  const asked = await settledAll(looks.flatMap(({ id, look }) => Array.from({ length: 10 }, () => () => c.owner.mutation("retentionAgent:requestChange", { companyId: c.companyId, plan: { kind: "service", id }, change: "pause_service", from: today(8), shown: look.shown, reason: "Load test" }))));
  const revisions = await Promise.all(refs.map(async (id) => (await c.owner.query("recurring:plan", { companyId: c.companyId, ref: `service:${id}` }))));
  must("500 requests to pause 50 plans leave each paused once", revisions.every((plan) => plan.pause?.from === today(8)) && !asked.odd.length, `${revisions.filter((plan) => plan.pause).length} of 50 paused, ${asked.odd.length} unexplained${asked.odd.length ? `: ${asked.odd[0]}` : ""}`);

  // Each of 100 notices said many times over, signed as the provider signs them.
  const say100 = Array.from({ length: 100 }, (_, i) => JSON.stringify({ id: `evt_load_${i}`, type: "payment_intent.succeeded", account: "acct_nobody", livemode: false, data: { object: { id: `pi_load_${i}`, object: "payment_intent" } } }));
  const queue = Array.from({ length: NOTICES }, (_, i) => say100[i % 100]);
  const bad = [];
  const t = Date.now();
  await Promise.all(Array.from({ length: 64 }, async () => {
    for (let body = queue.pop(); body !== undefined; body = queue.pop()) {
      const stamp = Math.floor(Date.now() / 1000);
      const signature = `t=${stamp},v1=${createHmac("sha256", WEBHOOK_SECRET).update(`${stamp}.${body}`).digest("hex")}`;
      const answer = await fetch(`${backend.site}/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body }).catch((error) => ({ status: String(error.cause?.code ?? error.message) }));
      // A refused one is sent again by the provider, so what counts is that none is taken twice and none is lost.
      if (answer.status !== 200) { bad.push(answer.status); queue.unshift(body); await pause(50); }
    }
  }));
  const receipts = await counts(admin, "providerReceipts");
  must(`${NOTICES.toLocaleString("en-US")} notices of 100 events are 100`, receipts === 100, `${receipts} kept in ${Math.round((Date.now() - t) / 1000)} s, ${bad.length} asked to be sent again`);
  const forged = await fetch(`${backend.site}/webhooks/stripe`, { method: "POST", headers: { "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`, "content-type": "application/json" }, body: say100[0].replace("evt_load_0", "evt_forged") });
  must("a notice nobody signed is refused", forged.status >= 400 && (await counts(admin, "providerReceipts")) === 100, String(forged.status));
  return c;
}

/** The daily booking over every plan there is, twice at the same time, and then again. */
async function workers(admin, companies) {
  const before = await counts(admin, "jobs");
  const t = Date.now();
  await Promise.all([admin.mutation("servicePlans:bookAll", {}), admin.mutation("servicePlans:bookAll", {})]);
  const quiet = async () => {
    let [last, same] = [-1, 0];
    while (same < 4) {
      await pause(1_500);
      const now = (await counts(admin, "jobs")) + (await counts(admin, "recurringDirty")) * 1e9;
      same = now === last ? same + 1 : 0;
      last = now;
    }
  };
  await quiet();
  const made = (await counts(admin, "jobs")) - before;
  const first = Math.round((Date.now() - t - 6_000) / 1000);
  await admin.mutation("servicePlans:bookAll", {});
  await quiet();
  const again = (await counts(admin, "jobs")) - before - made;
  let found = 0;
  for (const c of companies)
    for (let cursor = null, done = false; !done; ) {
      const page = await admin.query("recurringLoad:doubles", { companyId: c.companyId, cursor });
      found += page.found;
      ({ cursor, done } = page);
    }
  must("the daily booking, run twice at once and then again, books no day twice", found === 0 && again === 0, `${made} visits in about ${first} s, ${again} more the next time, ${found} doubled`);
}

/**
 * The backend is killed, not stopped, in the middle of making a list, booking a day and a rush of changes, and started again. What
 * was under way must finish by itself, and nothing may be done twice or lost.
 */
async function killed(backend, admin, companies) {
  const c = companies.find((one) => one.name === "established") ?? companies[0];
  const before = (await c.owner.query("recurring:overview", { companyId: c.companyId, asOf: Date.now() })).plans;
  const jobs = await counts(admin, "jobs");
  await admin.mutation("recurringSweep:startRebuild", { companyId: c.companyId });
  await admin.mutation("servicePlans:bookAll", {});
  const rush = (await c.owner.query("recurring:plans", { companyId: c.companyId, state: "running", paginationOpts: { numItems: 20, cursor: null } })).page.map((row) => admin.mutation("recurringSweep:refresh", { ref: row.ref }).catch(() => null));
  await pause(400);
  spawnSync("docker", ["kill", backend.name]);
  await Promise.allSettled(rush);
  spawnSync("docker", ["start", backend.name]);
  const from = Date.now();
  while (!(await fetch(`${backend.url}/version`).then((answer) => answer.ok, () => false))) await pause(250);
  const up = Math.round((Date.now() - from) / 1000);
  for (;;) {
    const ready = await c.owner.query("recurring:access", { companyId: c.companyId }).then((access) => access.list === "ready", () => false);
    if (ready && (await counts(admin, "recurringDirty")) === 0) break;
    if (Date.now() - from > 1_500_000) throw new Error("The work under way when the backend was killed didn't finish in 25 minutes");
    await pause(1_000);
  }
  const healthy = Math.round((Date.now() - from) / 1000);
  await pause(3_000);
  const after = (await c.owner.query("recurring:overview", { companyId: c.companyId, asOf: Date.now() })).plans;
  const same = ["running", "paused", "pending", "ended"].every((key) => before[key] === after[key]);
  must("killed part way, the work finishes by itself and the totals are the same", same && (await counts(admin, "jobs")) === jobs, `up in ${up} s, nothing waiting after ${healthy} s`);
  must("nothing is waiting five minutes after it is back", healthy <= 300, `${healthy} s`);
}

const backend = await start("selestial-recurring-load", Number(process.env.PORT ?? 3310));
let code = 0;
try {
  say("a throwaway backend is up");
  deploy(backend);
  say("this checkout is on it");
  const admin = signedIn(backend, null);
  const specs = await spec();
  const companies = [];
  for (const name of wanted) companies.push(await profile(backend, admin, name, specs));
  if (!process.env.ONLY_PROFILES) {
    companies.push(await collisions(backend, admin, specs));
    await workers(admin, companies);
    await killed(backend, admin, companies);
    // Two companies side by side: an Owner of one asking for the other's.
    const [a, b] = companies.slice(-2);
    const crossed = await Promise.allSettled(["recurring:overview", "recurring:plans", "recurring:issues"].map((name) => a.owner.query(name, { companyId: b.companyId, asOf: Date.now(), paginationOpts: { numItems: 5, cursor: null } })));
    must("no Owner reaches another company", crossed.every((one) => one.status === "rejected"), `${crossed.length} refused`);
  }
  report.totals = Object.fromEntries(await Promise.all(["customers", "servicePlans", "jobs", "invoices", "recurringPlanIndex"].map(async (table) => [table, await counts(admin, table)])));
} catch (error) {
  code = 1;
  report.failures.push(String(error.stack ?? error).slice(0, 1_500));
  console.error(String(error.data?.message ?? error.stack ?? error).slice(0, 2_500));
} finally {
  if (!process.env.KEEP) stop(backend);
}
report.seconds = Math.round((Date.now() - began) / 1000);
if (process.env.REPORT) writeFileSync(path.resolve(process.env.REPORT), `${JSON.stringify(report, null, 2)}\n`);
say(report.failures.length ? `${report.failures.length} FAILED` : "all of it held");
process.exitCode = code || (report.failures.length ? 1 : 0);
