/** @vitest-environment edge-runtime */
/**
 * Platform review, cleaner pay (Team Pay) and the cleaner-facing links and portal (docs/platform-review/README.md,
 * P4-009 to P4-018). Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchJob, dispatchPlace, HOUR, JOB_END, JOB_START, NOW, PRICE, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

const MINUTE = 60_000;
const DAY = 24 * HOUR;

describe("cleaner links", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("does not hand the old offer text a job link that was reissued after the first was lost", async () => {
    const s = await setup();
    const a = await accepted(s);
    // Lena loses her phone. The office closes her job link, issues a new one and texts it to her new phone.
    await s.as.mutation(api.dispatchOps.reissueLink, { companyId: s.companyId, assignmentId: a.assignmentId });
    await flush(s.t);
    const fresh = linkFor(PHONES.Lena, "job");
    expect(fresh).not.toBe(a.jobToken);
    // The offer page refuses to lead from the lost phone's offer text to the new link (linkAudit.test.ts) ...
    expect((await s.t.query(api.links.offer, { token: a.offerToken })).jobToken).toBeNull();
    // ... but whoever holds the lost phone taps "Accept" on that same old offer text again.
    const again = await s.t.mutation(api.links.acceptOffer, { token: a.offerToken });
    expect(again.jobToken, "the spent offer link handed out the replacement job link").toBeNull();
  });
});

describe("Team Pay keeps up with completed jobs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("works out yesterday's completed job even when the company has many older completed jobs", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const rosa = await dispatchCleaner(as, companyId, "Rosa Diaz", { shareBps: 5000 });
    const place = await dispatchPlace(as, companyId);
    const template = await dispatchJob(as, companyId, place, { priceCents: 24000 });
    // A busy company: 500 completed visits over the last six weeks (12 a day), each worked by Rosa, then yesterday's visit.
    // (The sweep reads at most 500 completed jobs for all companies together, Team Pay's refresh at most 300 for one.)
    const { first, latest } = await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get(template))!;
      void _id;
      void _creationTime;
      const worked = async (startsAt: number) => {
        const jobId = await ctx.db.insert("jobs", { ...fields, status: "completed", startsAt, endsAt: startsAt + 2 * HOUR });
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId: rosa, status: "accepted", scope: "x", payCents: 12000, offeredAt: startsAt - 2 * DAY, respondBy: startsAt - DAY, respondedAt: startsAt - 2 * DAY, role: "lead", checkIn: { at: startsAt }, completion: { submittedAt: startsAt + 2 * HOUR, incomplete: false } });
        return jobId;
      };
      const first = await worked(NOW - 44 * DAY);
      for (let i = 1; i < 500; i += 1) await worked(NOW - 44 * DAY + i * 2 * HOUR);
      return { first, latest: await worked(NOW - DAY) };
    });
    const earningsOn = (jobId: Id<"jobs">) => t.run((ctx) => ctx.db.query("earnings").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect());

    // The 15-minute sweep, and the Owner opening Team Pay.
    await t.mutation(internal.teamPay.sweep, {});
    await as.mutation(api.teamPay.refresh, { companyId });
    expect((await earningsOn(first)).length).toBe(1);
    expect((await earningsOn(latest)).length, "yesterday's job has no earning, so Rosa is not shown as owed anything for it").toBe(1);
  }, 120_000);
});

describe("what a cleaner is owed for a visit", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  const teamPayRows = async (s: Awaited<ReturnType<typeof setup>>) => {
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    return (await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "all" })).rows;
  };

  it("does not pay a cover cleaner as if they worked when they accepted after the crew reported and never checked in", async () => {
    const s = await setup(["Lena", "Mia", "Rosa"]);
    await s.autonomous();
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { backupOfferWindowMinutes: 120 } });
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", startsAt: JOB_START, endsAt: JOB_END, priceCents: PRICE, requiredCrew: 2 });
    await flush(s.t);
    const lena = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    const mia = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Mia, "offer") });
    await flush(s.t);
    // Five minutes after the start, before anyone has checked in, Mia drops out. Rosa is asked to cover until the visit ends.
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.cannotAttendJob, { token: mia.jobToken!, reason: "My car broke down" });
    await flush(s.t);
    expect((await s.job(jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Rosa)).toMatchObject({ status: "offered", offerKind: "backup" });
    // Lena checks in, does the whole visit on her own and reports it done: the visit goes to review.
    vi.setSystemTime(JOB_START + 10 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: lena.jobToken! });
    vi.setSystemTime(JOB_END - 15 * MINUTE);
    expect(await s.t.mutation(api.links.submitJob, { token: lena.jobToken!, incomplete: false })).toMatchObject({ status: "submitted_for_review", waitingOnCrew: 0 });
    // Ten minutes before the end Rosa taps "accept" on the cover text. She never comes, never checks in, never reports.
    vi.setSystemTime(JOB_END - 10 * MINUTE);
    expect((await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") })).status).toBe("accepted");
    await flush(s.t);
    // The manager reviews Lena's report and closes the visit.
    vi.setSystemTime(JOB_END + 30 * MINUTE);
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" });

    const rosa = (await teamPayRows(s)).find((row) => row.cleanerId === s.cleaners.Rosa)!;
    // Rosa is put up for approval as an ordinary worked job: $80.00, "Calculated", nothing flagged.
    expect({ status: rosa.status, flags: rosa.flags.length > 0 }, `Rosa: ${rosa.statusWords} ${rosa.totalCents} flags=${JSON.stringify(rosa.flags)}`).toEqual({ status: "needs_review", flags: true });
  });

  it("pays a visit already done at the rate it was done at, after an approved pay change", async () => {
    const s = await setup([]);
    await s.autonomous();
    const noor = await dispatchCleaner(s.as, s.companyId, "Noor", { hourlyCents: 2400 });
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: noor, phone: PHONES.Noor });
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Noor, "offer") });
    expect((await s.job(jobId)).assignments.find((row) => row.status === "accepted")).toMatchObject({ payCents: 4800 });
    // Noor works the visit, 10:00 to 12:00, at $24 an hour.
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: answer.jobToken! });
    vi.setSystemTime(JOB_END);
    await s.t.mutation(api.links.submitJob, { token: answer.jobToken!, incomplete: false });
    // That afternoon the Owner approves a lower rate from now on. Selestial says jobs already done keep their pay.
    vi.setSystemTime(JOB_END + HOUR);
    const requestId = await s.as.mutation(api.personnel.request, { companyId: s.companyId, kind: "pay_change", cleanerId: noor, reason: "New rate for new starters", pay: { kind: "hourly", hourlyCents: 1500 } });
    const decided = await s.as.mutation(api.personnel.decide, { companyId: s.companyId, requestId, decision: "approved" });
    expect(decided.carriedOut?.detail).toContain("Jobs already offered keep the pay they stated.");
    // The manager closes the visit's review an hour later, and Team Pay works it out for the first time.
    vi.setSystemTime(JOB_END + 2 * HOUR);
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" });
    const row = (await teamPayRows(s)).find((r) => r.cleanerId === noor)!;
    expect({ totalCents: row.totalCents }, `${row.statusWords}: ${row.basis}; flags=${JSON.stringify(row.flags)}`).toEqual({ totalCents: 4800 });
  });

  it("keeps a visit the cleaner arrived at in Team Pay when it is cancelled after check-in", async () => {
    const s = await setup();
    const a = await accepted(s);
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    // Forty minutes in, the customer sends Lena away and the office cancels the visit.
    vi.setSystemTime(JOB_START + 40 * MINUTE);
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: a.jobId, reason: "Customer sent the cleaner away at the door" });
    const rows = await teamPayRows(s);
    expect(rows.filter((row) => row.jobId === a.jobId).map((row) => row.cleanerId), "Lena checked in and worked 35 minutes; Team Pay has nothing at all for her to review").toEqual([s.cleaners.Lena]);
  });
});

describe("recording payments", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function workedFor(cleanerName: string, when = { startsAt: JOB_START, endsAt: JOB_END }) {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const cleanerId = await dispatchCleaner(as, companyId, cleanerName, { shareBps: 5000 });
    const place = await dispatchPlace(as, companyId);
    const jobId = await dispatchJob(as, companyId, place, { priceCents: 24000, ...when });
    await t.run(async (ctx) => {
      await ctx.db.patch(jobId, { status: "completed" });
      for (const row of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(row._id, { status: "cancelled" });
      await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: 12000, offeredAt: when.startsAt - 2 * DAY, respondBy: when.startsAt - DAY, respondedAt: when.startsAt - 2 * DAY, role: "lead", checkIn: { at: when.startsAt }, completion: { submittedAt: when.endsAt, incomplete: false } });
    });
    const rows = async () => (await as.query(api.teamPay.overview, { companyId, filter: "all" })).rows;
    return { t, as, companyId, cleanerId, jobId, rows };
  }

  it("still owes a tip that arrived while a payment was under way, after that payment is canceled and recorded again", async () => {
    const s = await workedFor("Rosa Diaz");
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    let [row] = await s.rows();
    await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });
    let preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id] });
    const { paymentId } = await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id], method: "zelle", stage: "started", paidOn: null, reference: null, note: null, confirmedPaid: false, bindsTo: preview.bindsTo, clientKey: "audit-key-000001" });
    // While the Zelle transfer is pending, the customer leaves a $20 cash tip.
    await s.as.mutation(api.teamPay.recordTip, { companyId: s.companyId, jobId: s.jobId, amountCents: 2000, note: "Cash", confirmedReceived: true });
    // The Zelle transfer bounces. The Owner cancels it and pays by check straight away.
    await s.as.mutation(api.teamPay.cancelPayment, { companyId: s.companyId, paymentId, reason: "Zelle limit reached" });
    [row] = await s.rows();
    // The total changed while it was being paid (the tip), so it goes back for approval at $140.00.
    expect({ status: row.status, totalCents: row.totalCents }).toEqual({ status: "needs_review", totalCents: 14000 });
    await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });
    [row] = await s.rows();
    preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id] });
    await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id], method: "check", stage: "paid", paidOn: "2027-03-01", reference: "#311", note: null, confirmedPaid: true, bindsTo: preview.bindsTo, clientKey: "audit-key-000002" });
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    [row] = await s.rows();
    const paid = (await s.t.run((ctx) => ctx.db.query("teamPayments").collect())).filter((p) => p.status === "paid").reduce((sum, p) => sum + p.amountCents, 0);
    // $120.00 for the job plus the $20.00 tip: paid or still owed.
    expect({ paid, owed: row.owedCents, paidPlusOwed: paid + row.owedCents }).toMatchObject({ paidPlusOwed: 14000 });
  });

  it("refuses to record one job twice in the same payment", async () => {
    const s = await workedFor("Rosa Diaz");
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    const [row] = await s.rows();
    await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });
    const ids = [row.id, row.id];
    const preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: ids });
    const recorded = await s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: ids, method: "zelle", stage: "paid", paidOn: "2027-03-01", reference: null, note: null, confirmedPaid: true, bindsTo: preview.bindsTo, clientKey: "audit-key-000003" }).catch(() => null);
    const payment = recorded ? await s.t.run((ctx) => ctx.db.get(recorded.paymentId)) : null;
    expect(payment?.amountCents ?? 12000, "one $120.00 job was recorded as a payment of twice that").toBe(12000);
  });

  it("records a payment made today in the first hour of the day the clocks go back, and counts it in that month", async () => {
    // Sunday November 1, 2026 is the day Chicago leaves daylight time: the local day is 25 hours long.
    const tuesday = { startsAt: Date.UTC(2026, 9, 27, 15, 0), endsAt: Date.UTC(2026, 9, 27, 17, 0) };
    vi.setSystemTime(Date.UTC(2026, 9, 20, 12, 0));
    const s = await workedFor("Rosa Diaz", tuesday);
    await s.as.mutation(api.teamPay.refresh, { companyId: s.companyId });
    const [row] = await s.rows();
    await s.as.mutation(api.teamPay.approve, { companyId: s.companyId, earningId: row.id, bindsTo: row.bindsTo! });
    // 12:30 AM on Sunday November 1, Chicago time: the Owner hands Rosa cash and records it as paid today.
    vi.setSystemTime(Date.UTC(2026, 10, 1, 5, 30));
    const preview = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id] });
    const pay = (paidOn: string, clientKey: string) => s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.cleanerId, earningIds: [row.id], method: "cash", stage: "paid", paidOn, reference: null, note: null, confirmedPaid: true, bindsTo: preview.bindsTo, clientKey });
    const today = await pay("2026-11-01", "audit-key-000004").then(() => "recorded", (error: { data?: { message?: string } }) => error.data?.message ?? String(error));
    expect.soft(today, "today's date is refused as a day in the future").toBe("recorded");
    if (today !== "recorded") await pay("2026-10-31", "audit-key-000005");
    // Two weeks later: the Overview and the Team Pay tab should agree on what was paid this month.
    vi.setSystemTime(Date.UTC(2026, 10, 15, 18, 0));
    const finance = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    const teamPay = await s.as.query(api.teamPay.overview, { companyId: s.companyId, filter: "paid" });
    expect({ overview: finance.teamPay.paidInPeriodCents, teamPayTab: teamPay.totals.paidThisMonthCents }).toEqual({ overview: 12000, teamPayTab: 12000 });
  });
});

describe("the cleaner portal's one-time code", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  async function portal() {
    const s = await setup(["Lena"]);
    const { linkId } = (await s.as.mutation(api.portalAccess.invite, { companyId: s.companyId, cleanerId: s.cleaners.Lena })) as { linkId: Id<"portalLinks"> };
    const { url } = await s.as.mutation(api.portalAccess.reveal, { companyId: s.companyId, linkId });
    const token = url.split("/c/portal/")[1];
    await s.t.mutation(api.portal.requestCode, { token });
    await flush(s.t);
    const text = mockOutbox.filter((row) => row.to === PHONES.Lena && /code is/.test(row.body)).at(-1)!.body;
    const code = /\b(\d{6})\b/.exec(text)![1];
    return { s, token, code, wrong: code === "000000" ? "111111" : "000000" };
  }

  it("stops accepting guesses after five wrong codes", async () => {
    const { s, token, code, wrong } = await portal();
    for (let i = 0; i < 5; i += 1) expect(await s.t.mutation(api.portal.verifyCode, { token, code: wrong })).toMatchObject({ ok: false, message: expect.stringContaining("not right") });
    const attempts = (await s.t.run((ctx) => ctx.db.query("portalCodes").collect())).map((row) => row.attempts);
    // Five wrong guesses later, the code is still good: the right guess unlocks pay.
    const sixth = await refusal(s.t.mutation(api.portal.verifyCode, { token, code })).catch((error: Error) => `unlocked (${error.message}); attempts recorded: ${JSON.stringify(attempts)}`);
    expect(sixth).toContain("Too many tries");
  });

  it("locks pay again once the half hour a code unlocks has passed, whatever time the page says it is", async () => {
    const { s, token, code } = await portal();
    const unlockedAt = Date.now();
    await s.t.mutation(api.portal.verifyCode, { token, code });
    expect(await s.t.query(api.portal.earnings, { token, asOf: unlockedAt })).toMatchObject({ locked: false });
    // A day later, someone else holding the forwarded link opens the pay page and sends the old time.
    vi.setSystemTime(unlockedAt + DAY);
    expect(await s.t.query(api.portal.earnings, { token, asOf: Date.now() })).toEqual({ locked: true });
    expect(await s.t.query(api.portal.earnings, { token, asOf: unlockedAt })).toEqual({ locked: true });
  });
});
