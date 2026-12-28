/**
 * @vitest-environment edge-runtime
 *
 * Recurring autopay for company-funded ACH (convex/payAutopay.ts), through the real backend with Stripe replaced. It opens
 * ordinary runs, so everything convex/teamPayAch.test.ts proves about sending holds here too; these prove who may turn it
 * on, what a payday pays, and that a payday happens once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { achCompany, AFTER, approveAll, asked, crowd, DAY, directDeposit, HOUR, later, MIN, runDue, worked } from "../tests/achHarness";
import { addMember, company, dispatchCleaner, person, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localMoment } from "./lib/finance/release";

const TZ = "America/Chicago";
const FIRST = "2027-03-12"; // the Friday after the work, 9 AM Chicago
const at = (day: string, time = "09:00") => localMoment(day, time, TZ);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AFTER);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Choice = { cadence?: "weekly" | "biweekly" | "monthly"; firstOn?: string; time?: string; endOn?: string | null; contractors?: { cleanerId: Id<"cleaners">; capCents: number }[]; runLimitCents?: number };

async function setup(options: Parameters<typeof achCompany>[0] = {}) {
  const s = await achCompany({ availableCents: 1_000_000, ...options });
  vi.stubEnv("ACH_AUTOPAY", "on");
  await s.refresh();
  const choice = (c: Choice = {}) => ({ companyId: s.companyId, cadence: "weekly" as const, firstOn: FIRST, time: "09:00", endOn: null, contractors: [{ cleanerId: s.ana, capCents: 50_000 }, { cleanerId: s.ben, capCents: 50_000 }], runLimitCents: 100_000, ...c });
  let keys = 0;
  const review = (c: Choice = {}) => s.as.query(api.payAutopay.review, { ...choice(c), asOf: Date.now() });
  const authorize = async (c: Choice = {}, clientKey = `autopay-key-${(keys += 1)}`) => {
    await s.refresh();
    const r = await review(c);
    return s.as.mutation(api.payAutopay.authorize, { ...choice(c), bindsTo: r.bindsTo, clientKey, confirmed: true });
  };
  const sweep = () => s.t.mutation(internal.payAutopay.sweep, {});
  /** The clock reaches a moment and the five-minute sweep runs, as the scheduler would have it. */
  const reach = async (moment: number) => {
    if (moment > Date.now()) await vi.advanceTimersByTimeAsync(moment - Date.now());
    await sweep();
    await runDue(s.t);
  };
  const panel = () => s.as.query(api.payAutopay.panel, { asOf: Date.now(), companyId: s.companyId });
  const outcomes = () => s.t.run(async (ctx) => (await ctx.db.query("payAutopayRuns").collect()).map((r) => [r.dueOn, r.outcome, r.code ?? null]));
  const plan = () => s.t.run(async (ctx) => (await ctx.db.query("payAutopays").collect()).find((p) => p.companyId === s.companyId)!);
  return { ...s, choice, review, authorize, sweep, reach, panel, outcomes, plan };
}
type S = Awaited<ReturnType<typeof setup>>;
const more = async (s: S, cents: number, startsAt: number, who = s.ana) => { const id = await worked(s.t, s.as, s.companyId, who, cents, startsAt); await approveAll(s.as, s.companyId); return id; };
const headlines = async (s: S) => (await s.notices()).map((n) => n.headline);

describe("Turning autopay on", () => {
  it("shows exactly what is agreed to, then pays the first payday without another click", { timeout: 30_000 }, async () => {
    const s = await setup({ availableCents: 58400 });
    const r = await s.review({ runLimitCents: 58400 });
    expect(r).toMatchObject({ ok: true, problems: [], sandbox: true });
    expect(r.next).toEqual([
      { on: "2027-03-12", words: expect.stringMatching(/Fri, Mar 12, 2027.*9:00 AM CST/), covers: "Work through the end of Thu, Mar 11 that you approved by then" },
      { on: "2027-03-19", words: expect.stringMatching(/9:00 AM CDT/), covers: expect.stringMatching(/Thu, Mar 18/) },
      { on: "2027-03-26", words: expect.stringMatching(/9:00 AM CDT/), covers: expect.stringMatching(/Thu, Mar 25/) },
    ]);
    expect(r.contractors).toEqual([{ cleanerId: s.ana, name: "Ana Lopez", capCents: 50_000, last4: "1111" }, { cleanerId: s.ben, name: "Ben Ortiz", capCents: 50_000, last4: "2222" }]);
    expect(r.words.join(" ")).toMatch(/until I cancel.*without asking me again.*\$584\.00.*\$2\.00 fee buffer.*own Stripe balance.*New contractors, changed bank details/);
    await s.authorize({ runLimitCents: 58400 });
    await s.reach(at(FIRST) - MIN);
    expect(s.stripe.posts()).toEqual([]);
    await s.reach(at(FIRST) + 2 * MIN);
    expect(asked(s)).toEqual([["usba_ana", 35000], ["usba_ben", 23000]]);
    const [run] = await s.runs();
    expect(run).toMatchObject({ period: { from: "2027-03-05", to: "2027-03-11" }, scheduledFor: at(FIRST), totalCents: 58000, run: { stage: "processing", autopay: { payday: FIRST, revision: 1 } } });
    expect((await s.panel()).history[0]).toMatchObject({ payOn: FIRST, outcome: "released", stage: "processing", totalCents: 58000, leftOut: [] });
    expect((await s.plan()).nextOn).toBe("2027-03-19");
  });

  it("is off unless its own switch is on, and one-time runs never need it", async () => {
    const s = await setup();
    vi.stubEnv("ACH_AUTOPAY", undefined);
    expect((await s.review()).problems).toEqual([expect.stringMatching(/turned off here/)]);
    expect(await refusal(s.authorize())).toMatch(/turned off here/);
    for (const value of ["", "true", "ON", "test"]) { vi.stubEnv("ACH_AUTOPAY", value); expect((await s.panel()).on, value).toBe(false); }
    await s.approve();
    await runDue(s.t);
    expect(asked(s)).toHaveLength(2);
  });

  it("needs the Owner themselves, signed in recently, saying yes to exactly what was shown", async () => {
    const s = await setup();
    const r = await s.review();
    const send = { ...s.choice(), bindsTo: r.bindsTo, clientKey: "authorize-key-1", confirmed: true };
    const by = (who: { mutation: typeof s.as.mutation }, change = {}) => refusal(who.mutation(api.payAutopay.authorize, { ...send, ...change }));
    expect(await by(s.as, { confirmed: false })).toMatch(/Confirm/);
    for (const change of [{ runLimitCents: 100_001 - 2 }, { time: "09:01" }, { cadence: "biweekly" }, { firstOn: "2027-03-13" }, { endOn: "2027-06-01" }, { contractors: [send.contractors[0]] }, { contractors: [{ ...send.contractors[0], capCents: 50_001 }, send.contractors[1]] }]) expect(await by(s.as, change), JSON.stringify(change)).toMatch(/changed since you reviewed/);
    expect(await by(s.t.withIdentity({ ...person("owner-a"), act: "someone_else" }))).toMatch(/signed in as themselves/);
    expect(await by(s.t.withIdentity(person("owner-a", { fva: [30, 30] })))).toMatch(/confirm it's you/);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    expect(await by(manager)).toBeTruthy();
    expect(await refusal(manager.query(api.payAutopay.panel, { companyId: s.companyId, asOf: Date.now() }))).toBeTruthy();
    const bravo = await company(s.t, "owner-b", "Bravo Cleaning");
    expect(await refusal(bravo.as.query(api.payAutopay.review, { ...s.choice(), companyId: bravo.companyId, asOf: Date.now() }))).toBe("Not found.");
    expect(await refusal(bravo.as.mutation(api.payAutopay.authorize, { ...send, companyId: bravo.companyId }))).toBe("Not found.");
    expect(await refusal(bravo.as.mutation(api.payAutopay.pause, { companyId: s.companyId }))).toBe("Not found.");
    vi.stubEnv("STAFF_BOOTSTRAP_EMAIL", "support@selestial.example");
    vi.stubEnv("SUPPORT_ACCESS", "on");
    const staff = s.t.withIdentity({ subject: "user_support_admin", email: "support@selestial.example", emailVerified: true, name: "Sam Support", fva: [1, 1] });
    const supportSessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Autopay question" });
    const inside = { companyId: s.companyId, supportSessionId };
    for (const run of [staff.query(api.payAutopay.panel, { ...inside, asOf: Date.now() }), staff.query(api.payAutopay.review, { ...s.choice(), ...inside, asOf: Date.now() }), staff.mutation(api.payAutopay.authorize, { ...send, ...inside }), staff.mutation(api.payAutopay.pause, inside)]) expect(await refusal(run)).toMatch(/can't|view only/);
    expect(await s.t.run(async (ctx) => [...(await ctx.db.query("payAutopays").collect()), ...(await ctx.db.query("payAutopayAuthorizations").collect())])).toEqual([]);
    // The same request from the Owner works, once, however often it is sent.
    const both = await Promise.all([s.as.mutation(api.payAutopay.authorize, send), s.as.mutation(api.payAutopay.authorize, send)]);
    expect(both.map((x) => x.repeated).sort()).toEqual([false, true]);
    expect(await by(s.as, { bindsTo: "0".repeat(24) })).toMatch(/already used/);
  });

  it("refuses a day that has passed, a limit over the company's own, and a contractor Stripe doesn't confirm", async () => {
    const s = await setup();
    expect((await s.review({ firstOn: "2027-03-08" })).problems[0]).toMatch(/hasn't passed/);
    expect((await s.review({ firstOn: "2029-03-09" })).problems[0]).toMatch(/within a year/);
    expect((await s.review({ endOn: "2027-03-11" })).problems[0]).toMatch(/before the first/);
    expect((await s.review({ runLimitCents: 100_001 })).problems[0]).toMatch(/\$1,000\.00/);
    expect((await s.review({ contractors: [] })).problems[0]).toMatch(/at least one/);
    s.stripe.world.recipients.get("acct_ben")!.ach = "restricted";
    await s.refresh();
    expect((await s.review()).problems[0]).toMatch(/Ben Ortiz/);
    expect(await refusal(s.authorize())).toMatch(/Ben Ortiz/);
  });
});

describe("A reminder is never consent", () => {
  it("goes off week after week, with autopay's switch on, and asks Stripe for nothing", async () => {
    const s = await setup();
    const before = s.stripe.world.calls.length;
    await s.as.mutation(api.payRelease.saveSchedule, { companyId: s.companyId, cadence: "weekly", time: "09:00", startOn: FIRST });
    for (let week = 0; week < 4; week += 1) {
      await vi.advanceTimersByTimeAsync(at(FIRST) + week * 7 * DAY + HOUR - Date.now());
      await s.t.mutation(internal.payRelease.remindSweep, {});
      await s.sweep();
      await runDue(s.t);
    }
    expect(await s.t.run(async (ctx) => (await ctx.db.query("payReleaseReminders").collect()).length)).toBe(4);
    expect(s.stripe.world.calls.length).toBe(before);
    expect(await s.payments()).toEqual([]);
    expect((await s.panel()).plan).toBeNull();
  });
});

describe("What a payday pays", () => {
  it("pays completed work through the day before, approved by its moment, older amounts included, for the people named", async () => {
    const s = await setup();
    await s.authorize();
    await more(s, 1_000, Date.UTC(2027, 1, 16, 16)); // three weeks before anything else: still owed
    await more(s, 2_000, at("2027-03-11", "20:00")); // finished Thursday night
    await more(s, 4_000, at(FIRST, "06:00")); // Friday morning, payday itself
    const hire = await dispatchCleaner(s.as, s.companyId, "Cam Reyes");
    s.stripe.enroll(hire, "cam", { last4: "3333" });
    s.configure({ destinations: { ...s.config.destinations, [hire]: { recipient: "acct_cam", bank: "usba_cam", preference: await directDeposit(s.t, s.companyId, hire, s.ownerId) } } });
    await more(s, 9_000, Date.UTC(2027, 2, 3, 16), hire);
    // Done in time, approved a minute after the cutoff.
    await worked(s.t, s.as, s.companyId, s.ana, 8_000, Date.UTC(2027, 2, 4, 16));
    await vi.advanceTimersByTimeAsync(at(FIRST) + MIN - Date.now());
    await approveAll(s.as, s.companyId);
    await s.reach(at(FIRST) + 3 * MIN);
    expect(asked(s)).toEqual([["usba_ana", 38_000], ["usba_ben", 23_000]]);
    expect((await s.panel()).history[0].leftOut).toEqual([{ name: "Ana Lopez", cents: 8_000, words: expect.stringMatching(/next payday covers it/) }]);
    // The next payday picks up what this one left, and still not the new hire.
    await s.reach(at("2027-03-19") + MIN);
    expect(asked(s).slice(2)).toEqual([["usba_ana", 12_000]]);
  });

  it("leaves out a pause, a tip nobody reviewed and pay for a visit that never finished, and says so", async () => {
    const s = await setup();
    const job = await more(s, 5_000, Date.UTC(2027, 2, 4, 16));
    await s.t.run((ctx) => ctx.db.patch(job, { status: "cancelled" }));
    await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ben, earningIds: [], category: "verification", reason: "Hours in question", reviewerId: s.ownerId, reviewOn: "2027-03-20" });
    await s.authorize();
    await s.reach(at(FIRST) + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000]]);
    expect((await s.panel()).history[0].leftOut).toEqual([{ name: "Ana Lopez", cents: 5_000, words: expect.stringMatching(/wasn't completed/) }, { name: "Ben Ortiz", cents: 23_000, words: expect.stringMatching(/paused/) }]);
    expect(await headlines(s)).toEqual(["Autopay left someone out"]);
    // A tip that comes once Ana's pay is on its way waits for a person too.
    const first = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).find((e) => e.cleanerId === s.ana && e.totalCents === 35_000)!.jobId);
    await s.as.mutation(api.teamPay.recordTip, { companyId: s.companyId, jobId: first, amountCents: 700, note: null, confirmedReceived: true });
    await s.reach(at("2027-03-19") + MIN);
    expect(asked(s)).toHaveLength(1);
    expect((await s.panel()).history[0].leftOut.map((l) => l.words).join(" ")).toMatch(/tip that came after/);
  });

  it("over anyone's limit, or the run's, sends nothing at all: it isn't trimmed or split", async () => {
    const s = await setup();
    await s.authorize({ contractors: [{ cleanerId: s.ana, capCents: 34_999 }, { cleanerId: s.ben, capCents: 50_000 }] });
    await s.reach(at(FIRST) + MIN);
    expect(await s.outcomes()).toEqual([[FIRST, "blocked", "over_contractor_limit"]]);
    expect((await s.panel()).history[0].leftOut).toEqual([{ name: "Ana Lopez", cents: 35_000, words: "More than the limit you set for them." }]);
    await s.authorize({ firstOn: "2027-03-19", runLimitCents: 58_399 });
    await s.reach(at("2027-03-19") + MIN);
    expect((await s.outcomes()).at(-1)).toEqual(["2027-03-19", "blocked", "over_run_limit"]);
    expect((await s.panel()).history[0]).toMatchObject({ words: expect.stringMatching(/needed \$584\.00; the limit is \$583\.99/), next: expect.stringMatching(/authorize a higher limit/) });
    expect(s.stripe.posts()).toEqual([]);
    expect(await s.payments()).toEqual([]);
    expect(await headlines(s)).toEqual(["An autopay payday wasn't sent", "An autopay payday wasn't sent"]);
    // The plan goes on: what was owed is paid when it fits.
    await s.authorize({ firstOn: "2027-03-26", runLimitCents: 58_400 });
    await s.reach(at("2027-03-26") + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
  });

  it("a cent short on payday, sends nothing, and the next payday covers both once the money is there", async () => {
    const s = await setup({ availableCents: 58_399 });
    await s.authorize();
    await s.reach(at(FIRST) + MIN);
    expect(s.stripe.posts()).toEqual([]);
    expect((await s.panel()).history[0]).toMatchObject({ outcome: "released", stage: "failed", words: expect.stringMatching(/didn't cover the whole run/) });
    expect(await headlines(s)).toEqual(["A pay run didn't send"]);
    s.stripe.world.available = 58_400;
    await s.reach(at("2027-03-19") + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
  });

  it("never pays again by itself what came back", async () => {
    const s = await setup();
    await s.authorize();
    await s.reach(at(FIRST) + MIN);
    s.stripe.post("usba_ben");
    s.stripe.comeBack("usba_ben");
    await later(s.t, 6 * MIN);
    // While Stripe could still retry it, it stays reserved. Once stopped, it is paused.
    await s.as.mutation(api.payRelease.stopFailedPayout, { companyId: s.companyId, paymentId: (await s.paymentOf(s.ben))._id, confirmed: true });
    await runDue(s.t);
    await s.reach(at("2027-03-19") + MIN);
    await s.reach(at("2027-03-26") + MIN);
    expect(asked(s)).toHaveLength(2);
    expect((await s.panel()).history[0].leftOut).toEqual([{ name: "Ben Ortiz", cents: 23_000, words: expect.stringMatching(/paused/) }]);
  });
});

describe("A payday happens once", () => {
  it("however many times the clock, the sweep or the worker fires, and all at once", async () => {
    const s = await setup();
    await s.authorize();
    const { _id: autopayId } = await s.plan();
    await vi.advanceTimersByTimeAsync(at(FIRST) + MIN - Date.now());
    await Promise.all([s.sweep(), s.sweep(), ...Array.from({ length: 5 }, () => s.t.mutation(internal.payAutopay.occur, { autopayId, payOn: FIRST }))]);
    await runDue(s.t);
    for (let i = 0; i < 3; i += 1) { await s.sweep(); await s.t.mutation(internal.payAutopay.occur, { autopayId, payOn: FIRST }); await s.t.mutation(internal.payAutopay.occur, { autopayId, payOn: "2027-03-19" }); await runDue(s.t); }
    expect(await s.outcomes()).toEqual([[FIRST, "released", null]]);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
    // Authorized again for later the same day: a payday of its own, for what is owed by then and nothing already sent.
    await more(s, 3_000, Date.UTC(2027, 2, 5, 16));
    await s.authorize({ time: "17:00" });
    await s.reach(at(FIRST, "17:00") + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000], ["usba_ana", 3_000]]);
    expect(await s.outcomes()).toEqual([[FIRST, "released", null], [FIRST, "released", null]]);
  });

  it("and only for the payday it was called for", async () => {
    const s = await setup();
    await s.authorize();
    const { _id: autopayId } = await s.plan();
    await vi.advanceTimersByTimeAsync(at(FIRST) + MIN - Date.now());
    for (const payOn of ["2027-03-05", "2027-03-19"]) await s.t.mutation(internal.payAutopay.occur, { autopayId, payOn });
    await runDue(s.t);
    expect(await s.outcomes()).toEqual([]);
    expect(s.stripe.posts()).toEqual([]);
  });

  it("against the Owner paying the same work by hand at the same moment: one reservation for each job", async () => {
    const s = await setup();
    await s.authorize();
    const { _id: autopayId } = await s.plan();
    await vi.advanceTimersByTimeAsync(at(FIRST) - Date.now());
    await s.refresh();
    const args = s.ask();
    const p = await s.preview({ asOf: args.asOf });
    const both = await Promise.allSettled([s.as.mutation(api.payRelease.release, { ...args, bindsTo: p.bindsTo, clientKey: "by-hand-0001", confirmed: true }), s.t.mutation(internal.payAutopay.occur, { autopayId, payOn: FIRST })]);
    expect(both.some((r) => r.status === "fulfilled")).toBe(true);
    await runDue(s.t);
    await s.sweep();
    await runDue(s.t);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
    const claimed = (await s.payments()).filter((x) => x.status !== "canceled").flatMap((x) => x.parts.map((part) => part.earningId));
    expect(new Set(claimed).size).toBe(claimed.length);
  });

  it("missed while nothing ran: each is written down, nobody is paid in a burst, and the next one is on time", async () => {
    const s = await setup();
    await s.authorize();
    // Nothing runs for three weeks and a day.
    await vi.advanceTimersByTimeAsync(at("2027-04-03") - Date.now());
    await s.sweep();
    await runDue(s.t);
    expect(await s.outcomes()).toEqual([[FIRST, "missed", "missed_window"], ["2027-03-19", "missed", "missed_window"], ["2027-03-26", "missed", "missed_window"], ["2027-04-02", "missed", "missed_window"]]);
    expect(s.stripe.posts()).toEqual([]);
    expect(await headlines(s)).toHaveLength(4);
    expect((await s.plan()).nextOn).toBe("2027-04-09");
    await s.reach(at("2027-04-09") + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000], ["usba_ben", 23_000]]);
  });

  it("back within the hour after a gap: only that payday is paid", async () => {
    const s = await setup();
    await s.authorize();
    await vi.advanceTimersByTimeAsync(at("2027-03-19") + 30 * MIN - Date.now());
    await s.sweep();
    await runDue(s.t);
    expect(await s.outcomes()).toEqual([[FIRST, "missed", "missed_window"], ["2027-03-19", "released", null]]);
    expect(asked(s)).toHaveLength(2);
  });
});

describe("Stopping it", () => {
  it("skips one payday, or puts it back, and what it left is paid on the next", async () => {
    const s = await setup();
    await s.authorize();
    const skip = (payOn: string, on = true) => s.as.mutation(api.payAutopay.skipNext, { companyId: s.companyId, payOn, skip: on });
    expect(await refusal(skip("2027-03-19"))).toMatch(/isn't the next payday/);
    await skip(FIRST);
    expect((await s.panel()).plan!.next[0]).toMatchObject({ on: FIRST, skipped: true });
    await s.reach(at(FIRST) + MIN);
    await skip("2027-03-19");
    await skip("2027-03-19", false);
    await s.reach(at("2027-03-19") + MIN);
    await s.reach(at("2027-03-26") + MIN);
    expect(await s.outcomes()).toEqual([[FIRST, "skipped", null], ["2027-03-19", "released", null], ["2027-03-26", "empty", null]]);
    expect(asked(s)).toHaveLength(2);
    expect(await headlines(s)).toEqual([]);
  });

  it("paused before a payday, nothing is sent until the Owner reviews and authorizes again", async () => {
    const s = await setup();
    await s.authorize();
    expect(await s.as.mutation(api.payAutopay.pause, { companyId: s.companyId })).toEqual({ canceled: 0, already: false });
    await s.reach(at(FIRST) + MIN);
    await s.reach(at("2027-03-19") + MIN);
    expect(await s.outcomes()).toEqual([]);
    expect(s.stripe.posts()).toEqual([]);
    expect((await s.panel()).plan).toMatchObject({ status: "paused", next: [], paused: { words: "You paused it." } });
    // Resuming is a new review. The days in between aren't made up one by one: what is owed goes once.
    const first = await s.t.run(async (ctx) => (await ctx.db.query("payAutopayAuthorizations").collect())[0]);
    expect(await s.authorize({ firstOn: "2027-03-26", contractors: [{ cleanerId: s.ana, capCents: 40_000 }] })).toEqual({ revision: 2, repeated: false });
    const kept = await s.t.run(async (ctx) => (await ctx.db.query("payAutopayAuthorizations").collect()));
    expect(kept).toHaveLength(2);
    expect(kept[0]).toEqual(first);
    await s.reach(at("2027-03-26") + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000]]);
  });

  it.each(["pause", "cancel"] as const)("%s in the middle of a run: the transfer not yet requested never is, and the one requested is still followed", async (how) => {
    const s = await setup();
    await s.authorize();
    let reads = 0;
    s.stripe.world.before = async ({ path }) => {
      // Run's own check, Ana's, then Ben's: stopped while Ben's is being asked.
      if (path.includes("financial_accounts") && (reads += 1) === 3) expect(await s.as.mutation(api.payAutopay[how], { companyId: s.companyId })).toEqual({ canceled: 1, already: false });
    };
    await s.reach(at(FIRST) + MIN);
    expect(asked(s)).toEqual([["usba_ana", 35_000]]);
    expect(await s.ready(s.ben)).toBe(23_000);
    s.stripe.post("usba_ana");
    await later(s.t, 6 * MIN);
    expect((await s.paymentOf(s.ana)).provider?.state).toBe("submitted");
    await s.reach(at("2027-03-19") + MIN);
    expect(asked(s)).toHaveLength(1);
  });

  it("asks the active authorization again for every transfer, even when nothing canceled the waiting one", async () => {
    for (const change of ["paused", "replaced", "switch"] as const) {
      const s = await setup({ subject: `owner-${change}` });
      await s.authorize();
      let reads = 0;
      s.stripe.world.before = async ({ path }) => {
        if (!path.includes("financial_accounts") || (reads += 1) !== 3) return;
        if (change === "switch") return void vi.stubEnv("ACH_AUTOPAY", "");
        // The plan's own row only: as if the cancellation of the waiting transfer were lost.
        const plan = await s.plan();
        await s.t.run(async (ctx) => {
          if (change === "paused") return ctx.db.patch(plan._id, { status: "paused" });
          const { _id, _creationTime, ...a } = (await ctx.db.get(plan.authorizationId))!;
          void _id; void _creationTime;
          return ctx.db.patch(plan._id, { authorizationId: await ctx.db.insert("payAutopayAuthorizations", { ...a, revision: 2, clientKey: "other-key" }) });
        });
      };
      await s.reach(at(FIRST) + MIN);
      expect(asked(s), change).toEqual([["usba_ana", 35_000]]);
      expect((await s.paymentOf(s.ben)).provider, change).toMatchObject({ state: "failed", failureCode: change === "switch" ? "autopay_off" : "autopay_stopped" });
      vi.setSystemTime(AFTER);
    }
  });

  it("with its switch turned off, writes each payday down as not sent and leaves one-time runs alone", async () => {
    const s = await setup();
    await s.authorize();
    vi.stubEnv("ACH_AUTOPAY", "");
    await s.reach(at(FIRST) + MIN);
    expect(await s.outcomes()).toEqual([[FIRST, "blocked", "autopay_off"]]);
    expect((await s.plan()).status).toBe("active");
    await s.refresh();
    await s.approve();
    await runDue(s.t);
    expect(asked(s)).toHaveLength(2);
  });
});

describe("The largest payday, held to Convex's limits", () => {
  it("can be paused in the middle, and every job not sent is owed again", { timeout: 120_000 }, async () => {
    const s = await setup({ availableCents: 1_000_000_000 });
    const everyone = await crowd(s, 8);
    await s.authorize({ contractors: everyone.map((cleanerId) => ({ cleanerId, capCents: 1_000_000 })), runLimitCents: 100_000_000 });
    let reads = 0;
    s.stripe.world.before = async ({ path }) => {
      if (path.includes("financial_accounts") && (reads += 1) === 3) expect(await s.as.mutation(api.payAutopay.pause, { companyId: s.companyId })).toEqual({ canceled: 49, already: false });
    };
    await s.reach(at(FIRST) + MIN);
    expect(asked(s)).toHaveLength(1);
    expect((await s.plan()).status).toBe("paused");
    const count = await s.t.run(async (ctx) => (await ctx.db.query("earnings").collect()).filter((e) => e.status === "approved").length);
    expect(count).toBe(392);
  });
});

describe("Something agreed to changes", () => {
  it.each([
    ["the paying account", (s: S) => s.configure({ account: "fa_test_other" }), "authorization_changed"],
    ["the fee buffer", (s: S) => s.configure({ reserveCents: 201 }), "authorization_changed"],
    ["the company's time zone", (s: S) => s.t.run((ctx) => ctx.db.patch(s.companyId, { timezone: "America/New_York" })), "authorization_changed"],
    ["who the Owner is", (s: S) => s.t.run((ctx) => ctx.db.patch(s.ownerId, { role: "manager" })), "owner_access"],
  ] as const)("%s: nothing is sent, and it stays paused until reviewed", async (_, change, code) => {
    const s = await setup();
    await s.authorize();
    await change(s);
    await s.reach(at(FIRST) + MIN);
    await s.reach(at("2027-03-19") + MIN);
    expect(s.stripe.posts()).toEqual([]);
    expect(await s.outcomes()).toEqual([[FIRST, "blocked", code]]);
    expect(await s.plan()).toMatchObject({ status: "paused", paused: { code } });
  });

  it("one contractor's bank: they are left out until the Owner reviews it, and the others are paid", async () => {
    const s = await setup();
    await s.authorize();
    const preference = await directDeposit(s.t, s.companyId, s.ana, s.ownerId);
    s.stripe.enroll(s.ana, "ana2", { last4: "7777" });
    // Fully set up again, confirmed in Selestial and by Stripe. Still not what was authorized.
    s.configure({ destinations: { ...s.config.destinations, [s.ana]: { recipient: "acct_ana2", bank: "usba_ana2", preference } } });
    await s.refresh();
    expect((await s.panel()).candidates.find((c) => c.cleanerId === s.ana)).toMatchObject({ changed: true, ready: true });
    await s.reach(at(FIRST) + MIN);
    expect(asked(s)).toEqual([["usba_ben", 23_000]]);
    expect((await s.panel()).history[0].leftOut).toEqual([{ name: "Ana Lopez", cents: 35_000, words: expect.stringMatching(/pay details changed/) }]);
    await s.authorize({ firstOn: "2027-03-19" });
    await s.reach(at("2027-03-19") + MIN);
    expect(asked(s)).toEqual([["usba_ben", 23_000], ["usba_ana2", 35_000]]);
  });

  it("someone hired as an employee since isn't paid by transfer", async () => {
    const s = await setup();
    await s.authorize();
    await s.t.run((ctx) => ctx.db.patch(s.ana, { engagement: "employee" }));
    await s.reach(at(FIRST) + MIN);
    expect(asked(s)).toEqual([["usba_ben", 23_000]]);
  });
});

describe("Years of paydays", () => {
  it("104 weeks, with skips and both clock changes: each once, at 9 AM, with no last one", { timeout: 120_000 }, async () => {
    const s = await setup();
    await s.authorize();
    const skips = new Set([5, 40, 77]);
    let expected = FIRST;
    for (let week = 0; week < 104; week += 1) {
      const plan = await s.plan();
      expect([plan.status, plan.nextOn, plan.nextAt]).toEqual(["active", expected, at(expected)]);
      if (skips.has(week)) await s.as.mutation(api.payAutopay.skipNext, { companyId: s.companyId, payOn: expected, skip: true });
      // Straight to the moment: nothing in between needs running, and the clock may jump as clocks do.
      vi.setSystemTime(at(expected) + MIN);
      await s.t.mutation(internal.payAutopay.occur, { autopayId: plan._id, payOn: expected });
      if (week % 13 === 0) await s.t.mutation(internal.payAutopay.occur, { autopayId: plan._id, payOn: expected });
      expected = new Date(Date.parse(`${expected}T12:00:00Z`) + 7 * DAY).toISOString().slice(0, 10);
    }
    const rows = await s.t.run((ctx) => ctx.db.query("payAutopayRuns").collect());
    expect(rows).toHaveLength(104);
    expect(new Set(rows.map((r) => r.dueOn)).size).toBe(104);
    expect(rows.filter((r) => r.outcome === "skipped")).toHaveLength(3);
    expect(rows.filter((r) => r.outcome === "released")).toHaveLength(1);
    expect(rows.filter((r) => r.outcome === "empty")).toHaveLength(100);
    expect((await s.plan()).status).toBe("active");
    const hour = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", weekday: "short" });
    expect(new Set(rows.map((r) => hour.format(r.dueAt)))).toEqual(new Set(["Fri 09:00"]));
  });

  it("monthly on the 31st through short months, to a last payday, then ends", async () => {
    const s = await setup();
    await s.authorize({ cadence: "monthly", firstOn: "2027-03-31", endOn: "2027-07-01" });
    for (const day of ["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]) {
      expect((await s.plan()).nextOn).toBe(day);
      vi.setSystemTime(at(day) + MIN);
      await s.t.mutation(internal.payAutopay.occur, { autopayId: (await s.plan())._id, payOn: day });
    }
    expect(await s.plan()).toMatchObject({ status: "ended" });
    expect((await s.plan()).nextAt).toBeUndefined();
    await s.sweep();
    expect(await s.outcomes()).toHaveLength(4);
  });
});
