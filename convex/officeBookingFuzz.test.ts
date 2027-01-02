/**
 * @vitest-environment edge-runtime
 *
 * Bookings the office takes, in any order: several customers wanting the same two cleaners, deposits, changed prices, approvals,
 * moved times, cancellations and holds that run out. After every step: a visit exists exactly when its booking is confirmed,
 * nothing is confirmed without its deposit or for a time that has passed, no more crew is promised than there is, and a
 * cancelled booking leaves nothing the customer could still pay.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, NOW, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const HOUR = 60 * 60 * 1000;
const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const CREW = 2;
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("office bookings, in any order", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it.each(SEEDS)("keeps visits, money and crew true (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    for (let i = 0; i < CREW; i += 1) {
      const cleanerId = await dispatchCleaner(as, companyId, `Cleaner ${i + 1}`);
      await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 18 * 60 })) });
    }
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const office = await addMember(t, as, companyId, "office-1", "office");
    const places: { customerId: Id<"customers">; propertyId: Id<"properties"> }[] = [];
    for (let i = 0; i < 4; i += 1) {
      const customerId = await as.mutation(api.customers.create, { companyId, name: `Client ${i}`, kind: "home", email: `client${i}@example.com` });
      places.push({ customerId, propertyId: await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: `${i + 1} Elm St`, city: "Austin", region: "TX", postalCode: "78701" } }) });
    }
    const read = () => t.run(async (ctx) => ({
      bookings: await ctx.db.query("bookings").collect(), jobs: await ctx.db.query("jobs").collect(), invoices: await ctx.db.query("invoices").collect(),
      holds: (await ctx.db.query("capacityHolds").collect()).filter((row) => row.status === "held" && row.expiresAt > Date.now()),
      approvals: (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending"),
    }));
    const slotAt = () => { const day = new Date(Date.now()); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + Math.floor(next() * 5), pick([15, 17, 19])!); };
    const confirmedAt = new Map<string, number>();
    const done: string[] = [];
    let refusals = 0;
    for (let n = 0; n < STEPS; n += 1) {
      const was = await read();
      const booking = pick(was.bookings.filter((row) => row.status === "requested" || row.status === "awaiting" || next() < 0.15));
      const who = pick([["owner", as], ["owner", as], ["manager", manager], ["office", office]] as const)!;
      const roll = next();
      let name = "";
      let work: (() => Promise<unknown>) | null = null;
      if (roll < 0.24 || !booking) {
        const place = pick(places)!;
        const policy = pick(["deposit", "deposit", "full", "after_service"] as const)!;
        const at = slotAt();
        const date = new Date(at - 6 * HOUR);
        const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", ...place, bookingKind: "one_time" });
        const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: {
          service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: date.toISOString().slice(0, 10), arrivalMinute: date.getUTCHours() * 60, windowMinutes: 60, ...(next() < 0.15 ? { proposed: true } : {}) },
          payment: { policy, ...(policy === "deposit" ? { depositCents: 5000 } : {}) }, ...(next() < 0.25 ? { override: { priceCents: 12000, reason: "Asked" } } : {}) } });
        name = `book ${policy}`;
        work = () => who[1].mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: next() < 0.5 });
      } else if (roll < 0.36) { name = "confirm"; work = () => who[1].mutation(api.bookings.confirmNow, { companyId, bookingId: booking._id }); }
      else if (roll < 0.46) { const startsAt = slotAt(); name = "move"; work = () => who[1].mutation(api.bookings.setTime, { companyId, bookingId: booking._id, startsAt }); }
      else if (roll < 0.62) {
        const invoice = was.invoices.find((row) => row._id === booking.invoiceId);
        const amountCents = pick([5000, invoice?.totals.balanceCents ?? 5000, 2000])!;
        if (invoice && amountCents > 0) { const clientKey = `pay-${seed}-${n}-0000`; name = `pay ${amountCents}`; work = () => as.mutation(api.finance.recordPayment, { companyId, invoiceId: invoice._id, amountCents, method: "cash", receivedOn: new Date().toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey }); }
      } else if (roll < 0.72) { name = "cancel"; work = () => who[1].mutation(api.bookings.cancel, { companyId, bookingId: booking._id, reason: "Changed their mind" }); }
      else if (roll < 0.84) { const approval = pick(was.approvals); if (approval) { const decision = next() < 0.75 ? ("approved" as const) : ("skipped" as const); name = `${decision} ${approval.proposal?.kind}`; work = () => who[1].mutation(api.approvals.decide, { companyId, approvalId: approval._id, decision }); } }
      else if (roll < 0.9) { name = "send again"; work = () => who[1].mutation(api.bookings.resend, { companyId, bookingId: booking._id, clientKey: `send-${n}-00000000` }); }
      else { const hours = pick([1, 7, 26, 50])!; name = `${hours} hours pass`; vi.setSystemTime(Date.now() + hours * HOUR); await t.mutation(internal.bookings.sweep, {}); }
      if (work) {
        const answers = await Promise.allSettled(next() < 0.25 ? [work(), work()] : [work()]);
        for (const answer of answers) if (answer.status === "rejected") {
          refusals += 1;
          if ((answer.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${who[0]}: ${name}), after ${done.slice(-6).join(" > ")}: ${String(answer.reason).slice(0, 500)}`);
        }
        if (answers.every((answer) => answer.status === "rejected")) name += " refused";
      }
      const at = Date.now();
      await settle(t);
      if (name) done.push(`${who[0]} ${name}${booking && !name.startsWith("book") ? ` #${was.bookings.indexOf(booking)}` : ""}`);
      const now = await read();
      const where = `seed ${seed}, step ${n}: ${done.slice(-14).join(" > ")}`;
      now.bookings.forEach((row, i) => {
        const jobs = now.jobs.filter((job) => job._id === row.jobId);
        const invoice = now.invoices.find((one) => one._id === row.invoiceId);
        expect(jobs.length, `${where}: booking #${i} is ${row.status} and has ${jobs.length} visits`).toBe(row.status === "confirmed" ? 1 : 0);
        if (row.status === "confirmed" && !confirmedAt.has(row._id)) {
          confirmedAt.set(row._id, at);
          const due = row.requirements.payment.dueNowCents;
          expect(invoice?.totals.paidCents ?? 0, `${where}: booking #${i} was confirmed without its payment`).toBeGreaterThanOrEqual(due);
          expect(row.slot.startsAt, `${where}: booking #${i} was confirmed for a time that had passed`).toBeGreaterThanOrEqual(at);
          expect(row.override === undefined || row.override.state === "approved", `${where}: booking #${i} was confirmed at a price nobody approved`).toBe(true);
          expect(jobs[0].priceCents, `${where}: booking #${i}'s visit has another price`).toBe(row.priceCents);
        }
        if (row.status === "cancelled") {
          expect(now.holds.some((hold) => hold.bookingId === row._id), `${where}: cancelled booking #${i} still holds its time`).toBe(false);
          if (invoice && invoice.totals.paidCents === 0) expect(invoice.status, `${where}: cancelled booking #${i} can still be paid`).toBe("void");
        }
        expect(now.holds.filter((hold) => hold.bookingId === row._id).length, `${where}: booking #${i} holds its time more than once`).toBeLessThanOrEqual(1);
      });
      expect(now.jobs.length, `${where}: a visit belongs to no booking`).toBe(now.bookings.filter((row) => row.status === "confirmed").length);
      const spans = [...now.jobs.map((job) => ({ from: job.startsAt, to: job.endsAt, crew: job.requiredCrew ?? 1 })), ...now.holds.map((hold) => ({ from: hold.startsAt, to: hold.endsAt, crew: hold.crew }))];
      for (const span of spans) expect(spans.filter((other) => other.from <= span.from && other.to > span.from).reduce((sum, other) => sum + other.crew, 0), `${where}: more crew is promised than there is`).toBeLessThanOrEqual(CREW);
    }
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify({ seed, refusals, confirmed: confirmedAt.size, done })}\n`);
  }, 120_000);
});
