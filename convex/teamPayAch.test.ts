/**
 * @vitest-environment edge-runtime
 *
 * Company-funded contractor ACH (convex/payRelease.ts, convex/payAch.ts), through the real backend with Stripe replaced at
 * the network boundary. No live key, no real account, no real person. What it can't show: whether Stripe accepts a company,
 * a contractor or this arrangement. That needs a Stripe sandbox (docs/finance/company-ach.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { achCompany, AFTER, approveAll, asked, crowd, DAY, directDeposit, HOUR, later, MIN, PERIOD, runDue, worked, type AchCompany } from "../tests/achHarness";
import { addMember, company, dispatchCleaner, person, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AFTER);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const stages = async (s: AchCompany, run = 0) => {
  const row = (await s.runs())[run];
  return { run: row.run!.stage, words: row.run!.words, transfers: Object.fromEntries(row.recipients.map((r) => [r.name.split(" ")[0], r.transfer!.stage])) };
};
/** Every job is owed, being paid or paid, exactly once, and tips and totals are whole again. */
const statuses = (s: AchCompany) => s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).filter((e) => e.companyId === s.companyId).map((e) => [e.cleanerId === s.ana ? "ana" : "ben", e.status, e.totalCents]).sort());
const OWED = [["ana", "approved", 35000], ["ben", "approved", 23000]];

describe("The $584 run", () => {
  it("with $584.00 cleared, asks for exactly two transfers of $350 and $230 from the company's own account", { timeout: 30_000 }, async () => {
    const s = await achCompany({ availableCents: 58400 });
    await s.refresh();
    const p = await s.preview();
    expect(p.gate).toEqual({ ok: true });
    expect(p.plan).toMatchObject({ contractorPayCents: 58000, feeBufferCents: 400, requiredAvailableCents: 58400, clearedAvailableCents: 58400, heldCents: 0, shortfallCents: 0, bufferPerTransferCents: 200, projected: false });
    expect(p.recipients.map((r) => [r.name, r.method, r.amountCents])).toEqual([["Ana Lopez", "ACH to bank ending 1111", 35000], ["Ben Ortiz", "ACH to bank ending 2222", 23000]]);
    await s.approve();
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
    expect(new Set(s.stripe.posts().map((c) => c.key)).size).toBe(2);
    for (const c of s.stripe.posts()) expect(c.body).toMatchObject({ from: { financial_account: "fa_test_alpha" }, to: { payout_method_options: { bank_account: { preferred_networks: ["ach"] } } } });
    // One credential, the company's own, for every call. The $4 buffer stays where it was, less what Stripe itself charged.
    expect(new Set(s.stripe.world.calls.map((c) => c.auth))).toEqual(new Set(["Bearer rk_test_fake_secret_value"]));
    expect(s.stripe.world.available).toBe(58400 - 58000 - 100);
    // Accepted is not sent, and sent is not received.
    expect(await stages(s)).toMatchObject({ run: "processing", transfers: { Ana: "processing", Ben: "processing" } });
    expect((await s.payments()).every((row) => row.status === "started")).toBe(true);
    s.stripe.post("usba_ana");
    s.stripe.post("usba_ben");
    await later(s.t, 5 * MIN);
    expect(await stages(s)).toMatchObject({ run: "sent", transfers: { Ana: "sent", Ben: "sent" } });
    expect((await s.view()).totals.paidCents).toBe(0);
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ana))._id, paidOn: "2027-03-09", confirmedPaid: true });
    expect(await stages(s)).toMatchObject({ run: "sent", transfers: { Ana: "receipt_confirmed", Ben: "sent" } });
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ben))._id, paidOn: "2027-03-09", confirmedPaid: true });
    expect(await stages(s)).toMatchObject({ run: "receipt_confirmed" });
    expect(s.stripe.posts()).toHaveLength(2);
    // Stripe's estimate is shown as one; what it charged is unknown until the Owner enters it from the statement.
    const [run] = await s.runs();
    expect(run.run).toMatchObject({ estimatedFeesCents: 100, actualFees: null, bufferCents: 400, availableCents: 58400 });
    await s.as.mutation(api.payAch.recordFees, { companyId: s.companyId, batchId: run.batchId, cents: 100, reference: "March statement" });
    expect((await s.runs())[0].run!.actualFees).toEqual({ cents: 100, reference: "March statement" });
    expect((await s.runs())[0].totalCents).toBe(58000);
  });

  it("with $583.99, can't be sent now and says it is $0.01 short", async () => {
    const s = await achCompany({ availableCents: 58399 });
    await s.refresh();
    const p = await s.preview();
    expect(p.plan).toMatchObject({ shortfallCents: 1, requiredAvailableCents: 58400, clearedAvailableCents: 58399 });
    expect(p.gate).toMatchObject({ ok: false, words: expect.stringMatching(/\$0\.01 short/) });
    expect(await refusal(s.approve())).toMatch(/\$0\.01 short/);
    expect(await s.payments()).toEqual([]);
    expect(s.stripe.posts()).toEqual([]);
  });

  it("scheduled ahead of its funds, stops the whole run a cent short: no transfer, everyone owed again, one alert", async () => {
    const s = await achCompany({ availableCents: 58399 });
    await s.refresh();
    const at = AFTER + 2 * HOUR;
    expect((await s.preview({ at })).plan).toMatchObject({ shortfallCents: 1, projected: true });
    await s.approve({ at });
    await later(s.t, 2 * HOUR + 10 * MIN);
    expect(s.stripe.posts()).toEqual([]);
    expect(await stages(s)).toMatchObject({ run: "failed", transfers: { Ana: "failed", Ben: "failed" } });
    expect((await s.runs())[0].run).toMatchObject({ shortfallCents: 1, next: expect.stringMatching(/Add cleared funds/) });
    expect(await statuses(s)).toEqual(OWED);
    expect((await s.notices()).map((n) => n.headline)).toEqual(["A pay run didn't send"]);
  });

  it("stops at dispatch when the balance fell by a cent after approval, and sends once it is back", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve();
    s.stripe.world.available = 58399;
    await runDue(s.t);
    expect(s.stripe.posts()).toEqual([]);
    expect(await statuses(s)).toEqual(OWED);
    s.stripe.world.available = 58400;
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("shows no balance, and approves nothing, when Stripe can't be asked or was asked too long ago", async () => {
    const s = await achCompany();
    expect((await s.preview()).plan).toMatchObject({ clearedAvailableCents: null, shortfallCents: null });
    // Every contractor is blocked too until Stripe has answered about them.
    expect(await refusal(s.approve())).toMatch(/Stripe hasn't confirmed their bank yet/);
    await s.refresh();
    expect((await s.preview()).gate.ok).toBe(true);
    const asOf = Date.now();
    await later(s.t, 16 * MIN);
    expect((await s.preview()).gate).toMatchObject({ ok: false, words: expect.stringMatching(/Balance unavailable/) });
    // An older review time from the browser doesn't make an old balance recent.
    expect(await refusal(s.approve({ asOf }))).toMatch(/Balance unavailable/);
    s.stripe.world.down = true;
    await s.refresh();
    const setup = await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() });
    expect(setup.balance).toMatchObject({ ok: false });
    expect(JSON.stringify(setup.balance)).not.toMatch(/58400|584/);
    expect(await refusal(s.approve())).toMatch(/Balance unavailable|couldn't be asked/);
    expect(s.stripe.posts()).toEqual([]);
  });
});

describe("Who may send, and whose money", () => {
  it("company A can't use company B's contractors, runs, payments or account", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve({ at: AFTER + DAY });
    const payment = await s.paymentOf(s.ana);
    const bravo = await company(s.t, "owner-b", "Bravo Cleaning");
    const before = s.stripe.request.mock.calls.length;
    const as = bravo.as;
    const ids = { companyId: bravo.companyId };
    for (const run of [
      as.query(api.payRelease.view, { companyId: s.companyId, ...PERIOD, asOf: Date.now() }), as.query(api.payRelease.batches, { companyId: s.companyId }), as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }), as.query(api.payRelease.preview, s.ask()),
      as.mutation(api.payAch.refresh, { companyId: s.companyId }), as.mutation(api.payRelease.cancelScheduled, { ...ids, batchId, reason: "x" }), as.mutation(api.payRelease.checkPayout, { ...ids, paymentId: payment._id }), as.mutation(api.payRelease.linkPayout, { ...ids, paymentId: payment._id, ref: "poi_1" }), as.mutation(api.payRelease.stopFailedPayout, { ...ids, paymentId: payment._id, confirmed: true }), as.mutation(api.payAch.recordFees, { ...ids, batchId, cents: 1, reference: "none" }), as.mutation(api.teamPay.confirmPaid, { ...ids, paymentId: payment._id, paidOn: "2027-03-09", confirmedPaid: true }),
    ]) expect(await refusal(run)).toBe("Not found.");
    // Alpha's contractors named inside Bravo's own request are nobody there, and nothing about them comes back.
    const p = await as.query(api.payRelease.preview, { ...s.ask(), companyId: bravo.companyId });
    expect(p.recipients).toEqual([]);
    expect(JSON.stringify(p)).not.toMatch(/Ana|Ben|350|230/);
    expect(await refusal(as.mutation(api.payRelease.release, { ...s.ask(), companyId: bravo.companyId, bindsTo: p.bindsTo, clientKey: "cross-company-1", confirmed: true }))).toMatch(/isn't available/);
    // Even with Alpha's whole setup copied under Bravo's name, it is refused: the setup names its company.
    vi.stubEnv("ACH_CONFIG_" + bravo.companyId, JSON.stringify(s.config));
    vi.stubEnv("ACH_KEY_" + bravo.companyId, "rk_test_other");
    expect((await as.query(api.payAch.setup, { ...ids, asOf: Date.now() })).steps[0]).toMatchObject({ state: "action", words: expect.stringMatching(/different company/) });
    expect(s.stripe.request.mock.calls.length).toBe(before);
  });

  it("refuses a Manager, Selestial Support and somebody signed in as the Owner", async () => {
    const s = await achCompany();
    await s.refresh();
    const good = await s.preview();
    const send = { ...s.ask(), bindsTo: good.bindsTo, clientKey: "who-may-send-1", confirmed: true };
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    for (const run of [manager.query(api.payRelease.preview, s.ask()), manager.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }), manager.query(api.payRelease.batches, { companyId: s.companyId }), manager.mutation(api.payRelease.release, send), manager.mutation(api.payAch.refresh, { companyId: s.companyId })]) expect(await refusal(run)).toBeTruthy();

    vi.stubEnv("STAFF_BOOTSTRAP_EMAIL", "support@selestial.example");
    vi.stubEnv("SUPPORT_ACCESS", "on");
    const staff = s.t.withIdentity({ subject: "user_support_admin", email: "support@selestial.example", emailVerified: true, name: "Sam Support", fva: [1, 1] });
    const supportSessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Looking at a pay question" });
    const inside = { companyId: s.companyId, supportSessionId };
    // View, then Manage with the Owner's permission: neither opens any of this.
    for (const manage of [false, true]) {
      if (manage) {
        await s.as.mutation(api.support.grantManage, { companyId: s.companyId, hours: 1 });
        await staff.mutation(api.support.switchToManage, { sessionId: supportSessionId, reason: "Pay question" });
      }
      for (const run of [staff.query(api.payAch.setup, { ...inside, asOf: Date.now() }), staff.query(api.payRelease.preview, { ...s.ask(), ...inside }), staff.mutation(api.payRelease.release, { ...send, ...inside }), staff.mutation(api.payAch.refresh, inside)]) expect(await refusal(run)).toMatch(/can't|view only/);
    }

    const posing = s.t.withIdentity({ ...person("owner-a"), act: "user_support_person" });
    expect(await refusal(posing.mutation(api.payRelease.release, send))).toMatch(/signed in as themselves/);
    expect(await s.payments()).toEqual([]);
    expect(s.stripe.posts()).toEqual([]);
    // The same request from the Owner goes through: nothing but who asked was wrong.
    expect(await s.as.mutation(api.payRelease.release, send)).toMatchObject({ recipients: 2, repeated: false });
  });

  it.each([
    ["the approving Owner was removed", (s: AchCompany) => s.t.run((ctx) => ctx.db.patch(s.ownerId, { status: "removed" } as never)), /can no longer approve/],
    ["the approving Owner became a Manager", (s: AchCompany) => s.t.run((ctx) => ctx.db.patch(s.ownerId, { role: "manager" })), /can no longer approve/],
    ["the company was locked for an unpaid plan", (s: AchCompany) => s.t.run((ctx) => ctx.db.patch(s.companyId, { billingLockedAt: Date.now() })), /locked/],
    ["the company was suspended", (s: AchCompany) => s.t.run((ctx) => ctx.db.patch(s.companyId, { suspendedAt: Date.now() })), /suspended/],
    ["sending was turned off", () => vi.stubEnv("ACH_SEND", ""), /turned off/],
    ["the deployment became the live one", () => vi.stubEnv("ACH_LIVE_URL", "https://ach-test.convex.cloud"), /turned off/],
    ["the key was removed", (s: AchCompany) => vi.stubEnv("ACH_KEY_" + s.companyId, undefined), /setup changed/],
    ["the paying account changed", (s: AchCompany) => s.configure({ account: "fa_test_other" }), /setup changed/],
    ["the run limit was lowered", (s: AchCompany) => s.configure({ maxRunCents: 58399 }), /over your run limit/],
  ])("sends nothing if, after approval, %s", async (_, change, words) => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ at: AFTER + HOUR });
    await change(s);
    await later(s.t, HOUR + 5 * MIN);
    expect(s.stripe.writes()).toEqual([]);
    const rows = await s.payments();
    expect(rows.map((p) => [p.status, p.provider?.state])).toEqual([["canceled", "failed"], ["canceled", "failed"]]);
    expect(rows[0].provider?.failure).toMatch(words);
    expect(await statuses(s)).toEqual(OWED);
  });
});

describe("Approval holds only for what was reviewed", () => {
  type Change = (s: AchCompany) => unknown;
  const changes: [string, Change][] = [
    ["the fee buffer", (s) => s.configure({ reserveCents: 201 })],
    ["the run limit", (s) => s.configure({ maxRunCents: 99_999 })],
    ["the paying account", async (s) => { s.configure({ account: "fa_test_two" }); await s.t.run(async (ctx) => { const row = (await ctx.db.query("achBalances").collect())[0]; await ctx.db.patch(row._id, { account: "fa_test_two" }); }); }],
    ["the contractor's bank", async (s) => { s.stripe.enroll(s.ana, "new", { last4: "9999" }); s.configure({ destinations: { ...s.config.destinations, [s.ana]: { recipient: "acct_new", bank: "usba_new", preference: s.preferences[s.ana] } } }); await s.refresh(); }],
    ["the bank behind the same method", async (s) => { s.stripe.world.banks.get("usba_ana")!.last4 = "3333"; await s.refresh(); }],
    ["the amount", async (s) => { const e = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!); await s.as.mutation(api.teamPay.addAdjustment, { companyId: s.companyId, earningId: e._id, cents: 500, reason: "Extra room" } as never); await approveAll(s.as, s.companyId); }],
    ["a new pause", (s) => s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ana, earningIds: [], category: "verification", reason: "Checking the bank", reviewerId: s.ownerId, reviewOn: "2027-03-10" })],
  ];
  it.each(changes)("refuses the approval when %s changed after the review", async (_, change) => {
    const s = await achCompany({ availableCents: 100_000 });
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    expect(p.gate.ok).toBe(true);
    await change(s);
    expect(await refusal(s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: "changed-review-1", confirmed: true }))).toMatch(/changed since you reviewed/);
    expect(await s.payments()).toEqual([]);
    expect(s.stripe.posts()).toEqual([]);
  });

  it("needs new Stripe and Owner approval when a contractor changes how they are paid", async () => {
    const s = await achCompany();
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    await directDeposit(s.t, s.companyId, s.ana, s.ownerId);
    expect(await refusal(s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: "changed-bank-1", confirmed: true }))).toMatch(/pay details changed after they were enrolled/);
    // Confirmed in Selestial isn't enough: the setup names the preference it was verified for.
    expect((await s.preview()).recipients[0]).toMatchObject({ name: "Ana Lopez", blocked: { words: expect.stringMatching(/pay details changed/) } });
    await s.refresh();
    expect((await s.notices()).map((n) => n.headline)).toEqual(["A contractor's bank details need another look"]);
    await s.refresh();
    expect(await s.notices()).toHaveLength(1);
  });

  it("refuses a review older than an hour, a confirmation left unchecked, and a time that has passed or is too far off", async () => {
    const s = await achCompany();
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    const send = (change: object) => s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: "bad-requests-1", confirmed: true, ...change });
    expect(await refusal(send({ confirmed: false }))).toMatch(/Confirm the release/);
    expect(await refusal(send({ scheduledFor: AFTER - HOUR }))).toMatch(/next 30 days/);
    expect(await refusal(send({ scheduledFor: AFTER + 31 * DAY }))).toMatch(/next 30 days/);
    // Reviewed for now, sent for tomorrow: a different run.
    expect(await refusal(send({ scheduledFor: AFTER + DAY }))).toMatch(/changed since you reviewed/);
    await later(s.t, 61 * MIN);
    await s.refresh();
    expect(await refusal(send({}))).toMatch(/out of date/);
    expect(await s.payments()).toEqual([]);
  });

  it("answers a double click once, and refuses its key for any other run", async () => {
    const s = await achCompany();
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    const send = { ...args, bindsTo: p.bindsTo, clientKey: "double-click-1", confirmed: true };
    const [first, second] = await Promise.all([s.as.mutation(api.payRelease.release, send), s.as.mutation(api.payRelease.release, send)]);
    expect([first.repeated, second.repeated].sort()).toEqual([false, true]);
    expect(second.batchId).toBe(first.batchId);
    expect(await refusal(s.as.mutation(api.payRelease.release, { ...send, cleanerIds: [s.ana] }))).toMatch(/already used for a different run/);
    expect(await refusal(s.as.mutation(api.payRelease.release, { ...send, bindsTo: "0".repeat(24) }))).toMatch(/already used for a different run/);
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("takes the day and time on the company's clock, whatever the device's", async () => {
    const s = await achCompany();
    await s.refresh();
    const p = await s.as.query(api.payRelease.preview, { ...s.ask(), scheduledLocal: { on: "2027-03-15", time: "09:30" } });
    // Chicago moved its clocks on Sunday March 14: 09:30 is now 14:30 UTC, not 15:30.
    expect(p.when.scheduledFor).toBe(Date.UTC(2027, 2, 15, 14, 30));
    expect(p.when).toMatchObject({ timezone: "America/Chicago", words: expect.stringMatching(/9:30 AM CDT/) });
    expect((await s.as.query(api.payRelease.preview, { ...s.ask(), scheduledLocal: { on: "2027-03-09", time: "08:00" } })).gate).toMatchObject({ ok: false, words: expect.stringMatching(/future time/) });
  });
});

describe("Canceling", () => {
  it("a run scheduled for tomorrow and canceled is never sent, and its pay is owed again once", async () => {
    const s = await achCompany();
    await s.refresh();
    const calls = s.stripe.world.calls.length;
    const { batchId } = await s.approve({ at: AFTER + DAY });
    await s.t.mutation(internal.payRelease.dispatch, { batchId });
    await s.pump();
    await runDue(s.t);
    expect((await stages(s)).run).toBe("scheduled");
    expect(await s.ready(s.ana)).toBe(0);
    await s.cancel(batchId);
    expect(await statuses(s)).toEqual(OWED);
    expect(await refusal(s.cancel(batchId))).toMatch(/already submitted/);
    await later(s.t, 2 * DAY, HOUR);
    await s.t.mutation(internal.payRelease.dispatch, { batchId });
    await runDue(s.t);
    expect(s.stripe.world.calls.length).toBe(calls);
    expect(await statuses(s)).toEqual(OWED);
    expect((await stages(s)).run).toBe("canceled");
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((e) => e.type === "team_payment.canceled"));
    expect(events).toHaveLength(2);
  });

  it("canceled in the middle of the funding check, nothing is sent", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve();
    let done = false;
    s.stripe.world.before = async ({ path }) => {
      if (done || !path.includes("financial_accounts")) return;
      done = true;
      expect((await stages(s)).run).toBe("checking_funds");
      await s.cancel(batchId);
    };
    await runDue(s.t);
    expect(done).toBe(true);
    expect(s.stripe.posts()).toEqual([]);
    expect(await statuses(s)).toEqual(OWED);
  });

  it("canceled between a transfer's last check and Stripe, that transfer isn't requested", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve();
    let reads = 0;
    s.stripe.world.before = async ({ path }) => {
      // The first balance read is the run's. The second is Ana's own, just before she is authorized.
      if (path.includes("financial_accounts") && (reads += 1) === 2) await s.cancel(batchId);
    };
    await runDue(s.t);
    expect(s.stripe.posts()).toEqual([]);
    expect(await statuses(s)).toEqual(OWED);
  });

  it("canceled after the first transfer went, only the rest stop", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve();
    let reads = 0;
    s.stripe.world.before = async ({ path }) => {
      if (path.includes("financial_accounts") && (reads += 1) === 3) expect(await s.cancel(batchId)).toEqual({ canceled: 1, requested: 1 });
    };
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000]]);
    expect((await stages(s)).transfers).toEqual({ Ana: "processing", Ben: "canceled" });
    expect(await refusal(s.cancel(batchId))).toMatch(/already submitted/);
    expect(await refusal(s.as.mutation(api.teamPay.cancelPayment, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ana))._id, reason: "undo" }))).toMatch(/reconciled with Stripe/);
  });
});

describe("Two runs at once", () => {
  it("can't both spend the same balance", async () => {
    const s = await achCompany({ availableCents: 35200 });
    await s.refresh();
    const at = AFTER + HOUR;
    await s.approve({ who: [s.ana], at });
    // The second is shown the first one's money as taken.
    expect((await s.preview({ who: [s.ben], at })).plan).toMatchObject({ heldCents: 35200, shortfallCents: 23200 });
    await s.approve({ who: [s.ben], at });
    await later(s.t, HOUR + 2 * MIN);
    expect(asked(s)).toEqual([["usba_ana", 35000]]);
    expect((await stages(s, 0))).toMatchObject({ run: "failed", transfers: { Ben: "failed" } });
    expect(await s.ready(s.ben)).toBe(23000);
    expect(s.stripe.world.available).toBeGreaterThanOrEqual(0);
  });

  it("check one at a time even when both workers start together, and both go when both are covered", async () => {
    const s = await achCompany({ availableCents: 58400 });
    await s.refresh();
    const at = AFTER + HOUR;
    const one = await s.approve({ who: [s.ana], at });
    const two = await s.approve({ who: [s.ben], at });
    let open = 0;
    let most = 0;
    s.stripe.world.before = async ({ path, method }) => {
      if (method !== "POST" && !path.includes("financial_accounts")) return;
      open += 1;
      most = Math.max(most, open);
      // Every kind of repeated or competing wake-up while a worker is busy.
      await Promise.all([s.pump(), s.t.mutation(internal.payRelease.dispatch, { batchId: one.batchId }), s.t.mutation(internal.payRelease.dispatch, { batchId: two.batchId })]);
      open -= 1;
    };
    await later(s.t, HOUR + 2 * MIN);
    expect(most).toBe(1);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("can't both pay the same work, nor can an outside payment", async () => {
    const s = await achCompany({ availableCents: 200_000 });
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    const e = (await s.view()).contractors.find((w) => w.cleanerId === s.ana)!.items.map((i) => i.earningId);
    const outside = await s.as.query(api.teamPay.paymentPreview, { companyId: s.companyId, cleanerId: s.ana, earningIds: e });
    const send = (clientKey: string) => s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey, confirmed: true });
    const both = await Promise.allSettled([send("race-one-0001"), send("race-two-0002")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await refusal(s.as.mutation(api.teamPay.recordPayment, { companyId: s.companyId, cleanerId: s.ana, earningIds: e, method: "zelle", stage: "paid", paidOn: "2027-03-09", reference: null, note: null, confirmedPaid: true, bindsTo: outside.bindsTo, clientKey: "outside-0001" }))).toBeTruthy();
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("doesn't spend money a transfer with no answer may already have taken", async () => {
    // Enough for Ben alone, but Ana's $352 may or may not be gone.
    const s = await achCompany({ availableCents: 58400 });
    s.stripe.world.behavior.set("usba_ana", "never");
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    s.stripe.world.available = 58399;
    await s.refresh();
    expect((await s.preview({ who: [s.ben] })).plan).toMatchObject({ heldCents: 35200, shortfallCents: 1 });
    expect(await refusal(s.approve({ who: [s.ben] }))).toMatch(/\$0\.01 short/);
    s.stripe.world.available = 58400;
    await s.refresh();
    await s.approve({ who: [s.ben] });
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });
});

describe("Workers that die, answers that don't come", () => {
  /** Drops the next scheduled run of one worker, as a crash before its first step would. */
  const drop = (s: AchCompany, name: string) => s.t.run(async (ctx) => {
    const rows = (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name === name && f.state.kind === "pending");
    for (const row of rows) await ctx.scheduler.cancel(row._id);
    return rows.length;
  });

  it("dead before the funding check or before a transfer: picked up again, each sent once", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve({ at: AFTER + HOUR });
    /** Steps a millisecond at a time until that worker is due, and drops it before its first step. */
    const catchWorker = async (name: string) => {
      for (let i = 0; i < 60; i += 1) {
        await vi.advanceTimersByTimeAsync(1);
        if (await drop(s, name)) return true;
        await s.t.finishInProgressScheduledFunctions();
      }
      return false;
    };
    await vi.advanceTimersByTimeAsync(AFTER + HOUR - Date.now() - 2);
    expect(await catchWorker("payRelease:checkBalance")).toBe(true);
    await later(s.t, 4 * MIN, MIN);
    expect(s.stripe.posts()).toEqual([]);
    expect((await s.runs())[0]).toMatchObject({ batchId, run: { stage: "checking_funds" } });
    // Its lane times out, the check runs again, and then the first transfer's worker dies too.
    const until = (await s.t.run((ctx) => ctx.db.query("achLanes").collect()))[0].until;
    await vi.advanceTimersByTimeAsync(until + 1000 - Date.now() - 5);
    expect(await catchWorker("payRelease:sendAch")).toBe(true);
    expect(s.stripe.posts()).toEqual([]);
    await later(s.t, 5 * MIN, MIN);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  /** Takes Ana's transfer to the moment Stripe is asked, then stops, as a crash there would. */
  async function crashAfterAuthorizing(s: AchCompany, reached: boolean) {
    const p = await s.paymentOf(s.ana);
    const lane = await s.t.run((ctx) => ctx.db.query("achLanes").collect());
    const token = lane[0].token;
    const work = (await s.t.mutation(internal.payRelease.achWork, { paymentId: p._id, token }))!;
    expect(await s.t.mutation(internal.payRelease.authorizeAch, { paymentId: p._id, token, balance: { ok: true, balance: { availableCents: s.stripe.world.available, inboundPendingCents: null, outboundPendingCents: null } } })).toBe(true);
    if (reached) await s.stripe.request("https://api.stripe.com/v2/money_management/payout_intents", { method: "POST", headers: { "Idempotency-Key": work.t.key }, body: JSON.stringify({ amount: { value: work.t.amount, currency: "usd" }, from: { financial_account: work.t.account }, to: { recipient: work.t.recipient, payout_method: work.t.bank, currency: "usd" }, metadata: { selestial_operation: work.t.key } }) });
    return p._id;
  }
  async function toAnasTurn(s: AchCompany) {
    await s.refresh();
    await s.approve();
    for (let i = 0; i < 40; i += 1) {
      await vi.advanceTimersByTimeAsync(1);
      if (await s.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).some((f) => f.name === "payRelease:sendAch" && f.state.kind === "pending"))) break;
      await s.t.finishInProgressScheduledFunctions();
    }
    expect(await drop(s, "payRelease:sendAch")).toBe(1);
  }

  it("dead after Stripe was asked, before the answer was saved: found again by reading, never sent again", async () => {
    const s = await achCompany();
    await toAnasTurn(s);
    const paymentId = await crashAfterAuthorizing(s, true);
    expect((await stages(s)).transfers.Ana).toBe("unknown");
    await later(s.t, 6 * MIN, MIN);
    expect((await s.t.run((ctx) => ctx.db.get(paymentId)))!.provider).toMatchObject({ state: "uncertain", achState: "pending", ref: "poi_test_1" });
    // Ben waited for the lane, then for the funds check that counts Ana as possibly gone.
    expect(asked(s).filter(([bank]) => bank === "usba_ana")).toHaveLength(1);
    expect(s.stripe.world.intents.filter((i) => i.to.payout_method === "usba_ana")).toHaveLength(1);
  });

  const covered = (s: AchCompany) => ({ ok: true as const, balance: { availableCents: s.stripe.world.available, inboundPendingCents: null, outboundPendingCents: null } });

  it("the same delivery twice, at the same moment, asks Stripe once", async () => {
    const s = await achCompany();
    await toAnasTurn(s);
    const p = await s.paymentOf(s.ana);
    const token = (await s.t.run((ctx) => ctx.db.query("achLanes").collect()))[0].token;
    await Promise.all([1, 2, 3].map(() => s.t.action(internal.payRelease.sendAch, { paymentId: p._id, token })));
    expect(asked(s)).toEqual([["usba_ana", 35000]]);
  });

  it("a transfer already authorized can't be authorized again, even by the worker whose turn it is", async () => {
    const again = await achCompany();
    await toAnasTurn(again);
    const q = await again.paymentOf(again.ana);
    const held = { paymentId: q._id, token: (await again.t.run((ctx) => ctx.db.query("achLanes").collect()))[0].token, balance: covered(again) };
    expect(await again.t.mutation(internal.payRelease.authorizeAch, held)).toBe(true);
    expect(await again.t.mutation(internal.payRelease.authorizeAch, held)).toBe(false);
  });

  it.each(["ended", "left out"] as const)("the worker whose turn it is can't send once the run is %s, before anything was put back", async (how) => {
    const s = await achCompany();
    await toAnasTurn(s);
    const p = await s.paymentOf(s.ana);
    const token = (await s.t.run((ctx) => ctx.db.query("achLanes").collect()))[0].token;
    await s.t.run((ctx) => how === "ended" ? ctx.db.patch(p.batchId!, { undo: { state: "canceled", reason: "Stopped", at: Date.now() } }) : ctx.db.patch(p._id, { provider: { ...p.provider!, failureCode: "held" } }));
    expect(await s.t.mutation(internal.payRelease.achWork, { paymentId: p._id, token })).toBeNull();
    expect(await s.t.mutation(internal.payRelease.authorizeAch, { paymentId: p._id, token, balance: covered(s) })).toBe(false);
    await later(s.t, 3 * MIN, MIN);
    expect(asked(s).filter(([bank]) => bank === "usba_ana")).toEqual([]);
  });

  it("a worker that comes back after its turn ended can't send, even though nothing was sent yet", async () => {
    const s = await achCompany();
    await toAnasTurn(s);
    const p = await s.paymentOf(s.ana);
    const lane = (await s.t.run((ctx) => ctx.db.query("achLanes").collect()))[0];
    await vi.advanceTimersByTimeAsync(lane.until - Date.now());
    expect((await s.paymentOf(s.ana)).provider?.state).toBe("reserved");
    expect(await s.t.mutation(internal.payRelease.achWork, { paymentId: p._id, token: lane.token })).toBeNull();
    expect(await s.t.mutation(internal.payRelease.authorizeAch, { paymentId: p._id, token: lane.token, balance: covered(s) })).toBe(false);
    expect((await s.paymentOf(s.ana)).provider?.state).toBe("reserved");
    await later(s.t, 3 * MIN, MIN);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("dead after authorizing, before Stripe was asked: stays reserved and unknown, and is never asked for again by itself", async () => {
    const s = await achCompany({ availableCents: 100_000 });
    await toAnasTurn(s);
    const paymentId = await crashAfterAuthorizing(s, false);
    await later(s.t, 3 * DAY + HOUR, HOUR);
    expect(asked(s)).toEqual([["usba_ben", 23000]]);
    expect((await stages(s)).transfers).toMatchObject({ Ana: "unknown", Ben: "processing" });
    const row = (await s.runs())[0].recipients.find((r) => r.name === "Ana Lopez")!;
    expect(row.transfer).toMatchObject({ action: "find", next: expect.stringMatching(/Stripe's list shows no transfer/) });
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.ana)).toMatchObject({ readyCents: 0, inFlightCents: 35000 });
    // It can be neither confirmed, canceled nor paid again by hand.
    expect(await refusal(s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId, paidOn: "2027-03-09", confirmedPaid: true }))).toMatch(/hasn't been accepted/);
    expect(await refusal(s.as.mutation(api.teamPay.cancelPayment, { companyId: s.companyId, paymentId, reason: "retry" }))).toMatch(/reconciled with Stripe/);
    // An operator may release it only with Stripe's written word, days later and after a full search. It comes back paused.
    const key = (await s.t.run((ctx) => ctx.db.get(paymentId)))!.provider!.operationKey;
    const release = (evidence: string, operationKey = key) => s.t.mutation(internal.payRelease.releaseUnanswered, { paymentId, operationKey, evidence });
    expect(await refusal(release("ok"))).toMatch(/Say what Stripe confirmed/);
    expect(await refusal(release("Stripe case 123 says it was never created", "rel_other"))).toMatch(/Only a transfer with no answer/);
    expect(await release("Stripe Support case 123, March 12: no such request")).toEqual({ released: true });
    expect(await s.ready(s.ana)).toBe(0);
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.ana)!.holds[0]).toMatchObject({ category: "returned_payment" });
  });

  it.each(["lost", "error", "wrong"] as const)("an answer that is %s leaves the pay reserved, is found by reading, and is never sent twice", async (behavior) => {
    const s = await achCompany();
    s.stripe.world.behavior.set("usba_ana", behavior);
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    let p = await s.paymentOf(s.ana);
    expect(p).toMatchObject({ status: "started", provider: { state: "uncertain" } });
    expect(p.provider?.ref).toBeUndefined();
    expect((await stages(s)).run).toBe("needs_attention");
    expect((await s.notices()).map((n) => n.headline)).toEqual(["A bank transfer has no answer yet"]);
    expect(await s.ready(s.ana)).toBe(0);
    await later(s.t, 5 * MIN);
    p = await s.paymentOf(s.ana);
    expect(p.provider).toMatchObject({ ref: "poi_test_1", achState: "pending" });
    // Repeated deliveries of everything, and the Owner pressing Check again and again.
    for (let i = 0; i < 3; i += 1) {
      await s.t.action(internal.payRelease.sendAch, { paymentId: p._id });
      await s.t.action(internal.payRelease.findAch, { paymentId: p._id });
      await s.t.mutation(internal.payRelease.pollAch, { paymentId: p._id });
      await s.as.mutation(api.payRelease.checkPayout, { companyId: s.companyId, paymentId: p._id });
      await s.pump();
      await runDue(s.t);
    }
    expect(s.stripe.posts()).toHaveLength(1);
    expect(s.stripe.world.intents).toHaveLength(1);
    expect(await s.notices()).toHaveLength(1);
  });

  it("links the payout the Owner names only when every detail matches", async () => {
    const s = await achCompany({ availableCents: 100_000 });
    s.stripe.world.behavior.set("usba_ana", "lost");
    s.stripe.world.listDown = true;
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    const p = await s.paymentOf(s.ana);
    const link = async (ref: string) => { await s.as.mutation(api.payRelease.linkPayout, { companyId: s.companyId, paymentId: p._id, ref }); await runDue(s.t); await later(s.t, 3 * MIN, MIN); return (await s.paymentOf(s.ana)).provider?.ref; };
    expect(await refusal(link("pi_123"))).toMatch(/starts with poi_/);
    // Ben's payout, and one that doesn't exist.
    expect(await link("poi_test_2")).toBeUndefined();
    expect(await link("poi_test_99")).toBeUndefined();
    expect(await link("poi_test_1")).toBe("poi_test_1");
    expect(await refusal(link("poi_test_2"))).toMatch(/no answer/);
    expect(s.stripe.posts()).toHaveLength(2);
  });

  it("drops an answer to an older question, and one about another payout", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    s.stripe.post("usba_ana");
    await later(s.t, 5 * MIN);
    const p = await s.paymentOf(s.ana);
    expect(p.provider).toMatchObject({ state: "submitted", attempts: 2 });
    const save = (generation: number, ref: string, state: "pending" | "canceled" | "review") => s.t.mutation(internal.payRelease.saveAch, { paymentId: p._id, generation, result: { ref, state } });
    await save(1, "poi_test_1", "canceled");
    await save(1, "poi_test_1", "pending");
    await save(2, "poi_somebody_else", "canceled");
    expect((await s.paymentOf(s.ana)).provider).toEqual(p.provider);
    // A worker whose lane ended can't authorize anything.
    expect(await s.t.mutation(internal.payRelease.authorizeAch, { paymentId: p._id, token: 1, balance: { ok: false, code: "x" } })).toBe(false);
    expect((await s.paymentOf(s.ana)).status).toBe("started");
  });

  it("starts nothing more than an hour after its time", async () => {
    const s = await achCompany();
    await s.refresh();
    const { batchId } = await s.approve({ at: AFTER + HOUR });
    await s.t.run(async (ctx) => { for (const f of await ctx.db.system.query("_scheduled_functions").collect()) if (f.state.kind === "pending") await ctx.scheduler.cancel(f._id); });
    vi.setSystemTime(AFTER + 2 * HOUR + MIN);
    await s.t.mutation(internal.payRelease.dispatch, { batchId });
    await runDue(s.t);
    expect(s.stripe.posts()).toEqual([]);
    expect((await s.runs())[0].run!.words).toMatch(/within an hour/);
    expect(await statuses(s)).toEqual(OWED);
  });
});

describe("Part of a run", () => {
  it("one transfer goes and the other is refused: each says so, and only the refused one is paid again", async () => {
    const s = await achCompany();
    s.stripe.world.behavior.set("usba_ben", "refuse");
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    s.stripe.post("usba_ana");
    await later(s.t, 5 * MIN);
    expect(await stages(s)).toMatchObject({ run: "partial", words: "1 sent, 1 not sent", transfers: { Ana: "sent", Ben: "failed" } });
    expect((await s.notices()).map((n) => n.headline)).toEqual(["Part of a pay run wasn't sent"]);
    expect(await s.ready(s.ana)).toBe(0);
    expect(await s.ready(s.ben)).toBe(23000);
    s.stripe.world.behavior.delete("usba_ben");
    s.stripe.world.available = 30_000;
    await s.refresh();
    expect(await s.approve()).toMatchObject({ recipients: 1, totalCents: 23000 });
    await runDue(s.t);
    expect(s.stripe.world.intents.map((i) => [i.to.payout_method, i.amount.value])).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
  });

  it("doesn't take Stripe's refusal as final until its own list was read and shows nothing", async () => {
    const s = await achCompany();
    s.stripe.world.behavior.set("usba_ben", "refuse");
    s.stripe.world.listDown = true;
    await s.refresh();
    await s.approve({ who: [s.ben] });
    await runDue(s.t);
    expect((await s.paymentOf(s.ben)).provider).toMatchObject({ state: "uncertain", failureCode: "refused:payout_method_unsupported" });
    expect(await s.ready(s.ben)).toBe(0);
  });

  it("a contractor paused after approval is left out and the rest go on", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ at: AFTER + HOUR });
    await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ana, earningIds: [], category: "verification", reason: "Recheck bank details", reviewerId: s.ownerId, reviewOn: "2027-03-10" });
    await later(s.t, HOUR + 5 * MIN);
    expect(asked(s)).toEqual([["usba_ben", 23000]]);
    expect((await s.paymentOf(s.ana)).provider).toMatchObject({ state: "failed", failureCode: "held" });
  });

  it("a bank Stripe stops accepting before the run is left out, though it was fine at approval", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ at: AFTER + HOUR });
    s.stripe.world.recipients.get("acct_ana")!.ach = "restricted";
    await later(s.t, HOUR + 5 * MIN);
    expect(asked(s)).toEqual([["usba_ben", 23000]]);
    expect((await s.paymentOf(s.ana)).provider).toMatchObject({ state: "failed", failureCode: "ach_restricted" });
  });

  it("a different bank account behind the same Stripe method, after approval, is left out", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ at: AFTER + HOUR });
    s.stripe.world.banks.get("usba_ana")!.last4 = "9999";
    await later(s.t, HOUR + 5 * MIN);
    expect(asked(s)).toEqual([["usba_ben", 23000]]);
    expect((await s.paymentOf(s.ana)).provider).toMatchObject({ state: "failed", failureCode: "method_changed" });
  });

  it("sending turned off in the middle: nothing new is asked for, and what was sent is still followed", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve();
    s.stripe.world.before = ({ method, path }) => {
      if (method === "POST" && path === "money_management/payout_intents") vi.stubEnv("ACH_SEND", "");
    };
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000]]);
    expect((await s.paymentOf(s.ben)).provider).toMatchObject({ state: "failed", failureCode: "sending_off" });
    s.stripe.post("usba_ana");
    await later(s.t, 5 * MIN);
    expect((await s.paymentOf(s.ana)).provider).toMatchObject({ state: "submitted", achState: "posted" });
    await s.as.mutation(api.payRelease.checkPayout, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ana))._id });
    await later(s.t, 3 * MIN, MIN);
    await s.refresh();
    expect(await refusal(s.approve({ who: [s.ben] }))).toMatch(/turned off/);
    expect(s.stripe.posts()).toHaveLength(1);
  });
});

describe("A large run", () => {
  it("sends 50 transfers, one each, one at a time, and refuses 51", { timeout: 60_000 }, async () => {
    const s = await achCompany({ availableCents: 10_000_000 });
    s.configure({ maxRunCents: 10_000_000 });
    const everyone = [s.ana, s.ben];
    for (let i = 0; i < 49; i += 1) {
      const id = await dispatchCleaner(s.as, s.companyId, `Cleaner ${String(i).padStart(2, "0")}`);
      await worked(s.t, s.as, s.companyId, id, 10_000 + i);
      const preference = await directDeposit(s.t, s.companyId, id, s.ownerId);
      s.stripe.enroll(id, `c${i}`, { last4: String(3000 + i) });
      s.configure({ destinations: { ...s.config.destinations, [id]: { recipient: `acct_c${i}`, bank: `usba_c${i}`, preference } } });
      everyone.push(id);
    }
    await approveAll(s.as, s.companyId);
    await s.refresh();
    expect(await refusal(s.approve({ who: everyone }))).toMatch(/limit of 50 contractors/);
    await s.approve({ who: everyone.slice(0, 50) });
    await runDue(s.t);
    const sent = asked(s);
    expect(sent).toHaveLength(50);
    expect(new Set(sent.map(([bank]) => bank)).size).toBe(50);
    expect(sent.reduce((sum, [, cents]) => sum + cents, 0)).toBe((await s.runs())[0].totalCents);
    expect((await stages(s)).run).toBe("processing");
  });
});

describe("The largest run: 50 contractors and 400 jobs, held to Convex's limits", () => {
  const tally = (s: AchCompany) => s.t.run(async (ctx) => {
    const count: Record<string, number> = {};
    for (const e of await ctx.db.query("earnings").collect()) count[e.status] = (count[e.status] ?? 0) + 1;
    return count;
  });

  it("stops a cent short, puts all 400 jobs back, and leaves the way clear for the next run", { timeout: 120_000 }, async () => {
    const s = await achCompany({ availableCents: 1 });
    const everyone = await crowd(s, 8);
    await s.approve({ who: everyone, at: AFTER + DAY });
    expect(await tally(s)).toEqual({ payment_started: 400 });
    await later(s.t, DAY + 10 * MIN, HOUR);
    expect((await stages(s))).toMatchObject({ run: "failed", words: expect.stringMatching(/didn't cover the whole run/) });
    expect((await s.t.run((ctx) => ctx.db.query("payReleaseBatches").first()))!).toMatchObject({ status: "canceled", checks: 1, stopped: { code: "insufficient_funds" } });
    expect(await tally(s)).toEqual({ approved: 400 });
    s.stripe.world.available = 100_000_000;
    await s.refresh();
    await s.approve({ who: [s.ben] });
    await runDue(s.t);
    expect(asked(s)).toHaveLength(1);
  });

  it("is canceled at once: nothing in it can be requested while its pay is still being put back", { timeout: 120_000 }, async () => {
    const s = await achCompany({ availableCents: 1_000_000_000 });
    const everyone = await crowd(s, 8);
    const { batchId } = await s.approve({ who: everyone });
    let reads = 0;
    s.stripe.world.before = async ({ path }) => {
      // Stopped as the third contractor's turn is being checked.
      if (path.includes("financial_accounts") && (reads += 1) === 4) {
        expect(await s.cancel(batchId)).toEqual({ canceled: 48, requested: 2 });
        expect((await stages(s)).transfers["Cleaner"]).toBe("canceled");
        expect(await refusal(s.cancel(batchId))).toMatch(/already submitted/);
      }
    };
    await runDue(s.t);
    expect(asked(s)).toHaveLength(2);
    expect(await tally(s)).toEqual({ payment_started: 16, approved: 384 });
  });

  it("refuses a contractor with more jobs than one transfer can cover, in words", { timeout: 120_000 }, async () => {
    const s = await achCompany({ availableCents: 1_000_000_000 });
    s.configure({ maxRunCents: 1_000_000_000 });
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...e } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!;
      void [_id, _creationTime];
      for (let i = 0; i < 150; i += 1) await ctx.db.insert("earnings", e);
    });
    await s.refresh();
    expect(await refusal(s.approve({ who: [s.ana] }))).toMatch(/Ana Lopez has more than 150 jobs/);
  });
});

describe("Time passing between approval and sending", () => {
  const tip = async (s: AchCompany, amountCents: number) => {
    const jobId = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).find((e) => e.cleanerId === s.ana)!.jobId);
    return s.as.mutation(api.teamPay.recordTip, { companyId: s.companyId, jobId, amountCents, note: null, confirmedReceived: true });
  };

  it("a tip that comes in meanwhile doesn't stop the approved pay, and is owed on its own", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ at: AFTER + DAY });
    await tip(s, 500);
    await later(s.t, DAY + 10 * MIN, HOUR);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
    expect(await s.ready(s.ana)).toBe(500);
  });

  it("a tip taken back meanwhile does stop it: that isn't what was earned", async () => {
    const s = await achCompany();
    const { tipId } = await tip(s, 500);
    await approveAll(s.as, s.companyId);
    await s.refresh();
    await s.approve({ at: AFTER + DAY });
    await s.t.run(async (ctx) => {
      await ctx.db.patch(tipId, { status: "refunded" });
      const e = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!;
      await ctx.db.patch(e._id, { tipCents: 0 });
    });
    await later(s.t, DAY + 10 * MIN, HOUR);
    expect(asked(s)).toEqual([["usba_ben", 23_000]]);
    expect((await s.paymentOf(s.ana)).provider).toMatchObject({ state: "failed", failureCode: "amounts_changed" });
  });

  it("send now counts its hour from the approval, not from when the review was opened", async () => {
    const s = await achCompany();
    await s.refresh();
    // Approved 59 and a half minutes after opening it, and each request takes 40 seconds.
    s.stripe.world.before = ({ method }) => { if (method === "POST") vi.setSystemTime(Date.now() + 40_000); };
    await s.approve({ asOf: Date.now() - 59.5 * MIN });
    for (let i = 0; i < 80; i += 1) {
      await vi.advanceTimersByTimeAsync(1000);
      await s.t.finishInProgressScheduledFunctions();
    }
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
  });
});

describe("Records that outgrow one look", () => {
  it("settles a refusal on an account with thousands of older payouts", async () => {
    const s = await achCompany();
    const old = { id: "", object: "v2.money_management.payout_intent", livemode: false, status: "posted", amount: { value: 1, currency: "usd" }, from: {}, to: {}, metadata: {}, created: "2027-01-01T00:00:00Z", status_transitions: {} };
    for (let i = 0; i < 2500; i += 1) s.stripe.world.intents.push({ ...old, id: `poi_old_${i}` });
    s.stripe.world.behavior.set("usba_ana", "refuse");
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    expect(await s.paymentOf(s.ana)).toMatchObject({ status: "canceled", provider: { state: "failed", failureCode: "refused:payout_method_unsupported" } });
    expect(await s.ready(s.ana)).toBe(35_000);
  });

  it.each([[600, false], [1500, true]])("still shows a new tip on a paid job behind %i older ones, and says figures are missing only when some are: %s", async (older, missing) => {
    const s = await achCompany();
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...e } = (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!;
      void _creationTime;
      await ctx.db.patch(_id, { status: "paid", tipCents: 700, tipsPaidCents: 0 });
      for (let i = 0; i < older; i += 1) await ctx.db.insert("earnings", { ...e, status: "paid", cleanerId: s.ben, jobStartsAt: e.jobStartsAt - 40 * DAY });
    });
    const view = await s.view();
    expect(view.contractors.find((w) => w.cleanerId === s.ana)!.readyCents).toBe(700);
    expect(view.partial).toBe(missing);
  });
});

describe("Money that comes back", () => {
  it("after receipt was confirmed: the record stays, the pay is owed again, and nothing is sent until it's reviewed", async () => {
    const s = await achCompany({ availableCents: 200_000 });
    s.stripe.world.behavior.set("usba_ana", "posted");
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    const paymentId = (await s.paymentOf(s.ana))._id;
    await s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId, paidOn: "2027-03-09", confirmedPaid: true });
    expect((await s.view()).totals.paidCents).toBe(0); // The period shown ends March 7.
    s.stripe.comeBack("usba_ana");
    await later(s.t, 2 * HOUR);
    // Stripe could still retry it there, so it isn't owed yet and can't be paid a second time.
    let p = (await s.t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(p).toMatchObject({ status: "paid", paidOn: "2027-03-09", provider: { state: "uncertain", achState: "review", failureCode: "payout_method_closed" } });
    expect((await stages(s)).transfers.Ana).toBe("needs_attention");
    expect(await s.ready(s.ana)).toBe(0);
    expect((await s.notices()).map((n) => n.headline)).toEqual(["A transfer you confirmed has a problem"]);
    expect(await refusal(s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId, confirmed: false }))).toMatch(/Confirm/);
    await s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId, confirmed: true });
    await runDue(s.t);
    p = (await s.t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(p).toMatchObject({ status: "paid", paidOn: "2027-03-09", amountCents: 35000, provider: { state: "returned", ref: "poi_test_1" } });
    expect(p.provider!.history.map((h) => h.state)).toEqual(["reserved", "uncertain", "submitted", "uncertain", "returned"]);
    // Owed again, and paused: no run, now or later, picks it up by itself.
    const ana = (await s.view()).contractors.find((w) => w.cleanerId === s.ana)!;
    expect(ana).toMatchObject({ readyCents: 0, heldCents: 35000, holds: [expect.objectContaining({ category: "returned_payment" })] });
    await s.refresh();
    expect((await s.preview({ who: [s.ana] })).recipients).toEqual([]);
    expect((await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" } as never).catch(() => null)) !== undefined).toBe(true);
    // Reviewed: the Owner resumes it and pays it again, as a new payment. The first stays as it was.
    await s.as.mutation(api.payRelease.resume, { companyId: s.companyId, holdId: ana.holds[0].holdId, note: "New bank confirmed by phone" });
    s.stripe.enroll(s.ana, "ana2", { last4: "4444" });
    s.configure({ destinations: { ...s.config.destinations, [s.ana]: { recipient: "acct_ana2", bank: "usba_ana2", preference: s.preferences[s.ana] } } });
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ana2", 35000]]);
    expect((await s.t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("paid");
  });

  it("before receipt was confirmed: it can't be confirmed, and stopping it owes the pay again, paused", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    s.stripe.post("usba_ben");
    s.stripe.comeBack("usba_ben", "payout_method_does_not_exist");
    await later(s.t, 5 * MIN);
    const p = await s.paymentOf(s.ben);
    expect(await refusal(s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: p._id, paidOn: "2027-03-09", confirmedPaid: true }))).toMatch(/hasn't been accepted/);
    expect((await s.runs())[0].recipients.find((r) => r.name === "Ben Ortiz")!.transfer).toMatchObject({ stage: "needs_attention", action: "stop_in_stripe", words: expect.stringMatching(/the bank account doesn't exist/) });
    await s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId: p._id, confirmed: true });
    await runDue(s.t);
    expect(await s.paymentOf(s.ben)).toMatchObject({ status: "canceled", provider: { state: "returned" } });
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.ben)).toMatchObject({ readyCents: 0, heldCents: 23000 });
    expect(s.stripe.posts()).toHaveLength(2);
  });

  it("canceled in the Stripe Dashboard while still processing: found by reading, owed again and paused, with no second request", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    s.stripe.world.intents[0].status = "canceled";
    await later(s.t, 6 * MIN);
    expect(await s.paymentOf(s.ana)).toMatchObject({ status: "canceled", provider: { state: "canceled", ref: "poi_test_1" } });
    expect((await s.view()).contractors.find((w) => w.cleanerId === s.ana)).toMatchObject({ readyCents: 0, heldCents: 35_000 });
    expect(s.stripe.posts()).toHaveLength(1);
  });

  it("a tip that arrives while the pay is on its way isn't lost or paid twice when the transfer comes back", async () => {
    const s = await achCompany({ availableCents: 200_000 });
    await s.refresh();
    await s.approve({ who: [s.ana] });
    await runDue(s.t);
    const jobId = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).find((e) => e.cleanerId === s.ana)!.jobId);
    await s.as.mutation(api.teamPay.recordTip, { companyId: s.companyId, jobId, amountCents: 2000, note: null, confirmedReceived: true });
    s.stripe.comeBack("usba_ana");
    await later(s.t, 5 * MIN);
    await s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ana))._id, confirmed: true });
    await runDue(s.t);
    const e = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).find((row) => row.cleanerId === s.ana)!);
    // The total changed, so it goes back to the Owner to approve before anything can be paid.
    expect(e).toMatchObject({ totalCents: 37000, tipCents: 2000, status: "needs_review", tipsPaidCents: 0 });
  });
});

describe("What the screens and records hold", () => {
  it("walks the Owner through setup, one step at a time, with nothing pretended", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-z", "Zed Cleaning");
    const none = await as.query(api.payAch.setup, { companyId, asOf: Date.now() });
    expect(none).toMatchObject({ configured: false, ready: false, balance: null, limits: null });
    expect(none.steps.map((step) => [step.id, step.state])).toEqual([["account", "action"], ["verified", "waiting"], ["sending", "waiting"], ["funds", "waiting"], ["contractors", "waiting"]]);
    expect(await as.mutation(api.payAch.refresh, { companyId })).toMatchObject({ asked: false });

    const s = await achCompany({ t, availableCents: 58400 });
    s.stripe.world.inbound = 12_345;
    s.stripe.world.recipients.get("acct_ben")!.ach = "pending";
    const setup = () => s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() });
    expect((await setup()).steps.map((step) => step.state)).toEqual(["done", "action", "done", "action", "action"]);
    await s.refresh();
    const after = await setup();
    expect(after.steps.map((step) => step.state)).toEqual(["done", "done", "done", "done", "action"]);
    expect(after.balance).toMatchObject({ ok: true, availableCents: 58400, inboundPendingCents: 12_345, committedCents: 0 });
    expect(after.contractors).toEqual([expect.objectContaining({ name: "Ben Ortiz", ready: false, words: expect.stringMatching(/reviewing/) }), expect.objectContaining({ name: "Ana Lopez", ready: true, bank: "Bank ending 1111" })]);
    for (const step of after.steps) if (step.state === "action") expect(step.next, step.id).toBeTruthy();
    vi.stubEnv("ACH_SEND", "");
    expect((await setup()).steps[2]).toMatchObject({ state: "action", words: expect.stringMatching(/Turned off/) });
    expect((await setup()).ready).toBe(false);
  });

  it("keeps employees and supplier workers out, whatever is in the bank list", async () => {
    const s = await achCompany();
    await s.t.run(async (ctx) => { await ctx.db.patch(s.ana, { engagement: "employee" }); await ctx.db.patch(s.ben, { engagement: "subcontractor" }); });
    await s.refresh();
    expect((await s.view()).contractors).toEqual([]);
    const p = await s.preview();
    expect(p.recipients).toEqual([]);
    expect(p.excluded.map((x) => x.words).join(" ")).toMatch(/payroll[^]*subcontractor/);
    expect(await refusal(s.approve())).toMatch(/Nobody selected/);
  });

  it("never stores or shows a key, a routing number, a whole provider ID or Stripe's own words", async () => {
    const s = await achCompany();
    s.stripe.world.behavior.set("usba_ben", "refuse");
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    s.stripe.comeBack("usba_ana");
    await later(s.t, 5 * MIN);
    const stored = JSON.stringify(await s.t.run(async (ctx) => [await ctx.db.query("events").collect(), await ctx.db.query("memberNotices").collect(), await ctx.db.query("teamPayments").collect(), await ctx.db.query("achBalances").collect(), await ctx.db.query("achEnrollments").collect(), await ctx.db.query("payReleaseBatches").collect(), (await ctx.db.system.query("_scheduled_functions").collect()).map((f) => f.args)]));
    expect(stored).not.toMatch(/rk_test|110000000|own words|Test Bank/);
    const shown = JSON.stringify([await s.runs(), await s.view(), await s.preview(), await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() })]);
    expect(shown).not.toMatch(/rk_test|110000000|own words|acct_|usba_|poi_test|fa_test_alpha/);
    // A notice carries no name and no amount.
    for (const n of await s.notices()) expect(n.headline + n.summary).not.toMatch(/Ana|Ben|\$/);
  });

  it("tells only the Owners", async () => {
    const s = await achCompany({ availableCents: 58399 });
    await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    await s.refresh();
    await s.approve({ at: AFTER + HOUR });
    await later(s.t, HOUR + 5 * MIN);
    expect((await s.notices()).map((n) => n.memberId)).toEqual([s.ownerId]);
  });

  it("a review reminder asks Stripe for nothing", async () => {
    const s = await achCompany();
    await s.as.mutation(api.payRelease.saveSchedule, { companyId: s.companyId, cadence: "weekly", time: "09:00", startOn: "2027-03-16" });
    vi.setSystemTime(Date.UTC(2027, 2, 16, 14, 30));
    expect(await s.t.mutation(internal.payRelease.remindSweep, {})).toBe(1);
    await runDue(s.t);
    expect(s.stripe.request).not.toHaveBeenCalled();
    expect(await s.payments()).toEqual([]);
  });

  it("carries the run's history: who approved, when it ran, how much, every step and why", async () => {
    const s = await achCompany();
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((e) => e.type.startsWith("team_pay")).map((e) => [e.type, e.actor.kind]));
    expect(events).toEqual([["team_pay.released", "member"], ["team_pay.release_started", "system"], ["team_payment.ach_requested", "system"], ["team_payment.ach_checked", "system"], ["team_payment.ach_requested", "system"], ["team_payment.ach_checked", "system"]]);
    const run = (await s.runs())[0];
    expect(run.run).toMatchObject({ approvedBy: expect.any(String), startedAt: expect.any(Number) });
    expect(run.recipients[0].transfer).toMatchObject({ requestedAt: expect.any(Number) });
    expect(run.recipients[0].payout?.ref).toMatch(/^…/);
  });
});

/** Whatever Stripe does and whatever is pressed, nobody is paid twice and nobody is quietly left unpaid. */
describe("Any order of trouble", () => {
  const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  it.each((process.env.ACH_FUZZ_SEEDS ?? "1,2,3,4").split(",").map(Number))("asks once per payment and owes exactly what wasn't sent (seed %i)", { timeout: 60_000 }, async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V => from[Math.floor(next() * from.length)];
    const s = await achCompany({ availableCents: 70_000 });
    const who: Id<"cleaners">[] = [s.ana, s.ben];
    for (let i = 0; i < 30; i += 1) {
      const step = pick(["approve", "schedule", "cancel", "behave", "post", "back", "stop", "off", "on", "fund", "check", "confirm", "resume", "wait", "work", "pump"] as const);
      const rows = await s.payments();
      const some = rows.length ? pick(rows) : null;
      const tolerate = (work: Promise<unknown>) => work.catch((error: { data?: unknown }) => { if (error?.data === undefined) throw error; });
      if (step === "approve" || step === "schedule") { await s.refresh(); await tolerate(s.approve({ who: next() < 0.5 ? who : [pick(who)], ...(step === "schedule" ? { at: Date.now() + 10 * MIN } : {}) })); }
      if (step === "cancel" && some?.batchId) await tolerate(s.cancel(some.batchId));
      if (step === "behave") s.stripe.world.behavior.set(pick(["usba_ana", "usba_ben"]), pick(["ok", "posted", "lost", "never", "refuse", "error", "wrong"] as const));
      if (step === "post") for (const row of s.stripe.world.intents) if (row.status === "processing" && next() < 0.7) { row.status = "posted"; row.status_transitions.posted_at = new Date(Date.now()).toISOString(); }
      if (step === "back") { const row = s.stripe.world.intents.filter((x) => ["posted", "processing"].includes(x.status)).at(-1); if (row) { row.status = "requires_action"; row.next_action = { type: "handle_failure", handle_failure: { failure_reason: "payout_method_closed" } }; s.stripe.world.available += row.amount.value; } }
      if (step === "stop" && some) await tolerate(s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId: some._id, confirmed: true }));
      if (step === "off") vi.stubEnv("ACH_SEND", "");
      if (step === "on") vi.stubEnv("ACH_SEND", "test");
      if (step === "fund") s.stripe.world.available = pick([0, 23_200, 35_200, 58_399, 58_400, 200_000]);
      if (step === "check" && some) await tolerate(s.as.mutation(api.payRelease.checkPayout, { companyId: s.companyId, paymentId: some._id }));
      if (step === "confirm" && some) await tolerate(s.as.mutation(api.teamPay.confirmPaid, { companyId: s.companyId, paymentId: some._id, paidOn: "2027-03-09", confirmedPaid: true }));
      if (step === "resume") for (const hold of await s.t.run(async (ctx) => (await ctx.db.query("payHolds").collect()).filter((h) => h.status === "active"))) await s.as.mutation(api.payRelease.resume, { companyId: s.companyId, holdId: hold._id, note: "Looked into it" });
      if (step === "work") { await worked(s.t, s.as, s.companyId, pick(who), pick([4_000, 9_900])); await approveAll(s.as, s.companyId); }
      if (step === "pump") await s.pump();
      await later(s.t, step === "wait" ? pick([5 * MIN, 70 * MIN]) : pick([0, MIN]));

      // One request per payment, for exactly its amount, and never more out than the company had.
      const keys = s.stripe.posts().map((c) => c.key);
      expect(new Set(keys).size, `step ${i} ${step}: a payment was asked for twice`).toBe(keys.length);
      const now = await s.payments();
      const earnings = await s.t.run((ctx) => ctx.db.query("earnings").collect());
      for (const e of earnings) {
        // Money that went and hasn't come back for good, for this job: never more than one payment's worth.
        const alive = now.filter((p) => p.parts.some((part) => part.earningId === e._id) && !["canceled", "failed", "returned"].includes(p.provider?.state ?? ""));
        expect(alive.length, `step ${i} ${step}: a job is in two payments`).toBeLessThanOrEqual(1);
        const gone = s.stripe.world.intents.filter((x) => ["processing", "posted"].includes(x.status) && now.find((p) => p.provider?.operationKey === x.metadata.selestial_operation)?.parts.some((part) => part.earningId === e._id));
        expect(gone.length, `step ${i} ${step}: a job was sent twice`).toBeLessThanOrEqual(1);
        if (gone.length) expect(e.status, `step ${i} ${step}: a job that was sent is owed again`).toMatch(/payment_started|paid/);
      }
      // Whatever isn't in a live payment is still owed, in full.
      const live = new Set(now.filter((p) => !["canceled", "failed", "returned"].includes(p.provider?.state ?? "")).flatMap((p) => p.parts.map((part) => part.earningId as string)));
      for (const e of earnings) if (!live.has(e._id)) expect(e.status, `step ${i} ${step}: a job lost its pay`).toMatch(/approved|needs_review|calculated/);
    }
  });
});
