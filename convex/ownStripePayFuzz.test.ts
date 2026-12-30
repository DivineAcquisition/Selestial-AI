/**
 * Paying from a company's own Stripe balance, with whatever can go wrong going wrong in any order: Stripe losing answers, the
 * balance spent by someone else, sending switched off, workers dying, the key replaced, runs canceled and overlapping.
 *
 *   PAY_FUZZ_RUNS=100 npx vitest run convex/ownStripePayFuzz.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AFTER, HOUR, later, MIN, runDue } from "../tests/achHarness";
import { paidOut } from "../tests/connectPayHarness";
import type { Behavior } from "../tests/fakeStripeConnect";
import { OWN_KEY, ownCompany } from "../tests/ownStripeHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { vi.useFakeTimers({ now: AFTER, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }); vi.stubEnv("CONNECT_PAY_COMPANIES", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** The same numbers for the same seed, so a failure can be run again. */
const dice = (seed: number) => { let x = (seed * 2654435761) % 2 ** 32; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; }; };
const TROUBLE: Behavior[] = ["ok", "ok", "lost", "never", "error", "wrong", "refuse"];

describe("whatever goes wrong, in any order", () => {
  it.each(Array.from({ length: Number(process.env.PAY_FUZZ_RUNS ?? 24) }, (_, i) => i + 1 + Number(process.env.PAY_FUZZ_FROM ?? 0)))("run %i keeps every money rule", async (seed) => {
    const roll = dice(seed);
    const pick = <X,>(from: readonly X[]) => from[Math.floor(roll() * from.length)];
    const s = await ownCompany({ balance: pick([58_000, 60_000, 100_000]) });
    const { world } = s.stripe;
    let put = world.balance, spent = 0;
    world.next.set("transfers", Array.from({ length: 5 }, () => pick(TROUBLE)));
    const ids: Id<"payReleaseBatches">[] = [];
    // Together, or one each at the same moment.
    const at = Date.now() + 10 * MIN;
    if (roll() < 0.5) ids.push((await s.approve({ at })).batchId);
    else for (const who of [s.ana, s.ben]) ids.push((await s.approve({ who: [who], at })).batchId);
    /** A worker that dies right after asking: Stripe acts, and nobody writes it down. */
    let dying = false;
    world.before = async ({ method }) => {
      if (!dying || method !== "POST") return;
      dying = false;
      await s.t.run(async (ctx) => { for (const id of ids) { const b = (await ctx.db.get(id))!; if (b.collection!.leaseUntil > Date.now()) await ctx.db.patch(id, { collection: { ...b.collection!, token: b.collection!.token + 1 } }); } });
    };
    for (let i = 0; i < 40; i += 1) {
      const event = roll();
      if (roll() < 0.15) dying = true;
      if (roll() < 0.1) await s.loseSteps();
      await s.sweep();
      if (event < 0.12) world.down = !world.down;
      else if (event < 0.2) await s.cancel(pick(ids)).catch(() => null);
      else if (event < 0.3) vi.stubEnv("COMPANY_STRIPE_PAY_SEND", process.env.COMPANY_STRIPE_PAY_SEND ? "" : "test");
      else if (event < 0.38) { const cents = Math.min(world.balance, pick([100, 20_000])); world.balance -= cents; spent += cents; }
      else if (event < 0.44) { world.balance += 10_000; put += 10_000; }
      else if (event < 0.5) await s.as.mutation(api.payRelease.pause, { companyId: s.companyId, cleanerId: s.ben, earningIds: [], category: "other", reason: "Checking something", reviewerId: s.ownerId, reviewOn: "2027-03-20" }).catch(() => null);
      else if (event < 0.56) await s.as.mutation(api.ownStripe.saveKey, { companyId: s.companyId, key: OWN_KEY.replace("Zz9Q", pick(["Aa1B", "Cc2D"])) }).catch(() => null);
      else if (event < 0.62) await s.as.mutation(api.ownStripe.removeKey, { companyId: s.companyId }).catch(() => null);
      else if (event < 0.75) await Promise.all(ids.flatMap((batchId) => [1, 2].map(() => s.t.action(internal.connectPay.step, { batchId }))));
      await later(s.t, pick([MIN, 10 * MIN, HOUR]), HOUR);
      expect(world.balance, "never paid with money that isn't there").toBeGreaterThanOrEqual(0);
    }
    // Everything back to normal, and time to finish.
    world.down = false; world.next.clear(); dying = false; vi.stubEnv("COMPANY_STRIPE_PAY_SEND", "test");
    if (!(await s.row())) await s.connect().catch(() => null);
    for (let i = 0; i < 6; i += 1) { await s.sweep(); await later(s.t, 6 * HOUR, HOUR); }
    await runDue(s.t);

    const paid = paidOut(s), out = paid.reduce((sum, p) => sum + p.cents, 0);
    expect(new Set(paid.map((p) => p.to)).size, "nobody is paid twice").toBe(paid.length);
    expect(paid.every((p) => p.from === null), "only from the balance").toBe(true);
    expect(world.balance, "every dollar is accounted for").toBe(put - spent - out);
    for (const path of ["payment_intents", "refunds", "customers"]) expect(s.stripe.posts(path), "no bank is ever charged").toEqual([]);
    expect(world.calls.every((c) => c.auth?.startsWith("Bearer rk_test_5AlphaCleaning001")), "only ever with the company's own key").toBe(true);
    for (const id of ids) expect(["done", "failed"]).toContain((await s.run(id)).collection!.state);
    // What each person was paid and what they are still owed always add up to what they earned.
    for (const [id, earned] of [[s.ana, 35000], [s.ben, 23000]] as const) {
      const rows = (await s.payments()).filter((p) => p.cleanerId === id);
      expect(rows.every((p) => ["submitted", "failed", "canceled"].includes(p.provider!.state)), `${JSON.stringify(rows.map((p) => p.provider!.state))} settled`).toBe(true);
      const got = paid.filter((x) => x.to === rows[0].provider!.connect!.account).reduce((sum, x) => sum + x.cents, 0);
      const w = (await s.view()).contractors.find((c) => c.cleanerId === id)!;
      expect(got + w.readyCents + w.heldCents, "paid plus still owed").toBe(earned);
    }
  });
});
