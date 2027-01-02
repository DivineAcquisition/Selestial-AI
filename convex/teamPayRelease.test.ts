/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inParts } from "../src/lib/app/in-parts";
import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { signBody } from "./lib/finance/release";

const HOUR = 3_600_000;
const JOB = Date.UTC(2027, 2, 2, 16, 0); // Tue 2 Mar 2027, 10:00 in Chicago
const AFTER = Date.UTC(2027, 2, 9, 15, 0); // the following Tuesday, 09:00 in Chicago
const PERIOD = { from: "2027-03-01", to: "2027-03-07" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AFTER);
  process.env.PAY_RELEASE_TEST_ADAPTER = "on";
  process.env.PAY_RELEASE_TEST_WEBHOOK_SECRET = "test-only-webhook-secret";
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.PAY_RELEASE_TEST_ADAPTER;
  delete process.env.PAY_RELEASE_TEST_WEBHOOK_SECRET;
});

type As = ReturnType<T["withIdentity"]>;

/** A completed job worked by one cleaner, so Team Pay works out their pay (50% of the price). */
async function worked(t: T, as: As, companyId: Id<"companies">, cleanerId: Id<"cleaners">, priceCents: number, startsAt = JOB) {
  const place = await dispatchPlace(as, companyId);
  const jobId = await dispatchJob(as, companyId, place, { priceCents, startsAt, endsAt: startsAt + 2 * HOUR });
  await t.run(async (ctx) => {
    await ctx.db.patch(jobId, { status: "completed", requiredCrew: 1 });
    for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(a._id, { status: "cancelled" });
    const checkIn = startsAt + 5 * 60_000;
    await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: priceCents / 2, offeredAt: startsAt - 48 * HOUR, respondBy: startsAt - 24 * HOUR, respondedAt: startsAt - 47 * HOUR, role: "lead", checkIn: { at: checkIn }, completion: { submittedAt: checkIn + 120 * 60_000, incomplete: false } });
  });
  return jobId;
}

async function payMethod(t: T, companyId: Id<"companies">, cleanerId: Id<"cleaners">, memberId: Id<"members">, status: "recorded" | "confirmed") {
  return t.run((ctx) => ctx.db.insert("payoutPreferences", { companyId, cleanerId, method: "zelle", handle: "rosa@example.test", status, recordedAt: Date.now(), recordedBy: { kind: "member", memberId } }));
}

/** Journey 6: $350 and $230 approved and verified, $120 approved but its pay method isn't verified. */
async function setup(limits = false) {
  const t = start(limits);
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const ownerId = (await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === companyId)!._id))!;
  const c1 = await dispatchCleaner(as, companyId, "Ana Lopez");
  const c2 = await dispatchCleaner(as, companyId, "Ben Ortiz");
  const c3 = await dispatchCleaner(as, companyId, "Cam Reyes");
  await worked(t, as, companyId, c1, 70000);
  await worked(t, as, companyId, c2, 46000);
  await worked(t, as, companyId, c3, 24000);
  await as.mutation(api.teamPay.refresh, { companyId });
  const rows = (await as.query(api.teamPay.overview, { companyId, filter: "all" })).rows;
  await as.mutation(api.teamPay.approveMany, { companyId, items: rows.map((r) => ({ earningId: r.id, bindsTo: r.bindsTo! })) });
  await payMethod(t, companyId, c1, ownerId, "confirmed");
  await payMethod(t, companyId, c2, ownerId, "confirmed");
  await payMethod(t, companyId, c3, ownerId, "recorded");
  const view = () => as.query(api.payRelease.view, { companyId, ...PERIOD, asOf: Date.now() });
  const preview = (cleanerIds: Id<"cleaners">[], route: "outside" | "test_provider" | "live_provider" = "test_provider") => as.query(api.payRelease.preview, { companyId, cleanerIds, ...PERIOD, route, asOf: Date.now() });
  return { t, as, companyId, ownerId, c1, c2, c3, view, preview };
}

type S = Awaited<ReturnType<typeof setup>>;

async function release(s: S, cleanerIds: Id<"cleaners">[], route: "outside" | "test_provider" = "test_provider", clientKey = `key-${Math.random().toString(36).slice(2, 12)}`) {
  const asOf = Date.now();
  const p = await s.as.query(api.payRelease.preview, { companyId: s.companyId, cleanerIds, ...PERIOD, route, asOf });
  return s.as.mutation(api.payRelease.release, { companyId: s.companyId, cleanerIds, ...PERIOD, route, asOf, bindsTo: p.bindsTo, clientKey, confirmed: true, method: route === "outside" ? "zelle" : undefined });
}

const paymentsOf = (s: S) => s.t.run((ctx) => ctx.db.query("teamPayments").collect());
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** Copies of Ana's job from the week, each with its pay in this state, for whoever and whenever. */
async function copies(s: S, cleanerId: Id<"cleaners">, count: number, status: "calculated" | "needs_review" | "approved" | "payment_started" | "paid", at: (i: number) => number, extra: { tipCents?: number; tipsPaidCents?: number } = {}) {
  const without = <R extends { _id: unknown; _creationTime: unknown }>({ _id, _creationTime, ...rest }: R) => (void [_id, _creationTime], rest);
  for (let from = 0; from < count; from += 250)
    await s.t.run(async (ctx) => {
      const like = (await ctx.db.query("earnings").withIndex("by_company_cleaner", (q) => q.eq("companyId", s.companyId).eq("cleanerId", s.c1)).first())!;
      const job = without((await ctx.db.get(like.jobId))!);
      for (let i = from; i < Math.min(from + 250, count); i += 1) {
        const jobId = await ctx.db.insert("jobs", { ...job, startsAt: at(i), endsAt: at(i) + 2 * HOUR });
        await ctx.db.insert("earnings", { ...without(like), jobId, cleanerId, status, jobStartsAt: at(i), totalCents: 1000, approved: { ...like.approved!, totalCents: 1000 }, ...extra });
      }
    });
}

describe("what Team Pay reads at once", () => {
  it.each(["review", "all"] as const)("opens under Convex's limits with thousands of jobs waiting to be reviewed and paid: %s", async (filter) => {
    const s = await setup(true);
    for (const status of ["calculated", "needs_review"] as const) await copies(s, s.c1, 500, status, (i) => JOB - i * 60_000);
    for (const status of ["approved", "payment_started"] as const) await copies(s, s.c2, 1490, status, (i) => JOB - i * 60_000);
    // Paid, with a tip that came after.
    await copies(s, s.c2, 1490, "paid", (i) => JOB - i * 60_000, { tipCents: 700, tipsPaidCents: 0 });
    const team = await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter });
    // Ana's, Ben's and Cam's jobs from the week were approved before.
    expect(team.counts).toMatchObject({ review: 1000, approved: 1493, started: 1490, paid: 1490 });
    expect(team.owed.find((row) => row.cleanerId === s.c2)).toMatchObject({ cleaner: "Ben Ortiz", cents: 23000 + 1490 * 1000 + 1490 * 700 });
  }, 60_000);

  it("lists a tip that came late for a job after the period, and says why it isn't paid with it", async () => {
    const s = await setup();
    await copies(s, s.c2, 1, "paid", () => JOB + 7 * 24 * HOUR - HOUR, { tipCents: 700, tipsPaidCents: 0 });
    const items = (await s.view()).contractors.find((row) => row.cleanerId === s.c2)!.items;
    expect(items.map((item) => [item.date, item.owedCents, item.state, item.why])).toEqual([["2027-03-02", 23000, "ready", null], ["2027-03-09", 700, "excluded", "After this pay period."]]);
  });
});

describe("Team Pay release", () => {
  it("journey 6: period and eligible amounts, a pause, resume without reselecting, and the reviewed total", async () => {
    const s = await setup();
    let view = await s.view();
    expect(view.totals.periodCents).toBe(70000);
    expect(view.totals.readyCents).toBe(58000);
    const cam = view.contractors.find((w) => w.cleanerId === s.c3)!;
    expect(cam.eligible).toBe(false);
    expect(cam.reasons[0]).toMatchObject({ code: "unverified", resolve: expect.stringMatching(/Confirm it on their profile/) });
    // Status and method name only: the handle never reaches the screen.
    expect(JSON.stringify(view)).not.toContain("rosa@example.test");

    // Pause Ana: a person, a reason, a reviewer and a review day. Her pay stays owed.
    const { holdId } = await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.c1, earningIds: [], category: "verification", reason: "Checking the hours on Tuesday's job", reviewerId: s.ownerId, reviewOn: "2027-03-12" });
    view = await s.view();
    expect(view.totals.readyCents).toBe(23000);
    const ana = view.contractors.find((w) => w.cleanerId === s.c1)!;
    expect(ana.holds[0]).toMatchObject({ reason: "Checking the hours on Tuesday's job", reviewOn: "2027-03-12", overdue: false });
    expect(ana.heldCents).toBe(35000);
    // Selecting her while paused leaves her out, with the reason.
    let p = await s.preview([s.c1, s.c2]);
    expect(p.totalCents).toBe(23000);
    expect(p.excluded.map((x) => x.cleanerId)).toEqual([s.c1]);

    // Resuming selects nobody: the Owner chooses her again.
    expect(await s.as.mutation(api.payRelease.resume, { companyId: s.companyId, holdId, note: "Hours checked" })).toMatchObject({ selected: [] });
    p = await s.preview([s.c2]);
    expect(p.totalCents).toBe(23000);
    p = await s.preview([s.c1, s.c2]);
    expect(p.totalCents).toBe(58000);
    expect(p.testMode).toBe(true);
    expect(p.feesCents).toBe(0);
    expect(p.funding).toMatch(/No real money/);
    // Cam is chosen too but his pay method isn't verified: left out, with how to fix it.
    p = await s.preview([s.c1, s.c2, s.c3]);
    expect(p.totalCents).toBe(58000);
    expect(p.excluded).toEqual([expect.objectContaining({ cleanerId: s.c3, words: expect.stringMatching(/isn't verified/) })]);
  });

  it("refuses a pause without a reason or for a disputed amount without its jobs, and never pauses on its own", async () => {
    const s = await setup();
    expect(await refusal(s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.c1, earningIds: [], category: "other", reason: "", reviewerId: s.ownerId, reviewOn: "2027-03-12" }))).toMatch(/Say why/);
    expect(await refusal(s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.c1, earningIds: [], category: "disputed_amount", reason: "Customer disputes price", reviewerId: s.ownerId, reviewOn: "2027-03-12" }))).toMatch(/names the jobs/);
    expect(await refusal(s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.c1, earningIds: [], category: "other", reason: "Long pause please", reviewerId: s.ownerId, reviewOn: "2027-05-01" }))).toMatch(/within 30 days/);
    // A complaint, missing training or a late client payment hold nothing back by themselves: no pause exists.
    expect(await s.t.run((ctx) => ctx.db.query("payHolds").collect())).toEqual([]);
  });

  it("binds the release to what was reviewed: a changed pay method or a new pause refuses it", async () => {
    const s = await setup();
    const asOf = Date.now();
    const p = await s.as.query(api.payRelease.preview, { companyId: s.companyId, cleanerIds: [s.c1, s.c2], ...PERIOD, route: "test_provider", asOf });
    // Ana's pay method changes after the review.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("payoutPreferences").collect()).find((r) => r.cleanerId === s.c1)!;
      await ctx.db.patch(row._id, { status: "replaced" });
      await ctx.db.insert("payoutPreferences", { companyId: s.companyId, cleanerId: s.c1, method: "venmo", handle: "@ana", status: "confirmed", recordedAt: Date.now() + 1, recordedBy: { kind: "member", memberId: s.ownerId } });
    });
    expect(await refusal(s.as.mutation(api.payRelease.release, { companyId: s.companyId, cleanerIds: [s.c1, s.c2], ...PERIOD, route: "test_provider", asOf, bindsTo: p.bindsTo, clientKey: "release-0001", confirmed: true }))).toMatch(/changed|Review it again/i);
    expect(await paymentsOf(s)).toEqual([]);
  });

  it("releases once per key, reserves the jobs at approval, and an outside record can't pay them twice", async () => {
    const s = await setup();
    // An outside record for Ana reviewed before the release, sent after it.
    const anaJobs = (await s.view()).contractors.find((w) => w.cleanerId === s.c1)!.items.map((i) => i.earningId);
    const outsideReview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.c1, earningIds: anaJobs });
    const first = await release(s, [s.c1, s.c2], "test_provider", "release-same-key");
    expect(first).toMatchObject({ repeated: false, recipients: 2, totalCents: 58000 });
    const again = await release(s, [s.c1, s.c2], "test_provider", "release-same-key");
    expect(again).toMatchObject({ repeated: true, batchId: first.batchId });
    let payments = await paymentsOf(s);
    expect(payments).toHaveLength(2);
    expect(payments.every((p) => p.provider?.state === "reserved" && p.status === "started")).toBe(true);
    // The jobs are taken: nothing left to release or record for them.
    const view = await s.view();
    expect(view.totals.readyCents).toBe(0);
    expect(view.totals.inFlightCents).toBe(58000);
    expect(await refusal(release(s, [s.c1], "test_provider", "release-second-key"))).toMatch(/Nobody selected has anything ready/);
    expect(await refusal(s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.c1, earningIds: anaJobs, method: "zelle", stage: "started", paidOn: null, reference: null, note: null, confirmedPaid: false, bindsTo: outsideReview.bindsTo, clientKey: "outside-0001" }))).toBeTruthy();
    expect((await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.c1, earningIds: anaJobs })).blocked).toMatch(/already being paid/);

    // At the scheduled time each recipient is submitted once. Submitted is not arrived.
    await settle(s.t);
    payments = await paymentsOf(s);
    expect(payments.map((p) => p.provider?.state)).toEqual(["submitted", "submitted"]);
    expect(payments.every((p) => p.status === "started")).toBe(true);
    const batches = await s.as.query(api.payRelease.batches, { companyId: s.companyId });
    expect(batches[0]).toMatchObject({ testMode: true, status: "submitted", totalCents: 58000 });
    expect(batches[0].recipients[0].payout?.ref).toMatch(/^…/);
  });

  it("records an outside payment run without any provider, and the Owner confirms each arrival", async () => {
    const s = await setup();
    const r = await release(s, [s.c2], "outside");
    expect(r).toMatchObject({ recipients: 1, totalCents: 23000 });
    const [payment] = await paymentsOf(s);
    expect(payment).toMatchObject({ status: "started", method: "zelle", amountCents: 23000 });
    expect(payment.provider).toBeUndefined();
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: payment._id, paidOn: "2027-03-09", confirmedPaid: true });
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.c2)!.items[0].state).toBe("paid");
  });

  it("a rejected recipient's jobs are owed again; a lost submission is looked up before anything is resent", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      await ctx.db.insert("testPayoutScenarios", { companyId: s.companyId, cleanerId: s.c1, scenario: "reject" });
      await ctx.db.insert("testPayoutScenarios", { companyId: s.companyId, cleanerId: s.c2, scenario: "lost" });
    });
    await release(s, [s.c1, s.c2]);
    await s.t.run(async (ctx) => {
      const batch = (await ctx.db.query("payReleaseBatches").collect())[0];
      await ctx.scheduler.runAfter(0, internal.payRelease.dispatch, { batchId: batch._id });
    });
    await vi.advanceTimersByTimeAsync(1);
    await s.t.finishInProgressScheduledFunctions();
    let payments = await paymentsOf(s);
    const ana = payments.find((p) => p.cleanerId === s.c1)!;
    const ben = payments.find((p) => p.cleanerId === s.c2)!;
    expect(ana).toMatchObject({ status: "canceled", provider: expect.objectContaining({ state: "failed" }) });
    expect(ben.provider?.state).toBe("uncertain");
    // Ana is ready again; nothing was lost or paid twice.
    let view = await s.view();
    expect(view.contractors.find((w) => w.cleanerId === s.c1)!.readyCents).toBe(35000);
    // An uncertain payout can be neither confirmed paid nor canceled by hand.
    expect(await refusal(s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: ben._id, paidOn: "2027-03-09", confirmedPaid: true }))).toMatch(/hasn't been accepted/);
    expect(await refusal(s.as.mutation(api.teamPay.cancelPayment, { companyId: s.companyId, paymentId: ben._id, reason: "retry" }))).toMatch(/sent to the provider/);
    // Reconciling finds nothing; only then may it be sent again, with the same key.
    expect(await s.as.mutation(api.payRelease.checkPayout, { companyId: s.companyId, paymentId: ben._id })).toEqual({ state: "not_found" });
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("testPayoutScenarios").collect()).find((r) => r.cleanerId === s.c2)!;
      await ctx.db.patch(row._id, { scenario: "succeed" });
    });
    await s.as.mutation(api.payRelease.resolveNotFound, { companyId: s.companyId, paymentId: ben._id, action: "resend" });
    payments = await paymentsOf(s);
    const resent = payments.find((p) => p._id === ben._id)!;
    expect(resent.provider).toMatchObject({ state: "submitted", operationKey: ben.provider!.operationKey });
    expect(await s.t.run((ctx) => ctx.db.query("testPayouts").collect())).toHaveLength(2);
    view = await s.view();
    expect(view.contractors.find((w) => w.cleanerId === s.c2)!.inFlightCents).toBe(23000);
  });

  it("applies signed notifications once, in order; a return makes the jobs owed again", async () => {
    const s = await setup();
    await release(s, [s.c2]);
    await settle(s.t);
    const [payment] = await paymentsOf(s);
    const key = payment.provider!.operationKey;
    const send = async (body: object, secret = "test-only-webhook-secret") => {
      const text = JSON.stringify(body);
      return s.t.fetch("/webhooks/pay-release-test", { method: "POST", body: text, headers: { "x-selestial-test-signature": await signBody(secret, text) } });
    };
    expect((await send({ id: "evt_1", type: "payout.paid", operationKey: key }, "wrong-secret")).status).toBe(401);
    expect((await paymentsOf(s))[0].provider?.state).toBe("submitted");
    expect((await send({ id: "evt_1", type: "payout.paid", operationKey: key })).status).toBe(200);
    expect((await paymentsOf(s))[0].provider?.state).toBe("arrived");
    // The same notice again, and an older one late, change nothing.
    expect(await s.t.mutation(internal.payRelease.applyProviderEvent, { eventId: "evt_1", type: "payout.paid", operationKey: key })).toMatchObject({ applied: false, why: "duplicate" });
    expect(await s.t.mutation(internal.payRelease.applyProviderEvent, { eventId: "evt_0", type: "payout.submitted", operationKey: key })).toMatchObject({ applied: false, why: "older_than_current" });
    // Arrival is shown, but paid is still the Owner's to confirm.
    expect((await paymentsOf(s))[0].status).toBe("started");
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: payment._id, paidOn: "2027-03-09", confirmedPaid: true });
    // The bank returns it: the record stays, the history says so, and the job is owed again.
    expect((await send({ id: "evt_2", type: "payout.returned", operationKey: key })).status).toBe(200);
    const after = (await paymentsOf(s))[0];
    expect(after.provider?.state).toBe("returned");
    expect(after.provider?.history.map((h) => h.state)).toEqual(["reserved", "submitted", "arrived", "returned"]);
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.c2)!.readyCents).toBe(23000);
    // An unknown payout is ignored.
    expect(await s.t.mutation(internal.payRelease.applyProviderEvent, { eventId: "evt_3", type: "payout.paid", operationKey: "nope" })).toMatchObject({ applied: false, why: "unknown_payout" });
  });

  it("adds up the period and what is owed however many jobs a busy company has paid and approved", async () => {
    const s = await setup();
    // Ana's job this week is paid. Before it, 700 jobs were paid since December, and 450 more of Ben's wait for payment.
    await s.t.run(async (ctx) => {
      const rows = await ctx.db.query("earnings").collect();
      const [ana, ben] = [s.c1, s.c2].map((id) => rows.find((row) => row.cleanerId === id)!);
      await ctx.db.patch(ana!._id, { status: "paid", tipsPaidCents: 0 });
      const { _id: a, _creationTime: b, ...paid } = ana!;
      void [a, b];
      for (let i = 0; i < 700; i += 1) await ctx.db.insert("earnings", { ...paid, status: "paid", tipsPaidCents: 0, jobStartsAt: JOB - 80 * 24 * HOUR + i * 2 * HOUR });
      const { _id: c, _creationTime: d, ...approved } = ben!;
      void [c, d];
      for (let i = 0; i < 450; i += 1) await ctx.db.insert("earnings", { ...approved, approved: { ...approved.approved!, at: AFTER - 72 * HOUR }, jobStartsAt: JOB - 60 * 24 * HOUR + i * 2 * HOUR });
    });
    expect((await s.view()).totals).toMatchObject({ periodCents: 70000, readyCents: 451 * 23000 });
    const team = await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "approved" });
    expect(team.counts.approved).toBe(452);
    expect(team.totals.approvedUnpaidCents).toBe(451 * 23000 + 12000);
    expect(team.owed).toMatchObject([{ cleanerId: s.c2, cents: 451 * 23000, count: 451 }, { cleanerId: s.c3, cents: 12000 }]);
    const money = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    expect(money.teamPay).toMatchObject({ approvedCount: 452, approvedUnpaidCents: 451 * 23000 + 12000 });
    // What the Owner is told to do about it names the same money, not the first fifty jobs of it.
    expect(money.findings.find((f) => f.id === "team_unpaid")).toMatchObject({ totalCents: 450 * 23000, noticed: expect.stringMatching(/^450 jobs for 1 cleaner/) });
  });

  it("records one payment for everything a cleaner is owed, as its preview says, past fifty jobs", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...ben } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.c2)!;
      void [_id, _creationTime];
      for (let i = 0; i < 59; i += 1) await ctx.db.insert("earnings", { ...ben, jobStartsAt: JOB - 30 * 24 * HOUR + i * 2 * HOUR });
    });
    const sheet = await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.c2 });
    const earningIds = sheet.rows.filter((row) => row.owedCents > 0).map((row) => row.id);
    expect(earningIds).toHaveLength(60);
    const preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.c2, earningIds });
    expect(preview).toMatchObject({ blocked: null, totalCents: 60 * 23000 });
    await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.c2, earningIds, method: "zelle", stage: "paid", paidOn: "2027-03-09", reference: null, note: null, confirmedPaid: true, bindsTo: preview.bindsTo, clientKey: "sixty-jobs-0001" });
    expect(await paymentsOf(s)).toMatchObject([{ amountCents: 60 * 23000, status: "paid" }]);
    expect((await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.c2 })).owedCents).toBe(0);
  });

  it("approves every job the page offers to approve at once", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, approved, ...ben } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.c2)!;
      void [_id, _creationTime, approved];
      for (let i = 0; i < 150; i += 1) await ctx.db.insert("earnings", { ...ben, status: "calculated", jobStartsAt: JOB - 30 * 24 * HOUR + i * 2 * HOUR });
    });
    const { rows } = await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "review" });
    expect(rows).toHaveLength(150);
    // As the page sends them (components/app/finance/pay/dialogs.tsx).
    const parts = await inParts(rows.map((row) => ({ earningId: row.id, bindsTo: row.bindsTo! })), 100, (items) => s.as.mutation(api.teamPay.approveMany, { companyId: s.companyId, items }));
    expect(parts.map((part) => part.approved)).toEqual([100, 50]);
    expect((await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "review" })).rows).toEqual([]);
  });

  it("keeps the live route closed and the test route off unless turned on, and only the Owner may see or release", async () => {
    const s = await setup();
    const live = await s.preview([s.c2], "live_provider");
    expect(live.gate).toMatchObject({ ok: false, words: expect.stringMatching(/doesn't hold or move a company's money/) });
    expect(await refusal(s.as.mutation(api.payRelease.release, { companyId: s.companyId, cleanerIds: [s.c2], ...PERIOD, route: "live_provider", asOf: Date.now(), bindsTo: live.bindsTo, clientKey: "release-live-01", confirmed: true }))).toMatch(/isn't available/);
    process.env.PAY_RELEASE_LIVE = "on";
    expect(await refusal(s.as.mutation(api.payRelease.release, { companyId: s.companyId, cleanerIds: [s.c2], ...PERIOD, route: "live_provider", asOf: Date.now(), bindsTo: live.bindsTo, clientKey: "release-live-02", confirmed: true }))).toMatch(/isn't available/);
    delete process.env.PAY_RELEASE_LIVE;
    delete process.env.PAY_RELEASE_TEST_ADAPTER;
    expect(await refusal(release(s, [s.c2]))).toMatch(/isn't turned on/);
    expect(await paymentsOf(s)).toEqual([]);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await refusal(manager.query(api.payRelease.view, { companyId: s.companyId, ...PERIOD, asOf: Date.now() }))).toBeTruthy();
    expect(await refusal(manager.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.c1, earningIds: [], category: "other", reason: "Checking hours", reviewerId: s.ownerId, reviewOn: "2027-03-12" }))).toBeTruthy();
  });

  it("puts a job late on the last day in the period on the company's clock, and reminds on the review day without paying", async () => {
    const s = await setup();
    // 22:00 on Sunday 7 March in Chicago is already Monday in UTC.
    await worked(s.t, s.as, s.companyId, s.c2, 10000, Date.UTC(2027, 2, 8, 4, 0));
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    const rows = (await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "review" })).rows;
    await s.as.mutation(api.teamPay.approveMany, { companyId: s.companyId, items: rows.map((r) => ({ earningId: r.id, bindsTo: r.bindsTo! })) });
    const ben = (await s.view()).contractors.find((w) => w.cleanerId === s.c2)!;
    expect(ben.items.map((i) => i.date)).toEqual(["2027-03-02", "2027-03-07"]);
    expect(ben.readyCents).toBe(28000);

    expect(await refusal(s.as.mutation(api.payRelease.saveSchedule, { companyId: s.companyId, cadence: "weekly", time: "25:00", startOn: "2027-03-16" }))).toMatch(/time of day/);
    await s.as.mutation(api.payRelease.saveSchedule, { companyId: s.companyId, cadence: "weekly", time: "09:00", startOn: "2027-03-16" });
    let view = await s.view();
    expect(view.schedule.next).toMatchObject({ on: "2027-03-16", period: { from: "2027-03-09", to: "2027-03-15" } });
    expect(view.schedule.next!.words).toMatch(/CDT|CST/);
    // Before 09:00 Chicago time on the day nothing opens; after it, one reminder, once.
    vi.setSystemTime(Date.UTC(2027, 2, 16, 13, 0));
    expect(await s.t.mutation(internal.payRelease.remindSweep, {})).toBe(0);
    vi.setSystemTime(Date.UTC(2027, 2, 16, 14, 30));
    expect(await s.t.mutation(internal.payRelease.remindSweep, {})).toBe(1);
    expect(await s.t.mutation(internal.payRelease.remindSweep, {})).toBe(0);
    view = await s.view();
    expect(view.reminder).toMatchObject({ reviewOn: "2027-03-16" });
    // The reminder paid nothing.
    expect(await paymentsOf(s)).toEqual([]);
  });
});

describe("a busy company", () => {
  /** More jobs like one already worked, each with its pay in this state. */
  async function more(s: S, cleanerIds: Id<"cleaners">[], count: number, status: "approved" | "paid", at: (i: number) => number, extra: { tipCents?: number; tipsPaidCents?: number } = {}) {
    for (let from = 0; from < count; from += 200)
      await s.t.run(async (ctx) => {
        const like = (await ctx.db.query("earnings").withIndex("by_company_cleaner", (q) => q.eq("companyId", s.companyId).eq("cleanerId", s.c1)).first())!;
        const own = <R extends { _id: unknown; _creationTime: number }>(row: R) => Object.fromEntries(Object.entries(row).filter(([name]) => name !== "_id" && name !== "_creationTime")) as Omit<R, "_id" | "_creationTime">;
        const job = own((await ctx.db.get(like.jobId))!);
        for (let i = from; i < Math.min(from + 200, count); i += 1) {
          const jobId = await ctx.db.insert("jobs", { ...job, startsAt: at(i), endsAt: at(i) + 2 * HOUR });
          await ctx.db.insert("earnings", { ...own(like), jobId, cleanerId: cleanerIds[i % cleanerIds.length], status, jobStartsAt: at(i), totalCents: 1000, approved: { ...like.approved!, totalCents: 1000 }, ...extra });
        }
      });
  }

  it("still shows what was paid for this period, and a late tip, past hundreds of older paid jobs", async () => {
    const s = await setup(true);
    // Fifteen weeks of paid work before this period, one of them with a tip that came later.
    await more(s, [s.c1, s.c2], 1400, "paid", (i) => JOB - 7 * 24 * HOUR - i * HOUR);
    await more(s, [s.c2], 1, "paid", () => JOB - 8 * 24 * HOUR, { tipCents: 700, tipsPaidCents: 0 });
    await more(s, [s.c1], 20, "paid", (i) => JOB + i * HOUR);
    const view = await s.view();
    expect(view.totals.periodCents).toBe(70000 + 20 * 1000);
    expect(view.totals.readyCents).toBe(58000 + 700);
    expect(view.contractors.find((w) => w.cleanerId === s.c1)!.items.filter((i) => i.state === "paid")).toHaveLength(20);
  }, 60_000);

  it("counts and pays everyone's approved work at once, under Convex's limits", async () => {
    const s = await setup(true);
    await more(s, [s.c1, s.c2], 1200, "approved", (i) => JOB - i * 60_000);
    const team = await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "all" });
    // Three were approved before, Cam's among them.
    expect(team.counts).toMatchObject({ approved: 1203, all: 1203 });
    expect(team.totals.approvedUnpaidCents).toBe(70000 + 1200 * 1000);
    expect(team.owed.find((row) => row.cleanerId === s.c1)).toMatchObject({ cents: 35000 + 600 * 1000, count: 601 });
    expect(team.rows).toHaveLength(500);
    const drawer = await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.c1 });
    expect(drawer.owedCents).toBe(35000 + 600 * 1000);
    const done = await release(s, [s.c1, s.c2], "outside");
    expect(done).toMatchObject({ recipients: 2, totalCents: 58000 + 1200 * 1000 });
    expect((await s.view()).totals).toMatchObject({ readyCents: 0, inFlightCents: 58000 + 1200 * 1000 });
  }, 60_000);

  it("keeps a job owed since last year where it can be paid, and pays more than fifty jobs at once", async () => {
    const s = await setup();
    await more(s, [s.c1], 1, "approved", () => JOB - 200 * 24 * HOUR);
    await more(s, [s.c1], 80, "approved", (i) => JOB - i * HOUR);
    const { rows, owedCents } = await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.c1 });
    expect(owedCents).toBe(35000 + 81 * 1000);
    const earningIds = rows.filter((row) => row.owedCents > 0).map((row) => row.id);
    const { bindsTo } = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.c1, earningIds });
    await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.c1, earningIds, method: "zelle", stage: "paid", paidOn: "2027-03-09", reference: null, note: null, confirmedPaid: true, bindsTo, clientKey: "client-key-many-0001" });
    expect((await s.as.query(api.teamPay.cleaner, { companyId: s.companyId, cleanerId: s.c1 })).owedCents).toBe(0);
  }, 60_000);
});
