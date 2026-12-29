/**
 * @vitest-environment edge-runtime
 *
 * Payment Protection under pressure (docs/finance/payment-protection.md, "Stress"): the same request many times at once, two
 * different ones racing, a worker lost at every boundary, notices in any order, and sweeps past their page size across
 * companies. After every run the ledger is compared with the provider's own books. Deterministic: every random choice comes
 * from a printed seed. Convex runs each mutation as one serializable transaction; here they are interleaved between
 * transactions, which is where a deployment interleaves them too. It isn't a measure of a deployment's speed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, type T } from "../tests/harness";
import { bookProtected, HOUR, PROTECT_ENV, soon, type Protected } from "../tests/protectionHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 120_000 });
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  bank();
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});
function bank() {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
}
const due = (b: Protected) => b.startsAt - 48 * HOUR;

/** Small, fast and the same everywhere (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffled = <X>(items: X[], next: () => number): X[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

/** One booked $300 visit, copied as it stood, so a race costs a copy and not a booking. */
type Snapshot = { hold: Doc<"paymentHolds">; authorization: Doc<"paymentAuthorizations">; invoice: Doc<"invoices">; job: Doc<"jobs">; deposit: Doc<"payments"> };
async function template(at: "scheduled" | "authorized") {
  const b = await bookProtected(stripe);
  if (at === "authorized") await b.to(due(b) + 1000);
  const { hold, authorization, invoice, job, deposit } = await b.t.run(async (ctx) => {
    const hold = (await ctx.db.query("paymentHolds").collect())[0]!;
    return { hold, authorization: (await ctx.db.get(hold.authorizationId))!, invoice: (await ctx.db.get(b.invoiceId))!, job: (await ctx.db.get(b.jobId))!, deposit: (await ctx.db.query("payments").collect()).find((p) => p.status === "succeeded")! };
  });
  return { b, from: { hold, authorization, invoice, job, deposit } };
}
const bare = <D extends { _id: unknown; _creationTime: number }>({ _id, _creationTime, ...rest }: D) => (void _id, void _creationTime, rest);
let copies = 0;
/** The visit was done and a person closed it, written down without the review screen. */
const reviewed = async (b: Protected, copies: { jobId: Id<"jobs"> }[]) =>
  b.t.run(async (ctx) => {
    const by = (await ctx.db.query("members").collect()).find((row) => row.companyId === b.c.companyId)!._id;
    for (const copy of copies) await ctx.db.patch(copy.jobId, { status: "completed", completionReview: { decision: "closed", by, at: Date.now() } });
  });
/** Another customer's visit like it, with a hold of its own at the provider when there is one. */
async function another(t: T, from: Snapshot, patch: { companyId?: Id<"companies"> } = {}) {
  copies += 1;
  let intentId = from.hold.intentId;
  if (intentId) {
    const pi = stripe.state.intents.get(intentId)!;
    intentId = `pi_copy${copies}`;
    stripe.state.intents.set(intentId, { ...pi, id: intentId, metadata: { ...pi.metadata } });
  }
  return t.run(async (ctx) => {
    const own = patch.companyId ? { companyId: patch.companyId } : {};
    const jobId = await ctx.db.insert("jobs", { ...bare(from.job), ...own });
    const invoiceId = await ctx.db.insert("invoices", { ...bare(from.invoice), ...own, jobId, publicId: `copy-${copies}`, bookingSessionId: undefined, protection: undefined });
    await ctx.db.insert("payments", { ...bare(from.deposit), ...own, invoiceId, clientKey: `copy-${copies}`, stripe: { ...from.deposit.stripe!, paymentIntentId: `pi_deposit${copies}` } });
    const authorizationId = await ctx.db.insert("paymentAuthorizations", { ...bare(from.authorization), ...own, scope: { kind: "invoice", invoiceId } });
    const holdId = await ctx.db.insert("paymentHolds", { ...bare(from.hold), ...own, jobId, invoiceId, authorizationId, ...(intentId ? { intentId } : {}) });
    await ctx.db.patch(invoiceId, { protection: { holdId, stage: from.hold.state === "scheduled" ? "scheduled" : "held" } });
    return { holdId, jobId, invoiceId, authorizationId, intentId };
  });
}
type Copy = Awaited<ReturnType<typeof another>>;

/** Everything still asked for finishes: alarms, lost workers' leases, then the sweep, for as long as that takes. */
async function quiet(t: T, minutes = 45) {
  for (let i = 0; i < minutes / 5; i += 1) {
    vi.advanceTimersByTime(5 * 60_000);
    await soon(t);
    await t.mutation(internal.paymentHolds.sweep, {});
    await soon(t);
  }
}

/** What must be true of one obligation however it got there. The provider's books are read from the provider's side. */
async function truth(t: T, copy: Copy) {
  const row = await t.run(async (ctx) => {
    const hold = (await ctx.db.get(copy.holdId))!;
    const invoice = (await ctx.db.get(copy.invoiceId))!;
    const payments = await ctx.db.query("payments").withIndex("by_company_invoice", (q) => q.eq("companyId", hold.companyId).eq("invoiceId", invoice._id)).collect();
    return { hold, invoice, payments };
  });
  const own = [...stripe.state.intents.values()].filter((pi) => pi.manual && (pi.id === copy.intentId || pi.metadata.selestial_hold === copy.holdId));
  const taken = own.filter((pi) => pi.status === "succeeded").reduce((sum, pi) => sum + pi.received!, 0);
  const reserved = own.filter((pi) => pi.status === "requires_capture").length;
  const fromHold = row.payments.filter((p) => p.holdId && p.status === "succeeded").reduce((sum, p) => sum + p.amountCents, 0);
  // Never two at once, never taken without being written down, never written down without being taken.
  expect(reserved).toBeLessThanOrEqual(1);
  expect(own.filter((pi) => pi.status === "succeeded").length).toBeLessThanOrEqual(1);
  expect(fromHold).toBe(taken);
  expect(row.invoice.totals.paidCents).toBe(row.payments.filter((p) => p.status === "succeeded").reduce((sum, p) => sum + p.amountCents, 0));
  if (row.hold.state === "captured") expect(taken).toBeGreaterThan(0);
  if (["authorized", "expiring"].includes(row.hold.state)) expect(reserved).toBe(1);
  if (["released", "expired", "not_needed", "scheduled", "failed", "action_required"].includes(row.hold.state)) expect(reserved).toBe(0);
  return { ...row, taken, reserved };
}

describe("the same request a hundred times at once", () => {
  it("places one hold, then collects it once", async () => {
    const { b, from } = await template("scheduled");
    const copy = await another(b.t, from);
    vi.setSystemTime(due(b) + 1000);
    await Promise.all(Array.from({ length: 100 }, () => b.t.mutation(internal.paymentHolds.lookAt, { holdId: copy.holdId })));
    await soon(b.t);
    expect(await truth(b.t, copy)).toMatchObject({ hold: { state: "authorized", attempts: 1 }, reserved: 1 });

    vi.setSystemTime(b.startsAt + HOUR);
    await b.t.run((ctx) => ctx.db.patch(copy.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: copy.jobId, decision: "close" });
    await Promise.all(Array.from({ length: 100 }, (_, i) => (i % 2 ? b.t.mutation(internal.financeAutopay.run, { invoiceId: copy.invoiceId }) : b.c.as.mutation(api.financeAutopay.chargeNow, { companyId: b.c.companyId, invoiceId: copy.invoiceId }))));
    await quiet(b.t, 5);
    const done = await truth(b.t, copy);
    expect(done).toMatchObject({ hold: { state: "captured", capturedCents: 22500 }, invoice: { status: "paid", totals: { paidCents: 30000, balanceCents: 0 } }, taken: 22500 });
    expect(stripe.state.calls.filter((call) => call.path === `/v1/payment_intents/${done.hold.intentId}/capture`)).toHaveLength(1);
  });
});

describe("two things racing, 50 times each", () => {
  const RUNS = 50;
  const close = async (b: Protected, copy: Copy) => {
    await b.t.run((ctx) => ctx.db.patch(copy.jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    return b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: copy.jobId, decision: "close" });
  };
  /** Runs both, one a few steps into the other, in an order and at a depth the seed chooses. */
  async function race(name: string, at: "scheduled" | "authorized", first: (b: Protected, copy: Copy) => Promise<unknown>, second: (b: Protected, copy: Copy) => Promise<unknown>, after: (row: Awaited<ReturnType<typeof truth>>, b: Protected) => void, before: Partial<Doc<"jobs">> = {}) {
    const { b, from } = await template(at);
    const next = random(20261229);
    const ends: Record<string, number> = {};
    for (let run = 0; run < RUNS; run += 1) {
      const copy = await another(b.t, { ...from, job: { ...from.job, ...before } });
      const [one, two] = next() < 0.5 ? [first, second] : [second, first];
      const steps = Math.floor(next() * 4);
      const racing = one(b, copy).catch(() => null);
      for (let i = 0; i < steps; i += 1) {
        vi.advanceTimersByTime(1);
        await Promise.resolve();
      }
      await Promise.all([racing, two(b, copy).catch(() => null)]);
      await soon(b.t);
      await soon(b.t);
      try {
        const row = await truth(b.t, copy);
        ends[row.hold.state] = (ends[row.hold.state] ?? 0) + 1;
        after(row, b);
      } catch (error) {
        throw new Error(`${name}, run ${run} of seed 20261229: ${(error as Error).message}`);
      }
    }
    return ends;
  }

  it("closing the visit and cancelling it", async () => {
    // The crew has reported it done. Then a person closes it in the moment another calls it off.
    const ends = await race("close/cancel", "authorized", (b, copy) => b.c.as.mutation(api.jobs.reviewCompletion, { companyId: b.c.companyId, jobId: copy.jobId, decision: "close" }), (b, copy) => b.c.as.mutation(api.jobs.cancel, { companyId: b.c.companyId, jobId: copy.jobId, reason: "The customer called it off." }), (row) => {
      expect(["captured", "released"]).toContain(row.hold.state);
      expect(row.taken).toBe(row.hold.state === "captured" ? 22500 : 0);
      expect(row.reserved).toBe(0);
    }, { status: "in_progress", completionReportedAt: NOW });
    expect(ends.captured).toBeGreaterThan(5);
    expect(ends.released).toBeGreaterThan(5);
  });

  it("collecting and releasing the hold", async () => {
    const ends = await race("collect/release", "authorized", async (b, copy) => {
      await reviewed(b, [copy]);
      return b.t.mutation(internal.financeAutopay.run, { invoiceId: copy.invoiceId });
    }, async (b, copy) => {
      // The other way money is let go: the Owner releases it.
      const hold = await b.t.run((ctx) => ctx.db.get(copy.holdId));
      return b.c.as.mutation(api.paymentHolds.release, { companyId: b.c.companyId, holdId: hold!._id, reason: "The customer pays another way.", askByLink: true });
    }, (row) => {
      expect(["captured", "released"]).toContain(row.hold.state);
      expect(row.taken).toBe(row.hold.state === "captured" ? 22500 : 0);
      expect(row.reserved).toBe(0);
    });
    // Each side really wins some of the time, or this raced nothing.
    expect(ends.captured).toBeGreaterThan(5);
    expect(ends.released).toBeGreaterThan(5);
  });

  it("paying by link and collecting by itself", async () => {
    await race("link/collect", "authorized", async (b, copy) => {
      const token = (await b.t.run(async (ctx) => payToken((await ctx.db.get(copy.invoiceId))!)))!;
      return b.t.mutation(api.pay.start, { token, amountCents: 22500, clientKey: `race-link-${copy.invoiceId}`.slice(0, 60) });
    }, close, (row) => {
      expect(row).toMatchObject({ hold: { state: "captured" }, taken: 22500, invoice: { totals: { paidCents: 30000, balanceCents: 0 } } });
      expect(row.payments.filter((p) => p.status === "succeeded")).toHaveLength(2);
    });
  });

  it("finishing the visit and moving it", async () => {
    await race("complete/reschedule", "authorized", close, async (b, copy) => {
      const job = (await b.t.run((ctx) => ctx.db.get(copy.jobId)))!;
      const to = { startsAt: job.startsAt + 24 * HOUR, endsAt: job.endsAt + 24 * HOUR };
      const preview = await b.c.as.query(api.jobs.reschedulePreview, { companyId: b.c.companyId, jobId: copy.jobId, ...to });
      return b.c.as.mutation(api.jobs.reschedule, { companyId: b.c.companyId, jobId: copy.jobId, ...to, version: preview.version });
    }, (row) => {
      expect(["captured", "authorized"]).toContain(row.hold.state);
      expect(row.taken + (row.reserved ? 22500 : 0)).toBe(22500);
    });
  });

  it("taking the permission back and trying the hold again", async () => {
    await race("withdraw/retry", "scheduled", async (b, copy) => {
      await b.t.run((ctx) => ctx.db.patch(copy.holdId, { dueAt: Date.now() - 1, nextActionAt: Date.now() - 1 }));
      return b.t.mutation(internal.paymentHolds.lookAt, { holdId: copy.holdId });
    }, async (b, copy) => b.c.as.mutation(api.financeAutopay.stopForInvoice, { companyId: b.c.companyId, invoiceId: copy.invoiceId }), (row) => {
      // However it went, nothing stays held without a permission.
      expect(["not_needed", "released"]).toContain(row.hold.state);
      expect(row).toMatchObject({ taken: 0, reserved: 0 });
    });
  });
});

describe("a worker lost at every boundary", () => {
  it.each(["claimed", "asked", "answered"] as const)("finishes the one request when it stops right after it was %s", async (at) => {
    for (const kind of ["authorize", "capture", "release"] as const) {
      bank();
      const { b, from } = await template(kind === "authorize" ? "scheduled" : "authorized");
      const copy = await another(b.t, from);
      // The worker is taken away at this boundary: its scheduled run never happens, or its answer never arrives.
      const path = kind === "authorize" ? /^POST \/v1\/payment_intents$/ : kind === "capture" ? /\/capture$/ : /\/cancel$/;
      if (at !== "claimed") stripe.state.losses.push({ path, when: at === "asked" ? "before" : "after" });
      if (kind === "authorize") {
        vi.setSystemTime(due(b) + 1000);
        await b.t.mutation(internal.paymentHolds.lookAt, { holdId: copy.holdId });
      } else if (kind === "capture") {
        await reviewed(b, [copy]);
        await b.t.mutation(internal.financeAutopay.run, { invoiceId: copy.invoiceId });
      } else await b.c.as.mutation(api.paymentHolds.release, { companyId: b.c.companyId, holdId: copy.holdId, reason: "Paid another way.", askByLink: false });
      if (at === "claimed") {
        const operation = await b.t.run(async (ctx) => (await ctx.db.query("holdOperations").collect()).find((op) => op.holdId === copy.holdId)!);
        // Claimed by a worker that then stopped: its lease is all that is left of it.
        await b.t.mutation(internal.paymentHolds.begin, { operationId: operation._id, lease: 1 });
        await b.t.run((ctx) => ctx.db.patch(operation._id, { lease: 1 }));
      }
      await quiet(b.t, 20);
      const row = await truth(b.t, copy);
      expect(row.hold.state, `${kind} lost when ${at}`).toBe({ authorize: "authorized", capture: "captured", release: "released" }[kind]);
      expect(row.hold.attempts).toBe(1);
    }
  });
});

describe("notices in any order", () => {
  it("ends where the provider did, for 100 seeds of repeated, late and shuffled events", async () => {
    const { b, from } = await template("authorized");
    const types = ["payment_intent.succeeded", "payment_intent.processing", "payment_intent.payment_failed", "payment_intent.canceled", "payment_intent.amount_capturable_updated", "charge.captured", "charge.expired"];
    for (let seed = 1; seed <= 100; seed += 1) {
      const next = random(seed);
      const copy = await another(b.t, from);
      const end = (["captured", "released", "held"] as const)[Math.floor(next() * 3)]!;
      const events = shuffled(types.flatMap((type) => Array.from({ length: 1 + Math.floor(next() * 3) }, (_, i) => ({ id: `evt_${seed}_${type}_${i % 2}`, type }))), next);
      const turn = Math.floor(next() * events.length);
      for (const [i, event] of events.entries()) {
        // Somewhere in the middle of the notices, the thing they are about really happens.
        if (i === turn && end !== "held") Object.assign(stripe.state.intents.get(copy.intentId!)!, end === "captured" ? { status: "succeeded", received: 22500, fee: 700 } : { status: "canceled" });
        const body = JSON.stringify({ id: event.id, type: event.type, account: from.hold.accountId, livemode: false, data: { object: { id: copy.intentId, object: "payment_intent" } } });
        await b.t.fetch("/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": await signForTests("whsec_booking_tests", body, Math.floor(Date.now() / 1000)) } });
        if (next() < 0.4) await soon(b.t);
      }
      await soon(b.t);
      const hold = (await b.t.run((ctx) => ctx.db.get(copy.holdId)))!;
      // The last word is read from the provider, as the sweep does when every notice was a repeat.
      await b.t.action(internal.paymentHolds.check, { holdId: hold._id });
      await soon(b.t);
      const row = await truth(b.t, copy);
      expect(row.hold.state, `seed ${seed}`).toMatch(end === "held" ? /authorized|expiring/ : new RegExp(end));
      expect(row.taken, `seed ${seed}`).toBe(end === "captured" ? 22500 : 0);
    }
  });
});

describe("the sweep", () => {
  it.each([99, 100, 101, 199, 200, 201, 1001])("reaches every one of %i due holds in ten companies while the clock moves between pages", async (count) => {
    const { b, from } = await template("scheduled");
    const companies = await b.t.run(async (ctx) => {
      const own = (await ctx.db.get(b.c.companyId))!;
      const ids = [b.c.companyId];
      for (let i = 1; i < 10; i += 1) ids.push(await ctx.db.insert("companies", { ...bare(own), name: `Company ${i}` }));
      return ids;
    });
    await b.t.run((ctx) => ctx.db.patch(from.hold._id, { nextActionAt: undefined }));
    // Unevenly spread, all due, with nothing to hold for: looking at one ends it, which is what shows it was looked at.
    const ids = await b.t.run(async (ctx) => {
      const out: Id<"paymentHolds">[] = [];
      for (let i = 0; i < count; i += 1) {
        const companyId = companies[i % 10 < 6 ? 0 : i % 10]!;
        out.push(await ctx.db.insert("paymentHolds", { ...bare(from.hold), companyId, letGo: { at: 1, reason: "Swept.", thenAsk: false }, nextActionAt: NOW - 1000 - (i % 7), revision: 1 }));
      }
      return out;
    });
    // Asked once. Every later page is its own scheduled step, with the clock moving on in between.
    await b.t.mutation(internal.paymentHolds.sweep, { before: NOW - 1 });
    for (let i = 0; i < Math.ceil(count / 100) + 3; i += 1) {
      vi.advanceTimersByTime(60_000);
      await b.t.finishInProgressScheduledFunctions();
    }
    const states = await b.t.run(async (ctx) => Promise.all(ids.map(async (id) => (await ctx.db.get(id))!.state)));
    expect(states.filter((state) => state !== "not_needed")).toHaveLength(0);
    // Each once: one event for each hold.
    const events = await b.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((e) => e.type === "payment_hold.not_needed").length);
    expect(events).toBe(count);
  });
});

describe("a sweep whose first page all goes wrong", () => {
  it("still holds the ones on the last page, and leaves one task for each that failed", async () => {
    const { b, from } = await template("scheduled");
    const copies: Copy[] = [];
    for (let i = 0; i < 201; i += 1) copies.push(await another(b.t, from));
    const due = from.hold.dueAt;
    vi.setSystemTime(due + 1000);
    // In the order the sweep reads them: the first hundred are refused by the bank for good, one more is lost on the way.
    await b.t.run(async (ctx) => {
      await ctx.db.patch(from.hold._id, { nextActionAt: undefined });
      for (const [i, copy] of copies.entries()) await ctx.db.patch(copy.holdId, { nextActionAt: due - 1000 + i });
    });
    stripe.state.holds.answers = Array.from({ length: 100 }, () => ({ decline: "stolen_card" }));
    await b.t.mutation(internal.paymentHolds.sweep, { before: due + 1000 });
    for (let i = 0; i < 12; i += 1) await soon(b.t);
    const rows = await b.t.run(async (ctx) => Promise.all(copies.map(async (copy) => (await ctx.db.get(copy.holdId))!)));
    const count = (state: string) => rows.filter((row) => row.state === state).length;
    expect([count("action_required"), count("authorized"), rows.length]).toEqual([100, 101, 201]);
    expect(stripe.holdBooks().reserved).toHaveLength(101);
    const tasks = await b.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.key?.startsWith("hold:")).map((task) => task.key));
    expect(new Set(tasks).size).toBe(tasks.length);
    expect(new Set(tasks)).toEqual(new Set(rows.filter((row) => row.state === "action_required").map((row) => `hold:${row._id}`)));
  });
});

describe("one company with 200 visits", () => {
  it("holds and collects every one of them, to the cent", async () => {
    const { b, from } = await template("scheduled");
    const copies: Copy[] = [];
    for (let i = 0; i < 200; i += 1) copies.push(await another(b.t, from));
    vi.setSystemTime(due(b) + 1000);
    await b.t.run(async (ctx) => { for (const copy of copies) await ctx.db.patch(copy.holdId, { nextActionAt: Date.now() - 120_000 }); });
    await quiet(b.t, 10);
    vi.setSystemTime(b.startsAt + HOUR);
    await reviewed(b, copies);
    for (const copy of copies) await b.t.mutation(internal.financeAutopay.run, { invoiceId: copy.invoiceId });
    await quiet(b.t, 10);
    let paid = 0;
    for (const copy of copies) paid += (await truth(b.t, copy)).invoice.totals.paidCents;
    expect(paid).toBe(200 * 30000);
    expect(stripe.holdBooks().taken.reduce((a, x) => a + x, 0)).toBe(200 * 22500);
  });
});
