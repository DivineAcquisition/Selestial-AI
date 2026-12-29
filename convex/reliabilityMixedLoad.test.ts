/**
 * Three companies working at once for as long as it is asked to (docs/reliability/44-stress-pass.md): one busy company with
 * 500 customers, 50 cleaners and 2,000 visits, and two small ones. Customers book and pay, cleaners answer and work their
 * visits, offices cancel, close and refund, Owners read their screens, Stripe sends notices twice and late and loses answers,
 * and the scheduled jobs run beside them. Every company's books are checked as it goes, then the load stops and whatever was
 * still waiting has to finish.
 *
 *   MIXED_SECONDS=600 MIXED_SEED=7 MIXED_OUT=report.json npx vitest run convex/reliabilityMixedLoad.test.ts
 *
 * In the ordinary suite it runs a short, small version. Times are of the app's functions in memory on this machine: good for
 * comparing one version with another here, and no measure of Convex's own speed or limits.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ALPHA, BETA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, readyMessaging, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { mockOutbox } from "./lib/messaging/provider";

const clock = performance.now.bind(performance);
const SECONDS = Number(process.env.MIXED_SECONDS ?? 0);
const STEPS = SECONDS ? Infinity : 60;
const SEED = Number(process.env.MIXED_SEED ?? 7);
const BIG = SECONDS ? { customers: 500, cleaners: 50, visits: 2000 } : { customers: 20, cleaners: 5, visits: 60 };
const MINUTE = 60_000;
const DEPOSIT = { id: "deposit", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
const SMALL = { owner: "owner-small", account: "Small Shop LLC", name: "Small Shop", handle: "small-shop", color: "#7a3f0f", phone: "(617) 555-0300" };
vi.setConfig({ testTimeout: SECONDS ? SECONDS * 3000 + 600_000 : 120_000 });

let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, MESSAGING_PROVIDER: "mock", EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
  mockOutbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

type Shop = BookingCompany & { account: string; cleaners: number };
const percentile = (rows: number[], p: number) => rows.length ? Math.round([...rows].sort((a, b) => a - b)[Math.min(rows.length - 1, Math.ceil((p / 100) * rows.length) - 1)]! * 10) / 10 : null;

it("keeps every company's visits, crews and money right under a mixed load, and finishes what is waiting once it stops", async () => {
  let state = SEED;
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
  const t = start();
  const soon = async (ms = 5) => { for (let i = 0; i < 4; i += 1) { vi.advanceTimersByTime(ms); await t.finishInProgressScheduledFunctions(); } };
  const shops: Shop[] = [];
  for (const [input, cleaners] of [[ALPHA, 6], [BETA, 3], [SMALL, 1]] as const) {
    const c = await bookingCompany(t, { ...input, cleaners, everyDay: true });
    const account = await connectStripe(c, stripe, () => soon());
    await choosePolicy(c, DEPOSIT);
    await readyMessaging(t, c.companyId, input.name);
    await t.run(async (ctx) => {
      const rows = (await ctx.db.query("cleaners").collect()).filter((row) => row.companyId === c.companyId);
      for (const [i, row] of rows.entries()) await ctx.db.patch(row._id, { phone: `+1617${shops.length}55${String(1000 + i)}` });
    });
    for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.send_reminder"]) await c.as.mutation(api.permissions.set, { companyId: c.companyId, action, level: "execute" });
    shops.push({ ...c, account, cleaners });
  }
  // The busy company's own history and calendar: other cleaners, other homes, the same tables.
  const busy = shops[0]!;
  const seeded = clock();
  const places: { customerId: Id<"customers">; propertyId: Id<"properties"> }[] = [];
  for (let at = 0; at < BIG.customers; at += 250) places.push(...((await t.mutation(internal.capacitySeed.customers, { companyId: busy.companyId, offset: at, count: Math.min(250, BIG.customers - at) })) as typeof places));
  for (let at = 0; at < BIG.visits; at += 250) await t.mutation(internal.capacitySeed.jobs, { companyId: busy.companyId, places, offset: at, count: Math.min(250, BIG.visits - at), from: NOW - 60 * 24 * 60 * MINUTE, days: 90 });
  await t.run(async (ctx) => {
    // Seeded visits are held by cleaners added for them, not by the six who take online bookings, so capacity stays checkable.
    const own = (await ctx.db.query("cleaners").collect()).filter((row) => row.companyId === busy.companyId).map((row) => row._id);
    const extra: Id<"cleaners">[] = [];
    for (let i = 0; i < BIG.cleaners; i += 1) extra.push(await ctx.db.insert("cleaners", { companyId: busy.companyId, name: `Synthetic Cleaner ${i}`, engagement: "contractor", status: "onboarding", skills: ["standard"], serviceAreas: ["78700"], createdAt: NOW } as never));
    let i = 0;
    for (const row of await ctx.db.query("assignments").collect()) if (row.companyId === busy.companyId && own.includes(row.cleanerId) && row.scope === "Synthetic visit") await ctx.db.patch(row._id, { cleanerId: extra[(i += 1) % extra.length]! });
  });
  const seedMs = Math.round(clock() - seeded);

  const times: Record<string, number[]> = {};
  const count = { attempts: 0, done: 0, refused: 0, faults: [] as string[] };
  const timed = async <R,>(name: string, work: () => Promise<R>): Promise<R | null> => {
    count.attempts += 1;
    const from = clock();
    try {
      const out = await work();
      count.done += 1;
      return out;
    } catch (error) {
      // A refusal carries words for a person. Anything else is a fault.
      if ((error as { data?: unknown }).data === undefined) count.faults.push(`${name}: ${String(error).slice(0, 300)}`);
      count.refused += (error as { data?: unknown }).data === undefined ? 0 : 1;
      return null;
    } finally {
      (times[name] ??= []).push(clock() - from);
    }
  };
  const deliver = async (intentId: string, type = "payment_intent.succeeded") => {
    const account = stripe.state.intents.get(intentId)!.account;
    const body = JSON.stringify({ id: `evt_${intentId}_${type}`, type, account, livemode: false, data: { object: { id: intentId, object: "payment_intent" } } });
    await timed("notice from Stripe", async () => expect((await t.fetch("/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": await signForTests(BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!, body, Math.floor(Date.now() / 1000)) }, body })).status).toBe(200));
  };
  const waiting = () => t.run(async (ctx) => {
    const now = Date.now();
    const rows = (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" || row.state.kind === "inProgress");
    const due = rows.filter((row) => row.scheduledTime <= now);
    return { all: rows.length, due: due.length, oldestMs: due.length ? now - Math.min(...due.map((row) => row.scheduledTime)) : 0, failed: (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "failed").map((row) => `${row.name}: ${JSON.stringify(row.state).slice(0, 200)}`) };
  });

  const crons: [string, () => Promise<unknown>][] = [
    ["dispatch.sweep", () => t.mutation(internal.dispatch.sweep, {})],
    ["dispatchOps.monitor", () => t.mutation(internal.dispatchOps.monitor, {})],
    ["assignments.expireDue", () => t.mutation(internal.assignments.expireDue, {})],
    ["bookingOps.sweep", () => t.mutation(internal.bookingOps.sweep, {})],
    ["financeStripe.reconcile", () => t.mutation(internal.financeStripe.reconcile, {})],
    ["messaging.sweepStuck", () => t.mutation(internal.messaging.sweepStuck, {})],
    ["approvals.expireDue", () => t.mutation(internal.approvals.expireDue, {})],
    ["teamPay.sweep", () => t.mutation(internal.teamPay.sweep, {})],
    ["qualityWork.sweep", () => t.mutation(internal.qualityWork.sweep, {})],
    ["retentionWork.sweep", () => t.mutation(internal.retentionWork.sweep, {})],
    ["operations.tick", () => t.mutation(internal.operations.tick, {})],
  ];
  let step = 0;
  let people = 0;
  const work: [number, string, (c: Shop) => Promise<unknown>][] = [
    [16, "book", async (c) => {
      people += 1;
      const n = people;
      const token = await timed("booking: start", () => startBooking(t, c, "02108", `visitor-${n}`));
      if (!token) return;
      await timed("booking: contact to accepted price", () => toAccepted(t, c, token, { email: `customer${n}@example.com` }));
      await timed("booking: details", () => giveDetails(t, token));
      if (next() < 0.15) stripe.state.losses.push({ path: /POST \/v1\/payment_intents$/, when: next() < 0.5 ? "before" : "after" });
      const clientKey = `mixed-${SEED}-${n}-0000`;
      await timed("booking: pay", () => t.mutation(api.bookingSessions.startPayment, { token, clientKey }));
      if (next() < 0.3) await timed("booking: pay", () => t.mutation(api.bookingSessions.startPayment, { token, clientKey }));
    }],
    [18, "a card goes through", async () => {
      const known = new Set((await t.run((ctx) => ctx.db.query("payments").collect())).filter((row) => row.status === "awaiting_customer" && row.stripe?.clientSecret).map((row) => row.stripe!.paymentIntentId));
      const open = pick([...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method" && known.has(pi.id)));
      if (!open) return;
      stripe.settle(open.id, next() < 0.1 ? "declined" : "succeeded");
      if (open.status !== "succeeded") return deliver(open.id, "payment_intent.payment_failed");
      // The notice may never come; reconciling finds the payment.
      if (next() < 0.85) await deliver(open.id);
      if (next() < 0.4) await deliver(open.id);
      if (next() < 0.2) await deliver(open.id, "payment_intent.processing");
    }],
    [14, "a cleaner answers", async (c) => {
      const offer = pick((await t.run((ctx) => ctx.db.query("assignments").withIndex("by_company_status_start", (q) => q.eq("companyId", c.companyId).eq("status", "offered")).collect())));
      if (offer) await timed("cleaner: answer", () => c.as.mutation(api.assignments.recordAnswer, { companyId: c.companyId, assignmentId: offer._id, answer: next() < 0.85 ? "accepted" : "declined" }));
    }],
    [10, "a visit is worked and closed", async (c) => {
      const taken = pick((await t.run((ctx) => ctx.db.query("assignments").withIndex("by_company_status_start", (q) => q.eq("companyId", c.companyId).eq("status", "accepted")).collect())).filter((row) => row.scope !== "Synthetic visit" && !row.checkIn));
      if (!taken) return;
      await t.run((ctx) => ctx.db.patch(taken.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
      await timed("office: close the visit", () => c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId: taken.jobId, decision: "close" }));
      const invoice = (await t.run((ctx) => ctx.db.query("invoices").collect())).find((row) => row.companyId === c.companyId && row.jobId === taken.jobId);
      if (invoice) await timed("office: ask for the rest", () => c.as.mutation(api.finance.requestBalance, { companyId: c.companyId, invoiceId: invoice._id, dueDate: null }));
      if (invoice) await timed("office: record cash", async () => {
        const left = (await t.run((ctx) => ctx.db.get(invoice._id)))!.totals.balanceCents;
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(Date.now());
        return left > 0 ? c.as.mutation(api.finance.recordPayment, { companyId: c.companyId, invoiceId: invoice._id, amountCents: left, method: "cash", receivedOn: today, reference: null, note: null, confirmedReceived: true, clientKey: `cash-${invoice._id}` }) : null;
      });
    }],
    [6, "the office cancels", async (c) => {
      const job = pick((await t.run((ctx) => ctx.db.query("jobs").withIndex("by_company_status_start", (q) => q.eq("companyId", c.companyId).eq("status", "scheduled")).collect())).filter((row) => row.scope !== "Synthetic visit"));
      if (job) await timed("office: cancel", () => c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: job._id, reason: "Mixed load" }));
    }],
    [22, "an Owner reads", async (c) => {
      const asOf = Date.now();
      const read = pick<[string, () => Promise<unknown>]>([
        ["read: Home", () => c.as.query(api.overview.today, { companyId: c.companyId, asOf })],
        ["read: sidebar", () => c.as.query(api.overview.sidebar, { companyId: c.companyId, asOf })],
        ["read: schedule, week", () => c.as.query(api.overview.schedule, { companyId: c.companyId, asOf, view: "week" })],
        ["read: Live Jobs", () => c.as.query(api.fieldOps.day, { companyId: c.companyId, from: asOf - 12 * 60 * MINUTE, to: asOf + 12 * 60 * MINUTE })],
        ["read: Dispatch board, week", () => c.as.query(api.dispatchViews.board, { companyId: c.companyId, from: asOf, to: asOf + 7 * 24 * 60 * MINUTE })],
        ["read: Performance", () => c.as.query(api.performance.revenue, { companyId: c.companyId, asOf, preset: "last_30", comparison: "previous_period", filters: {} })],
        ["read: Approvals", () => c.as.query(api.approvals.list, { companyId: c.companyId })],
      ])!;
      await timed(`${read[0]}${c === busy ? " (busy)" : ""}`, read[1]);
    }],
    [14, "scheduled work", async () => {
      const job = pick(crons)!;
      await timed(`scheduled: ${job[0]}`, job[1]);
    }],
  ];
  const total = work.reduce((sum, row) => sum + row[0], 0);

  /** Every company, on its own: crews, visits, and the money here and at Stripe. */
  const check = async () => {
    for (const c of shops) {
      const got = await records(t, c.companyId);
      const where = `${c.name}, step ${step}, seed ${SEED}`;
      const online = got.jobs.filter((job) => job.scope !== "Synthetic visit" && job.status === "scheduled");
      for (const job of online) expect(online.filter((o) => o.startsAt < job.endsAt && o.endsAt > job.startsAt).length, `${where}: visits at one time`).toBeLessThanOrEqual(c.cleaners);
      const made = got.sessions.filter((row) => row.jobId).map((row) => row.jobId);
      expect(new Set(made).size, `${where}: one visit for each booking`).toBe(made.length);
      const here = got.payments.filter((row) => row.status === "succeeded" && row.source === "stripe");
      const there = [...stripe.state.intents.values()].filter((pi) => pi.account === c.account && pi.status === "succeeded");
      expect(here.length, `${where}: nothing in the books that Stripe didn't take`).toBeLessThanOrEqual(there.length);
      for (const row of here) expect(stripe.state.intents.get(row.stripe!.paymentIntentId!)!.account, `${where}: another company's payment`).toBe(c.account);
      for (const invoice of got.invoices) {
        const paid = got.payments.filter((row) => row.invoiceId === invoice._id && row.status === "succeeded").reduce((sum, row) => sum + row.amountCents, 0);
        expect(invoice.totals.paidCents, `${where}: invoice ${invoice.number}`).toBe(paid);
      }
      const known = new Set<string>([...got.properties.map((row) => row._id), ...(await t.run((ctx) => ctx.db.query("cleaners").collect())).filter((row) => row.companyId === c.companyId).map((row) => row._id)]);
      expect(got.jobs.every((job) => known.has(job.propertyId)), `${where}: a visit at another company's home`).toBe(true);
      const crew = (await t.run((ctx) => ctx.db.query("assignments").collect())).filter((row) => row.companyId === c.companyId) as Doc<"assignments">[];
      expect(crew.every((row) => known.has(row.cleanerId)), `${where}: another company's cleaner`).toBe(true);
      const jobs = new Map(got.jobs.map((job) => [job._id, job]));
      const accepted = new Map<string, number>();
      for (const row of crew.filter((r) => r.status === "accepted")) accepted.set(row.jobId, (accepted.get(row.jobId) ?? 0) + 1);
      for (const [jobId, n] of accepted) expect(n, `${where}: crew on one visit`).toBeLessThanOrEqual(jobs.get(jobId as Id<"jobs">)?.requiredCrew ?? 1);
    }
    const keys = (await t.run((ctx) => ctx.db.query("messages").collect())).map((row) => `${row.companyId}|${row.dedupeKey}`);
    expect(new Set(keys).size, `step ${step}: one message for each reason to write`).toBe(keys.length);
  };

  const began = clock();
  const depth: { at: number; all: number; due: number; oldestMs: number }[] = [];
  while (step < STEPS && (!SECONDS || (clock() - began) / 1000 < SECONDS)) {
    step += 1;
    let roll = next() * total;
    const [, , run] = work.find((row) => (roll -= row[0]) < 0)!;
    await run(pick([busy, busy, ...shops])!);
    // Sometimes several people act before any scheduled work runs, as when a worker is behind.
    if (next() < 0.6) await soon();
    if (next() < 0.25) { vi.advanceTimersByTime(Math.floor(next() * 25) * MINUTE); await soon(); }
    if (step % (SECONDS ? 40 : 15) === 0) { await check(); const now = await waiting(); depth.push({ at: step, all: now.all, due: now.due, oldestMs: now.oldestMs }); }
  }
  const loadMs = clock() - began;

  // The load stops. Whatever Stripe took is found, and everything due runs.
  const stopped = await waiting();
  const drainFrom = clock();
  let rounds = 0;
  for (; rounds < 40; rounds += 1) {
    vi.advanceTimersByTime(6 * MINUTE);
    await t.mutation(internal.financeStripe.reconcile, {});
    await t.mutation(internal.bookingOps.sweep, {});
    await soon();
    const here = (await t.run((ctx) => ctx.db.query("payments").collect())).filter((row) => row.status === "succeeded" && row.source === "stripe").length;
    if (here === [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded").length && (await waiting()).due === 0) break;
  }
  await check();
  const end = await waiting();
  const sessions = await t.run((ctx) => ctx.db.query("bookingSessions").collect());
  const payments = await t.run((ctx) => ctx.db.query("payments").collect());
  const took = [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded");
  const report = {
    seed: SEED, steps: step, loadSeconds: Math.round(loadMs / 1000), seedSeconds: Math.round(seedMs / 1000), profile: { ...BIG, companies: shops.length }, fakeHours: Math.round((Date.now() - NOW) / 3_600_000),
    attempts: count.attempts, done: count.done, refused: count.refused, faults: count.faults,
    bookings: { started: people, confirmed: sessions.filter((row) => row.status === "confirmed" || row.jobId).length }, payments: { atStripe: took.length, inTheBooks: payments.filter((row) => row.status === "succeeded" && row.source === "stripe").length, cents: took.reduce((sum, pi) => sum + pi.amount, 0) },
    queue: { atStop: { all: stopped.all, due: stopped.due, oldestMs: stopped.oldestMs }, deepest: Math.max(0, ...depth.map((row) => row.due)), drainRounds: rounds + 1, drainMs: Math.round(clock() - drainFrom), atEnd: { all: end.all, due: end.due }, failed: end.failed },
    ms: Object.fromEntries(Object.entries(times).sort().map(([name, rows]) => [name, { n: rows.length, first: Math.round(rows[0]! * 10) / 10, p50: percentile(rows, 50), p95: rows.length >= 20 ? percentile(rows, 95) : null, p99: rows.length >= 100 ? percentile(rows, 99) : null }])),
  };
  if (process.env.MIXED_OUT) writeFileSync(process.env.MIXED_OUT, JSON.stringify(report, null, 1));
  if (SECONDS) console.log(JSON.stringify({ ...report, ms: undefined }));

  expect(count.faults, `seed ${SEED}`).toEqual([]);
  expect(end.failed, "no scheduled work failed").toEqual([]);
  expect(end.due, "nothing due is still waiting").toBe(0);
  // Money Stripe took is in the books, and behind each payment is a booking or a person.
  expect(payments.filter((row) => row.status === "succeeded" && row.source === "stripe").map((row) => row.amountCents).sort()).toEqual(took.map((pi) => pi.amount).sort());
  for (const row of payments.filter((p) => p.status === "succeeded" && p.source === "stripe")) {
    const session = sessions.find((s) => s.invoiceId === row.invoiceId);
    expect(["confirmed", "needs_attention", "cancelled"], `payment ${row._id} is behind a booking that is ${session?.status}`).toContain(session?.status);
  }
});
