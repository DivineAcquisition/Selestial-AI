/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-078, P4-079, P5-012, P5-013): Team Pay and account safety. A late tip is paid once, a cleaner
 * taken off a visit after checking in is kept for review, a company's deletion check finds an open dispute however
 * many payments it has, and ending a lock-down keeps a staff suspension. Each test failed before its repair. Mock
 * providers only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, NOW, seedVisit, staffWith, type T, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const HOUR = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** A completed job worked by the given cleaners, each with a check-in and a completion time (as in teamPay.test.ts). */
async function workedJob(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, crew: { cleanerId: Id<"cleaners"> }[], priceCents = 24000) {
  const place = await dispatchPlace(as, companyId);
  const jobId = await dispatchJob(as, companyId, place, { priceCents });
  await t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    await ctx.db.patch(jobId, { status: "completed", requiredCrew: crew.length });
    for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(a._id, { status: "cancelled" });
    for (const [i, member] of crew.entries()) {
      const checkIn = job.startsAt + 5 * 60_000;
      await ctx.db.insert("assignments", {
        companyId,
        jobId,
        cleanerId: member.cleanerId,
        status: "accepted",
        scope: "x",
        payCents: 12000,
        offeredAt: job.startsAt - 48 * HOUR,
        respondBy: job.startsAt - 24 * HOUR,
        respondedAt: job.startsAt - 47 * HOUR + i,
        role: i === 0 ? "lead" : "support",
        checkIn: { at: checkIn },
        completion: { submittedAt: checkIn + 120 * 60_000, incomplete: false },
      });
    }
  });
  return jobId;
}

async function payFixture() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const rosa = await dispatchCleaner(as, companyId, "Rosa Diaz", { shareBps: 5000 });
  return { t, as, companyId, rosa };
}

type Fixture = Awaited<ReturnType<typeof payFixture>>;
const rowsOf = async (s: Fixture) => (await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "all" })).rows;

describe("Team Pay", () => {
  // Before the repair: a tip that arrived while the job's payment was under way is paid on its own (late tip), and then the
  // original payment is cancelled. The earning goes back to "approved" with the tip folded into its total, and
  // `owedOn` for an approved earning ignores `tipsPaidCents`: the next payment pays the $10 tip a second time
  // ($130 owed, $140 paid in all for a $120 + $10 job).
  it("never pays a late tip twice when the job's own payment is cancelled after the tip was paid", async () => {
    const s = await payFixture();
    const jobId = await workedJob(s.t, s.as, s.companyId, [{ cleanerId: s.rosa }]);
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    let row = (await rowsOf(s))[0];
    expect(row.totalCents).toBe(12000);
    await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });

    // The job's pay is on its way (started, not confirmed).
    const preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.rosa, earningIds: [row.id] });
    const { paymentId: first } = await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.rosa, earningIds: [row.id], method: "zelle", stage: "started", paidOn: null, reference: null, note: null, confirmedPaid: false, bindsTo: preview.bindsTo, clientKey: "review-key-0001" });

    // A $10 cash tip comes in and is paid to Rosa on its own, in cash.
    await s.as.mutation(api.teamPay.recordTip, { companyId: s.companyId, jobId, amountCents: 1000, note: null, confirmedReceived: true });
    row = (await rowsOf(s))[0];
    expect(row.lateTipCents).toBe(1000);
    const late = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.rosa, earningIds: [row.id] });
    expect(late.totalCents).toBe(1000);
    await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.rosa, earningIds: [row.id], method: "cash", stage: "paid", paidOn: "2027-03-01", reference: null, note: null, confirmedPaid: true, bindsTo: late.bindsTo, clientKey: "review-key-0002" });

    // The Zelle transfer for the job itself didn't go: cancelled, and the job is owed again.
    await s.as.mutation(api.teamPay.cancelPayment, { companyId: s.companyId, paymentId: first, reason: "Zelle limit reached" });
    row = (await rowsOf(s))[0];
    if (row.status !== "approved") await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });

    // Rosa is owed the job's $120. The $10 tip already went to her in cash.
    const again = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.rosa, earningIds: [row.id] });
    expect(again.totalCents).toBe(12000);
  });

  // Before the repair: the office can take a cleaner off a visit after she checked in (`assignments.release` checks nothing about
  // check-in), and earnings are worked out only for accepted assignments (lib/finance/teamPay.ts jobCrew). Rosa worked
  // the first hour, went home sick and Maria finished: Rosa gets no earning and nothing is flagged for review.
  it("keeps an earning to review for a cleaner taken off a visit after she checked in and worked", async () => {
    const s = await payFixture();
    const maria = await dispatchCleaner(s.as, s.companyId, "Maria Lopez", { shareBps: 5000 });
    const place = await dispatchPlace(s.as, s.companyId);
    const jobId = await dispatchJob(s.as, s.companyId, place, { priceCents: 24000 });
    const job = (await s.t.run((ctx) => ctx.db.get(jobId)))!;
    const rosaAssignment = await s.t.run(async (ctx) => {
      for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", s.companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(a._id, { status: "cancelled" });
      await ctx.db.patch(jobId, { status: "in_progress" });
      return ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.rosa, status: "accepted", scope: "x", payCents: 12000, offeredAt: job.startsAt - 48 * HOUR, respondBy: job.startsAt - 24 * HOUR, respondedAt: job.startsAt - 47 * HOUR, role: "lead", checkIn: { at: job.startsAt + 5 * 60_000 } });
    });

    // An hour in, Rosa is unwell and goes home; the office takes her off the visit and Maria comes to finish.
    vi.setSystemTime(job.startsAt + HOUR);
    await s.as.mutation(api.assignments.release, { companyId: s.companyId, assignmentId: rosaAssignment, reason: "Rosa felt unwell after an hour and went home." });
    await s.t.run(async (ctx) => {
      for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", s.companyId).eq("jobId", jobId)).collect()) {
        if (a._id !== rosaAssignment && a.status !== "cancelled") await ctx.db.patch(a._id, { status: "cancelled" });
      }
      const checkIn = job.startsAt + 75 * 60_000;
      await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: maria, status: "accepted", scope: "x", payCents: 12000, offeredAt: job.startsAt + 62 * 60_000, respondBy: job.startsAt + 70 * 60_000, respondedAt: job.startsAt + 63 * 60_000, role: "lead", checkIn: { at: checkIn }, completion: { submittedAt: checkIn + 90 * 60_000, incomplete: false } });
      await ctx.db.patch(jobId, { status: "completed" });
    });
    vi.setSystemTime(job.startsAt + 4 * HOUR);
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });

    const earnings = await s.t.run((ctx) => ctx.db.query("earnings").collect());
    expect(earnings.filter((e) => e.cleanerId === maria && e.status !== "void")).toHaveLength(1);
    // Rosa's hour is there for the Owner to pay or to set aside, as for a visit cancelled after check-in (P4-013).
    expect(earnings.filter((e) => e.cleanerId === s.rosa && e.status !== "void")).toHaveLength(1);
  });
});

describe("Company deletion", () => {
  // Before the repair: the "money in flight" precondition reads only the first 2,000 succeeded payments by `updatedAt`
  // (convex/companyDeletion.ts preconditions). A dispute patches `updatedAt` to now, so at a company with 2,000 older
  // payments the payment under dispute is the one left unread: the precondition says "Nothing in flight" and staff
  // may start deleting a company with a card dispute still open.
  it("blocks deleting a company with an open card dispute, however many payments it has taken", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const visit = await seedVisit(as, companyId);
    await t.run(async (ctx) => {
      const invoiceId = await ctx.db.insert("invoices", {
        companyId,
        customerId: visit.customerId,
        status: "paid",
        lines: [{ id: "l1", kind: "service", description: "Clean", quantity: 1, unitCents: 16000, amountCents: 16000, taxable: false }],
        taxRateBps: 0,
        totals: { subtotalCents: 16000, discountCents: 0, taxCents: 0, totalCents: 16000, paidCents: 16000, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 },
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      } as never);
      // About four years of weekly cleanings for ten clients, all settled long ago.
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("payments", { companyId, invoiceId, customerId: visit.customerId, amountCents: 16000, method: "card", source: "stripe", status: "succeeded", clientKey: `old-${i}`, refundedCents: 0, createdAt: 1000 + i, updatedAt: 1000 + i });
      // Last month's payment: the client disputed it with their bank, and the dispute is still open.
      await ctx.db.insert("payments", { companyId, invoiceId, customerId: visit.customerId, amountCents: 16000, method: "card", source: "stripe", status: "succeeded", clientKey: "disputed", refundedCents: 0, dispute: { status: "needs_response", amountCents: 16000, at: NOW }, createdAt: NOW - 1, updatedAt: NOW });
    });
    const { reference } = await as.mutation(api.dataRights.requestCompanyDeletion, { companyId });
    const requestId = await t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    const DESTROYER = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer" };
    await staffWith(t, DESTROYER, ["records.destroy"]);
    const view = await t.withIdentity({ ...DESTROYER, emailVerified: true, fva: [1, 1] }).query(api.companyDeletion.forRequest, { requestId });
    const money = view!.preconditions.find((row) => row.key === "payments")!;
    expect(money.state).toBe("blocking");
    expect(money.detail).toMatch(/1 open dispute/);
  }, 120_000);
});

describe("Restoration", () => {
  // Before the repair: release decides whether staff suspended a company during the lock-down by reading only the company's
  // first 2,000 events since the lock-down (convex/restoration.ts release). A staff suspension of a company the
  // lock-down had already suspended keeps the same `suspendedAt`, so once the company has logged 2,000 other events
  // the staff decision is not seen and release lifts the emergency suspension.
  it("keeps a company suspended when staff suspended it during the lock-down, however busy the company was", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const t = start();
    const STAFF = { subject: "user_staff_restore", email: "staff@selestial.test", name: "Staff" };
    await staffWith(t, STAFF, ["outbound.suspend"]);
    const staff = t.withIdentity({ ...STAFF, emailVerified: true, fva: [1, 1] });
    const busy = await company(t, "owner_c", "Charlie");
    vi.setSystemTime(NOW + 60_000);
    const locked = await t.mutation(internal.restoration.lockDown, { reason: "Restored from the 03:00 backup" });
    // The team keeps working during the lock-down: 2,000 ordinary events.
    await t.run(async (ctx) => {
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("events", { companyId: busy.companyId, type: "job.created", actor: { kind: "system" }, subject: { table: "companies", id: busy.companyId }, subjectId: busy.companyId, at: NOW + 61_000 + i });
    });
    vi.setSystemTime(NOW + 10 * 60_000);
    // Staff suspend Charlie for spam reported during the incident.
    await staff.mutation(api.compliance.setSuspended, { companyId: busy.companyId, suspended: true, note: "Reported for spam during the incident." });
    vi.setSystemTime(NOW + 20 * 60_000);
    await t.mutation(internal.restoration.release, { lockdownId: locked.lockdownId, note: "Reconciled the outbox with Telnyx and Resend, charges with Autumn and Stripe" });
    const charlie = (await t.run((ctx) => ctx.db.get(busy.companyId)))!;
    expect(charlie.suspendedAt).toBeDefined();
  }, 120_000);
});
