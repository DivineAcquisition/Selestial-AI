/**
 * @vitest-environment edge-runtime
 *
 * What the Pay run screens are given, from the real queries over fictional records with Stripe replaced. With
 * TEAM_PAY_SCREENS_OUT set, the answers are written there; tests/team-pay/run.mjs shows the real screens over them.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { achCompany, AFTER, approveAll, directDeposit, HOUR, later, MIN, PERIOD, runDue, worked, type AchCompany } from "../tests/achHarness";
import { company, dispatchCleaner, start } from "../tests/harness";
import { payPages, withoutLinks } from "../tests/payPagesHarness";
import type { Id } from "./_generated/dataModel";
import { api, internal } from "./_generated/api";
import { localMoment } from "./lib/finance/release";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AFTER);
  vi.stubEnv("ACTION_LINK_SECRET", "test-link-secret-that-is-long-enough-to-use");
  vi.stubEnv("LINK_ORIGIN", "https://link.selestial.test");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** One more contractor with a finished job, and a bank Stripe knows unless `last4` is null. */
async function hire(s: AchCompany, name: string, payCents: number[], last4: string | null) {
  const id = await dispatchCleaner(s.as, s.companyId, name);
  for (const cents of payCents) await worked(s.t, s.as, s.companyId, id, cents);
  if (last4) {
    const key = name.split(" ")[0].toLowerCase();
    s.stripe.enroll(id, key, { last4 });
    s.configure({ destinations: { ...s.config.destinations, [id]: { recipient: `acct_${key}`, bank: `usba_${key}`, preference: await directDeposit(s.t, s.companyId, id, s.ownerId) } } });
  }
  return id;
}

async function answers(s: AchCompany, who?: Id<"cleaners">[]) {
  const local = { on: "2027-03-12", time: "09:00" };
  const args = s.ask({ who });
  return {
    now: Date.now(),
    period: PERIOD,
    "payRelease:view": await s.view(),
    "payAch:setup": await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }),
    "payRelease:batches": await s.runs(),
    "payAutopay:panel": await s.as.query(api.payAutopay.panel, { companyId: s.companyId, asOf: Date.now() }),
    ...(await payPages(s.t, s.as, s.companyId)),
    previews: {
      now: await s.as.query(api.payRelease.preview, args),
      later: await s.as.query(api.payRelease.preview, { ...args, scheduledLocal: local }),
      outside: await s.as.query(api.payRelease.preview, { ...args, route: "outside" }),
    },
  };
}

describe("Pay run screens", () => {
  it("gives every state of setup, review and tracking from real records", { timeout: 120_000 }, async () => {
    const out: Record<string, unknown> = {};

    const t = start();
    const { as, companyId } = await company(t, "owner-new", "Harbor Cleaning");
    out.unconnected = { now: Date.now(), period: PERIOD, "payRelease:view": await as.query(api.payRelease.view, { companyId, ...PERIOD, asOf: Date.now() }), "payAch:setup": await as.query(api.payAch.setup, { companyId, asOf: Date.now() }), "payRelease:batches": [], "payAutopay:panel": await as.query(api.payAutopay.panel, { companyId, asOf: Date.now() }), ...(await payPages(t, as, companyId)), previews: {} };

    // $584.00 cleared, two contractors ready.
    const ready = await achCompany({ availableCents: 58400 });
    ready.stripe.world.inbound = 25_000;
    await ready.refresh();
    out.ready = await answers(ready);
    expect((out.ready as { previews: { now: { gate: { ok: boolean } } } }).previews.now.gate.ok).toBe(true);

    // One cent short, and one contractor Stripe is still reviewing.
    const short = await achCompany({ availableCents: 58399 });
    await short.refresh();
    out.short = await answers(short);
    short.stripe.world.recipients.get("acct_ben")!.ach = "pending";
    short.stripe.world.down = false;
    await short.refresh();
    out.setup = await answers(short);
    short.stripe.world.down = true;
    await later(short.t, 20 * MIN);
    await short.refresh();
    out.unavailable = await answers(short);

    // A small crew: four who can be paid, one with no bank yet, one paused, and one whose job still waits for approval.
    const crew = await achCompany({ availableCents: 150_000 });
    crew.configure({ maxRunCents: 1_000_000 });
    const rosa = await hire(crew, "Rosa Mendez", [12000, 12000, 17000], "3333");
    const mia = await hire(crew, "Mia Kerr", [19000], "4444");
    await hire(crew, "Jo Park", [16500], null);
    const dee = await hire(crew, "Dee Morgan", [14000], "5555");
    await approveAll(crew.as, crew.companyId);
    await hire(crew, "Lena Voss", [9000], "6666");
    await crew.as.mutation(api.teamPay.refresh, { companyId: crew.companyId });
    await crew.as.mutation(api.payRelease.pause, { companyId: crew.companyId, cleanerId: dee, earningIds: [], category: "verification", reason: "Checking hours with the client", reviewerId: crew.ownerId, reviewOn: "2027-03-15" });
    crew.stripe.world.inbound = 25_000;
    await crew.refresh();
    const four = [crew.ana, crew.ben, rosa, mia];
    out.crew = await answers(crew, four);
    expect((out.crew as { previews: { now: { gate: { ok: boolean }; totalCents: number } } }).previews.now).toMatchObject({ gate: { ok: true }, totalCents: 118_000 });

    // The same four sent, and one of them comes back.
    for (const bank of ["usba_ana", "usba_ben", "usba_rosa", "usba_mia"]) crew.stripe.world.behavior.set(bank, bank === "usba_ana" ? "posted" : "ok");
    await crew.approve({ who: four });
    await runDue(crew.t);
    const back = crew.stripe.world.intents.find((i) => JSON.stringify(i).includes("usba_rosa"))!;
    back.status = "requires_action";
    back.next_action = { type: "handle_failure", handle_failure: { failure_reason: "payout_method_closed" } };
    await later(crew.t, 6 * MIN);
    await crew.refresh();
    out.sent = await answers(crew, four);

    // Nothing connected: the Owner pays people themselves, and Selestial keeps the record. This is every company until it is set up.
    const own = await achCompany();
    vi.stubEnv("ACH_CONFIG_" + own.companyId, "");
    out.outside = await answers(own);
    expect((out.outside as { "payRelease:view": { routes: { live: { ok: boolean } } } })["payRelease:view"].routes.live.ok).toBe(false);

    // The same two, now paid in different ways.
    await own.t.run(async (ctx) => { for (const row of await ctx.db.query("payoutPreferences").withIndex("by_company_cleaner", (q) => q.eq("companyId", own.companyId).eq("cleanerId", own.ben)).collect()) if (row.status === "confirmed") await ctx.db.patch(row._id, { method: "zelle" }); });
    out.outsideMixed = await answers(own);

    // More people than fit on a row.
    const many = await achCompany({ availableCents: 1_200_000 });
    many.configure({ maxRunCents: 2_000_000 });
    const names = ["Rosa Mendez", "Mia Kerr", "Lena Voss", "Tomas Reyes", "Priya Shah", "Marcus Reed", "Ivy Chen", "Noor Haddad", "Sam Okafor", "Elena Petrova", "Theo Grant", "Bea Thompson-Okafor"];
    const more: Id<"cleaners">[] = [];
    for (const [i, name] of names.entries()) more.push(await hire(many, name, [18000 + ((i * 7919) % 41) * 1100], String(3001 + i)));
    await approveAll(many.as, many.companyId);
    await many.refresh();
    out.many = await answers(many, [many.ana, many.ben, ...more]);
    expect((out.many as { previews: { now: { recipients: unknown[] } } }).previews.now.recipients).toHaveLength(14);

    // A history with one of everything.
    const past = await achCompany({ availableCents: 1_000_000 });
    past.configure({ maxRunCents: 1_000_000 });
    const { ana, ben } = past;
    const run = async (behave: Record<string, "ok" | "posted" | "lost" | "refuse" | "never">, options: { at?: number; who?: (typeof ana)[]; more?: boolean } = {}) => {
      if (options.more !== false && (await past.payments()).length) {
        await worked(past.t, past.as, past.companyId, ana, 35000);
        await worked(past.t, past.as, past.companyId, ben, 23000);
        await approveAll(past.as, past.companyId);
      }
      past.stripe.world.behavior.clear();
      for (const [bank, how] of Object.entries(behave)) past.stripe.world.behavior.set(bank, how);
      await past.refresh();
      const made = await past.approve({ who: options.who, at: options.at });
      await runDue(past.t);
      return made.batchId;
    };
    const mine = async (batchId: string, who: typeof ana) => (await past.payments()).find((p) => p.batchId === batchId && p.cleanerId === who)!;

    const first = await run({ usba_ana: "posted", usba_ben: "posted" });
    for (const who of [ana, ben]) await past.as.mutation(api.teamPay.confirmPaid, { companyId: past.companyId, paymentId: (await mine(first, who))._id, paidOn: "2027-03-09", confirmedPaid: true });
    await past.as.mutation(api.payAch.recordFees, { companyId: past.companyId, batchId: first, cents: 100, reference: "March statement" });
    await later(past.t, 10 * MIN);
    // Ben's later comes back after it was confirmed, and is stopped for good.
    const second = await run({ usba_ana: "posted", usba_ben: "posted" });
    await past.as.mutation(api.teamPay.confirmPaid, { companyId: past.companyId, paymentId: (await mine(second, ben))._id, paidOn: "2027-03-09", confirmedPaid: true });
    past.stripe.world.intents.at(-1)!.status = "requires_action";
    past.stripe.world.intents.at(-1)!.next_action = { type: "handle_failure", handle_failure: { failure_reason: "payout_method_closed" } };
    await later(past.t, 6 * MIN);
    await past.as.mutation(api.payRelease.stopFailedPayout, { companyId: past.companyId, paymentId: (await mine(second, ben))._id, confirmed: true });
    await runDue(past.t);
    for (const hold of await past.t.run(async (ctx) => (await ctx.db.query("payHolds").collect()).filter((h) => h.status === "active"))) await past.as.mutation(api.payRelease.resume, { companyId: past.companyId, holdId: hold._id, note: "New account confirmed" });
    await later(past.t, 10 * MIN);
    await run({ usba_ana: "posted", usba_ben: "refuse" });
    await later(past.t, 10 * MIN);
    const fourth = await run({ usba_ana: "ok", usba_ben: "ok" });
    past.stripe.world.intents.at(-1)!.status = "requires_action";
    past.stripe.world.intents.at(-1)!.next_action = { type: "handle_failure", handle_failure: { failure_reason: "payout_method_does_not_exist" } };
    await later(past.t, 6 * MIN);
    expect((await mine(fourth, ben)).provider).toMatchObject({ achState: "review" });
    // One whose answer never came, and which Stripe's list doesn't show.
    await run({ usba_ana: "never" }, { who: [ana] });
    await later(past.t, 6 * MIN);
    // A scheduled run that was short, and one still to come.
    past.stripe.world.available = 50_000;
    await run({}, { at: Date.now() + 10 * MIN });
    await later(past.t, 15 * MIN);
    past.stripe.world.available = 1_000_000;
    await run({}, { at: Date.now() + 40 * HOUR, more: false });
    out.history = await answers(past);
    const seen = (await past.runs()).flatMap((b) => [b.run!.stage, ...b.recipients.map((r) => r.transfer!.stage)]);
    expect([...new Set(seen)].sort()).toEqual(["failed", "needs_attention", "partial", "processing", "receipt_confirmed", "returned", "scheduled", "sent", "unknown"]);

    // Autopay: set up and reviewed, then on for a few paydays with a skip, a run left short and one over its limit.
    const auto = await achCompany({ availableCents: 1_000_000 });
    vi.stubEnv("ACH_AUTOPAY", "on");
    await auto.refresh();
    const choice = { companyId: auto.companyId, cadence: "weekly" as const, firstOn: "2027-03-16", time: "09:00", endOn: null, contractors: [{ cleanerId: auto.ana, capCents: 50_000 }, { cleanerId: auto.ben, capCents: 40_000 }], runLimitCents: 90_000 };
    const reviewed = await auto.as.query(api.payAutopay.review, { ...choice, asOf: Date.now() });
    const empty = await auto.as.query(api.payAutopay.review, { ...choice, contractors: [], runLimitCents: 0, asOf: Date.now() });
    expect([reviewed.ok, empty.ok]).toEqual([true, false]);
    out.autopayOff = { ...(await answers(auto)), reviews: { ok: reviewed, empty } };
    await auto.as.mutation(api.payAutopay.authorize, { ...choice, bindsTo: reviewed.bindsTo, clientKey: "screens-autopay-1", confirmed: true });
    const reach = async (day: string) => {
      await vi.advanceTimersByTimeAsync(localMoment(day, "09:00", "America/Chicago") + MIN - Date.now());
      await auto.t.mutation(internal.payAutopay.sweep, {});
      await runDue(auto.t);
    };
    await reach("2027-03-16");
    await auto.as.mutation(api.payAutopay.skipNext, { companyId: auto.companyId, payOn: "2027-03-23", skip: true });
    await reach("2027-03-23");
    await worked(auto.t, auto.as, auto.companyId, auto.ana, 60_000, localMoment("2027-03-25", "10:00", "America/Chicago"));
    await approveAll(auto.as, auto.companyId);
    await reach("2027-03-30");
    await auto.refresh();
    out.autopayOn = { ...(await answers(auto)), reviews: { ok: reviewed, empty } };
    vi.unstubAllEnvs();

    // Fictional people only, and nothing that belongs to Stripe or a bank.
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/rk_test|110000000|acct_|usba_|poi_test_|fa_test_alpha/);
    const file = process.env.TEAM_PAY_SCREENS_OUT;
    if (file) writeFileSync(file, withoutLinks(`${JSON.stringify(out, null, 1)}\n`));
  });
});
