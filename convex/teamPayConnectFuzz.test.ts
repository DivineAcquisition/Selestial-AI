import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { AFTER, HOUR, later, MIN, runDue } from "../tests/achHarness";
import { connectCompany, PAY_KEY, paidOut } from "../tests/connectPayHarness";
import type { Behavior } from "../tests/fakeStripeConnect";
import { stripeTakes } from "./lib/finance/connectFees";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** The same numbers for the same seed, so a failure can be run again. */
const dice = (seed: number) => { let x = seed * 2654435761 % 2 ** 32; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; }; };
/** The fees on a run for both of them: $5.80, and $5.95 for what Stripe charges to pay them. */
const FEE = 1175;
const TROUBLE: Behavior[] = ["ok", "ok", "lost", "never", "error", "wrong", "refuse"];

describe("whatever goes wrong, in any order", () => {
  it.each(Array.from({ length: Number(process.env.PAY_FUZZ_RUNS ?? 24) }, (_, i) => i + 1 + Number(process.env.PAY_FUZZ_FROM ?? 0)))("run %i keeps every money rule", async (seed) => {
    const roll = dice(seed);
    const pick = <X,>(from: readonly X[]) => from[Math.floor(roll() * from.length)];
    const s = await connectCompany();
    // Selestial's own income is in the very same Stripe account.
    vi.stubEnv("STRIPE_SECRET_KEY", `${PAY_KEY}billing`);
    const { world } = s.stripe;
    for (const path of ["payment_intents", "transfers", "refunds"]) world.next.set(path, Array.from({ length: 4 }, () => pick(TROUBLE)));
    const { batchId } = await s.approve();
    let payFrom = Infinity;
    const early: string[] = [];
    world.before = ({ method, path }) => { if (method === "POST" && path === "transfers" && Date.now() < payFrom) early.push(path); };
    let disputed = false;
    /** A worker that dies right after asking: Stripe acts, and nobody writes it down. Sometimes Stripe is slow as well. */
    const dying = { on: false, slow: 0 };
    const watchEarly = world.before;
    world.before = async (call) => {
      await watchEarly?.(call);
      if (dying.slow && call.method === "GET") vi.advanceTimersByTime(dying.slow);
      if (!dying.on || call.method !== "POST") return;
      dying.on = false;
      await s.t.run(async (ctx) => { const b = (await ctx.db.get(batchId))!; await ctx.db.patch(batchId, { collection: { ...b.collection!, token: b.collection!.token + 1 } }); });
    };
    for (let i = 0; i < 60; i += 1) {
      const event = roll();
      const c = (await s.run(batchId)).collection!;
      payFrom = c.payFrom ?? Infinity;
      dying.slow = pick([0, 0, 1500, 20_000]);
      if (roll() < 0.15) dying.on = true;
      if (roll() < 0.1) await s.loseSteps();
      await s.sweep();
      if (event < 0.12) world.down = !world.down;
      else if (event < 0.2) await s.cancel(batchId).catch(() => null);
      else if (event < 0.27) vi.stubEnv("CONNECT_PAY_SEND", process.env.CONNECT_PAY_SEND ? "" : "test");
      else if (event < 0.33) await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ben, earningIds: [], category: "other", reason: "Checking something", reviewerId: s.ownerId, reviewOn: "2027-03-20" }).catch(() => null);
      else if (event < 0.38 && !disputed && world.charges.size && s.stripe.chargeOf().status === "succeeded" && !s.stripe.chargeOf().refunded) { s.stripe.dispute(); disputed = true; }
      else if (event < 0.41 && world.charges.size && s.stripe.chargeOf().status === "processing") s.stripe.refuse(pick(["insufficient_funds", "account_closed"]));
      else if (event < 0.6 && world.charges.size) s.stripe.clear();
      else if (event < 0.7) await Promise.all([1, 2, 3].map(() => s.t.action(internal.connectPay.step, { batchId })));
      await later(s.t, pick([3 * MIN, HOUR, 9 * HOUR]), 3 * HOUR);
      // Whatever is going wrong, contractors' money is never counted as Selestial's to spend.
      expect(world.balance - (await s.t.query(internal.connectPay.setAside, {})), "what Selestial may call its own").toBeLessThanOrEqual(world.charges.size ? FEE : 0);
    }
    // Everything back to normal, and time to finish.
    world.down = false; vi.stubEnv("CONNECT_PAY_SEND", "test"); world.next.clear();
    if (world.charges.size) s.stripe.clear();
    dying.on = false; dying.slow = 0;
    for (let i = 0; i < 12; i += 1) { await s.sweep(); await later(s.t, 24 * HOUR, 6 * HOUR); }
    await runDue(s.t);

    const run = await s.run(batchId);
    const c = run.collection!;
    const paid = paidOut(s);
    const [charge] = world.charges.values();
    const back = [...world.refunds.values()].reduce((sum, r) => sum + r.cents, 0);
    const out = paid.reduce((sum, p) => sum + p.cents, 0);
    expect(early, "nobody is paid before the hold ends").toEqual([]);
    expect(world.charges.size, "the bank is charged at most once").toBeLessThanOrEqual(1);
    if (charge) expect(charge.cents).toBe(58000 + FEE);
    expect(new Set(paid.map((p) => p.to)).size, "nobody is paid twice").toBe(paid.length);
    for (const p of paid) expect(p.from, "only from this company's charge").toBe(charge.chargeId);
    // Only when Stripe itself refuses to return it, or never answers for a day, does it wait for a person, and they are told.
    const stuck = c.returned?.state === "failed" && !charge.disputed ? c.returned.cents : 0;
    if (stuck) { expect(world.calls.some((x) => x.method === "POST" && x.path === "refunds"), "it was really asked for").toBe(true); expect((await s.notices()).some((n) => n.dedupeKey.includes("return_failed"))).toBe(true); }
    if (charge?.status === "succeeded" && !charge.disputed) expect(out + back + stuck, "every dollar collected is paid out or returned").toBe(58000);
    expect(world.balance, "Selestial's own money is used only after the bank takes money back").toBe(charge?.disputed ? 0 - (out + back) : stuck + (charge?.status === "succeeded" ? FEE : 0));
    expect(await s.t.query(internal.connectPay.setAside, {}), "what is still contractors' or the company's").toBe(stuck);
    if (charge?.disputed && out + back > 0) expect((await s.bank())!.owedCents, "and the company owes exactly that, the fee and what taking it back cost").toBe(out + back + FEE + 1500);
    // Everything Stripe bills Selestial for this: the charge, a refusal or a dispute, and paying each person in one month.
    const collected = charge?.status === "succeeded" && !charge.disputed;
    const bill = (charge?.status === "succeeded" ? stripeTakes(charge.cents) : charge?.status === "failed" ? 400 : 0) + (charge?.disputed ? 1500 : 0) + (out ? Math.ceil(out / 400) + 225 * paid.length : 0);
    const bank = (await s.bank())!;
    expect((collected ? FEE : 0) + (bank.feesDueCents ?? 0) + (bank.owedCents ? bank.owedCents - out - back : 0), "the company covers what Stripe bills for it").toBeGreaterThanOrEqual(bill);
    // What each person was paid and what they are still owed always add up to what they earned.
    for (const [id, earned] of [[s.ana, 35000], [s.ben, 23000]] as const) {
      const p = (await s.payments()).filter((row) => row.cleanerId === id);
      const got = paid.filter((x) => x.to === p[0].provider!.connect!.account).reduce((sum, x) => sum + x.cents, 0);
      expect(p.every((row) => ["submitted", "failed", "canceled"].includes(row.provider!.state)), `${JSON.stringify(p.map((row) => row.provider!.state))} settled`).toBe(true);
      const w = (await s.view()).contractors.find((row) => row.cleanerId === id)!;
      expect(got + w.readyCents + w.heldCents, "paid plus still owed").toBe(earned);
    }
    expect(["done", "failed", "ready"]).toContain(c.state === "returning" && c.returned!.state !== "asked" ? "done" : c.state);
  });
});
