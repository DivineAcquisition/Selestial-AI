/**
 * The proposed separate Prospector credits (docs/prospector/08-five-views.md, "The wallet"): the ledger on its own. Every balance here is checked three ways:
 * against the number the brief gives, against a second, simpler count kept by the test, and by adding the whole ledger up again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company as newCompany, drainScheduled, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { stableHash } from "./lib/chat/fields";
import { isOn } from "./lib/prospector/release";
import { balanceOf, reconcile, reserve, settle, type Reserved } from "./lib/prospector/wallet/ledger";
import { PACKS, packMargin, POLICIES, POLICY, PRODUCTS, USEFUL, type Product } from "./lib/prospector/wallet/policy";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 2, 1, 15, 0);

describe("the proposed prices", () => {
  it("never change under a version's name, and none is approved", () => {
    // A changed price is a new version. If this fails, add one to POLICIES instead of editing the old one.
    expect(Object.fromEntries(POLICIES.map((policy) => [policy.version, stableHash(policy)]))).toMatchInlineSnapshot(`
      {
        "wallet-2027-01p": "a7dda14b1a2ac138",
      }
    `);
    for (const policy of POLICIES) expect(policy).toMatchObject({ approved: null, autoRefill: false });
    expect(POLICY).toMatchObject({ trial: 50, included: 500, prices: { enrich_basic: 3, find_and_verify: 12, verify_address: 2, research_standard: 10, research_deep: 25, custom_search: 30, ai_intro: 2, ai_follow_up: 1, reply_classification: 1, manual_draft: 0 } });
    expect(Object.keys(USEFUL).sort()).toEqual([...PRODUCTS].sort());
  });

  it("shows each pack's margin at the assumed cost, which is not a profit anyone has measured", () => {
    const margins = Object.fromEntries(PACKS.map((id) => [id, Math.round(packMargin(POLICY.packs[id], 7_500) * 1000) / 10]));
    expect(margins).toEqual({ pack_500: 87.1, pack_1000: 84.7, pack_2500: 82.8 });
  });

  it("can't be switched on where billing is live", () => {
    const id = "c" as Id<"companies">;
    vi.stubEnv("PROSPECTOR_WALLET", "on");
    expect(isOn("wallet", id)).toBe(true);
    vi.stubEnv("AUTUMN_ENV", "production");
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_live_x");
    expect(isOn("wallet", id)).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("the wallet's ledger", () => {
  let t: T;
  let companyId: Id<"companies">;
  const sync = () => t.action(internal.billing.syncCompany, { companyId });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.stubEnv("PROSPECTOR_WALLET", "on");
    t = start();
    ({ companyId } = await newCompany(t, "owner-wallet", "Juniper Cleaning"));
    billing.seed(companyId, { plan: "operate", grant: 1000, periodEnd: NOW + 20 * DAY });
    await sync();
  });
  afterEach(async () => {
    await drainScheduled(t);
    // Whatever a test did, the ledger still adds up, and today's shared credits were never touched.
    expect(await t.run((ctx) => reconcile(ctx, companyId))).toMatchObject({ ok: true, complete: true, problems: [] });
    expect(billing.customerFor(`company_${companyId}`).usage).toBe(0);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const at = (time: number) => vi.setSystemTime(time);
  const balance = () => t.run(async (ctx) => balanceOf(ctx, (await ctx.db.get(companyId))!, Date.now()));
  const ask = (key: string, product: Product = "find_and_verify", scope = key) => t.run(async (ctx) => reserve(ctx, { company: (await ctx.db.get(companyId))!, key, product, scope, now: Date.now() }));
  const end = (held: Reserved, used: boolean) => t.run((ctx) => settle(ctx, (held as Extract<Reserved, { ok: true }>).hold._id, used, Date.now()));
  const spend = async (key: string, product: Product = "find_and_verify") => {
    const held = await ask(key, product);
    expect(held.ok, key).toBe(true);
    await end(held, true);
  };
  const entries = () => t.run((ctx) => ctx.db.query("prospectorWalletEntries").collect());
  const pack = (event: Partial<Parameters<typeof send>[0]> = {}) => send({ eventId: "evt_1", paymentId: "pay_1", kind: "paid", live: false, packId: "pack_500", cents: 2900, currency: "usd", ...event });
  function send(event: { eventId: string; paymentId: string; kind: "paid" | "failed" | "refunded"; live: boolean; packId: string; cents: number; currency: string; refundedCents?: number }, to = companyId) {
    return t.mutation(internal.prospectorWallet.packEvent, { companyId: to, event });
  }

  it("500 credits, ten new verified contacts: 380. Ten repeats and ten misses after that: still 380", async () => {
    expect(await balance()).toMatchObject({ available: 500, held: 0, included: 500, purchased: 0, endsAt: NOW + 20 * DAY });
    for (let i = 0; i < 10; i += 1) await spend(`lookup-${i}`);
    expect(await balance()).toMatchObject({ available: 380, held: 0 });
    for (let i = 0; i < 10; i += 1) {
      const again = await ask(`lookup-${i}`);
      expect(again).toMatchObject({ ok: true, repeated: true, hold: { state: "captured" } });
      await end(again, true);
    }
    for (let i = 0; i < 10; i += 1) {
      const miss = await ask(`miss-${i}`);
      expect(await balance()).toMatchObject({ available: 368, held: 12 });
      await end(miss, false);
    }
    expect(await balance()).toMatchObject({ available: 380, held: 0 });
  });

  /** A company with ten of its month's credits left and five it bought, reached the long way: by using the rest. */
  async function tenAndFive() {
    await pack();
    for (let i = 0; i < 40; i += 1) await spend(`a-${i}`);
    await spend("a-rest-1", "enrich_basic"); // 483 of the month's 500.
    for (let i = 0; i < 42; i += 1) await spend(`b-${i}`); // The other 17 of the month, and 487 of the pack.
    for (let i = 0; i < 4; i += 1) await spend(`c-${i}`, "verify_address"); // 495 of the pack.
    expect(await balance()).toMatchObject({ available: 5, included: 0, purchased: 5 });
    at(NOW + 20 * DAY + 1000);
    billing.renew(companyId, 30 * DAY);
    await sync();
    for (let i = 0; i < 40; i += 1) await spend(`d-${i}`);
    for (let i = 0; i < 5; i += 1) await spend(`e-${i}`, "verify_address");
    expect(await balance()).toMatchObject({ available: 15, included: 10, purchased: 5 });
  }

  it("ten of the month's and five bought: one contact leaves three bought, and a failure gives back ten and five", async () => {
    await tenAndFive();
    const failed = await ask("fails");
    expect(await balance()).toMatchObject({ available: 3, held: 12, included: 0, purchased: 3 });
    await end(failed, false);
    expect(await balance()).toMatchObject({ available: 15, held: 0, included: 10, purchased: 5 });
    await end(failed, false);
    await end(failed, true);
    expect(await balance()).toMatchObject({ available: 15, held: 0, included: 10, purchased: 5 });
    await spend("works");
    expect(await balance()).toMatchObject({ available: 3, held: 0, included: 0, purchased: 3 });
  });

  it("500 asked for at once and 100 repeats of one of them, with 500 credits: 41 are set aside, 492 in all, and 8 stay", async () => {
    const started = performance.now();
    const asks = [...Array.from({ length: 500 }, (_, i) => `hot-${i}`), ...Array.from({ length: 100 }, () => "hot-0")];
    const answers = await Promise.all(asks.map((key) => ask(key)));
    const held = answers.flatMap((answer) => (answer.ok ? [answer] : []));
    const unique = new Map(held.map((answer) => [answer.hold._id, answer]));
    expect(unique.size).toBe(41);
    expect(held.filter((answer) => answer.hold.key === "hot-0")).toHaveLength(101);
    expect(answers.filter((answer) => !answer.ok)).toHaveLength(459);
    expect(await balance()).toMatchObject({ available: 8, held: 492 });

    // Each ends one of three ways, each said twice and some both ways at once. A count kept apart says what should be left.
    let left = 8;
    await Promise.all(
      [...unique.values()].flatMap((answer, i) => {
        const used = i % 3 === 0;
        if (!used) left += 12;
        return [end(answer, used), end(answer, used)];
      }),
    );
    expect(await balance()).toMatchObject({ available: left, held: 0 });
    const captured = (await entries()).filter((row) => row.kind === "capture");
    expect(new Set(captured.map((row) => row.holdId)).size).toBe(14);
    console.info(`[wallet] 600 reservations and 82 settlements in ${Math.round(performance.now() - started)} ms in the test database`);
  });

  it("a trial's 50: four contacts leave 2, the fifth is refused, and there is never a second trial", async () => {
    const other = await newCompany(t, "owner-trial", "Trial Cleaning");
    const paying = companyId;
    companyId = other.companyId;
    billing.seed(companyId, { plan: "operate", grant: 1000, periodEnd: NOW + 7 * DAY, trialEndsAt: NOW + 7 * DAY });
    await sync();
    expect(await balance()).toMatchObject({ available: 50, trial: true, endsAt: NOW + 7 * DAY });
    for (let i = 0; i < 4; i += 1) await spend(`trial-${i}`);
    expect(await ask("trial-4")).toMatchObject({ ok: false, code: "credits", available: 2, reason: "This needs 12 Prospector credits, and 2 are left. Nothing was started." });
    // Cancelled, and back for another trial: what is left is what was left.
    billing.seed(companyId, { plan: null });
    await sync();
    expect((await balance()).why).toBeTruthy();
    billing.seed(companyId, { plan: "operate", trialEndsAt: NOW + 14 * DAY, periodEnd: NOW + 14 * DAY });
    await sync();
    expect(await ask("trial-5")).toMatchObject({ ok: false, available: 2 });
    // Paying: the month's credits, once, and the trial's end with the trial.
    at(NOW + 15 * DAY);
    billing.seed(companyId, { trialEndsAt: null, periodEnd: NOW + 45 * DAY });
    await sync();
    await spend("paid-1");
    expect(await balance()).toMatchObject({ available: 488, included: 488, trial: false });
    expect(await t.run((ctx) => reconcile(ctx, companyId))).toMatchObject({ ok: true, totals: { granted: 550, used: 60, ended: 2, available: 488 } });
    companyId = paying;
  });

  describe("when the month turns", () => {
    const turn = async () => {
      at(NOW + 20 * DAY + 60_000);
      billing.renew(companyId, 30 * DAY);
      await sync();
    };

    it("starts the month's credits again, keeps the bought ones, and counts work that began before in the month it began", async () => {
      await pack();
      const works = await ask("works");
      const fails = await ask("fails");
      expect(await balance()).toMatchObject({ included: 476, purchased: 500, held: 24 });
      await turn();
      expect(await balance()).toMatchObject({ included: 500, purchased: 500, held: 24 });
      await end(works, true);
      await end(fails, false);
      await end(fails, false);
      // Neither touched the new month: one was used from the old one, the other went back to it and ended there.
      expect(await balance()).toMatchObject({ included: 500, purchased: 500, held: 0 });
      await spend("next");
      expect(await balance()).toMatchObject({ included: 488, purchased: 500 });
      expect(await t.run((ctx) => reconcile(ctx, companyId))).toMatchObject({ totals: { granted: 1000, purchased: 500, used: 24, ended: 488 } });
    });

    it("gives one month once, however often and whenever billing says it renewed", async () => {
      await spend("first");
      // The renewal is heard an hour early, heard again, and heard late.
      at(NOW + 20 * DAY - 60 * 60 * 1000);
      billing.renew(companyId, 30 * DAY);
      await sync();
      await spend("early");
      await sync();
      await spend("again");
      at(NOW + 21 * DAY);
      await sync();
      await spend("late");
      expect(await balance()).toMatchObject({ available: 500 - 36, endsAt: NOW + 50 * DAY });
      expect((await entries()).filter((row) => row.kind === "grant")).toHaveLength(2);
    });

    it("gives nothing until the renewal is known, and nothing while its payment is failing", async () => {
      await spend("first");
      at(NOW + 21 * DAY);
      expect(await ask("waits")).toMatchObject({ ok: false, available: 0, reason: expect.stringMatching(/once billing confirms the renewal/) });
      billing.seed(companyId, { periodEnd: NOW + 50 * DAY, pastDue: true });
      await sync();
      expect(await ask("waits-2")).toMatchObject({ ok: false, reason: expect.stringMatching(/once the plan's payment goes through/) });
      billing.seed(companyId, { pastDue: false });
      await sync();
      await spend("goes");
      expect(await balance()).toMatchObject({ available: 488 });
    });

    it("moves with the billing date, and a moved date is never another month", async () => {
      await spend("first");
      at(NOW + 5 * DAY);
      billing.seed(companyId, { periodEnd: NOW + 35 * DAY });
      await sync();
      await spend("second");
      expect(await balance()).toMatchObject({ available: 476, endsAt: NOW + 35 * DAY });
      at(NOW + 21 * DAY);
      await spend("third");
      expect(await balance()).toMatchObject({ available: 464 });
      billing.seed(companyId, { periodEnd: NOW + 30 * DAY });
      await sync();
      await spend("fourth");
      expect(await balance()).toMatchObject({ available: 452, endsAt: NOW + 30 * DAY });
      expect((await entries()).filter((row) => row.kind === "grant")).toHaveLength(1);
    });

    it("writes off what ended on its day, once, with nobody asking for anything", async () => {
      await spend("first");
      at(NOW + 21 * DAY);
      expect(await t.mutation(internal.prospectorWallet.endLapsed, {})).toEqual({ ended: 1 });
      expect(await t.mutation(internal.prospectorWallet.endLapsed, {})).toEqual({ ended: 0 });
      expect((await entries()).filter((row) => row.kind === "expiry").map((row) => row.change)).toEqual([-488]);
    });
  });

  describe("packs", () => {
    it("are granted once for one payment, whatever arrives about it and however often", async () => {
      expect(await pack()).toMatchObject({ state: "granted", granted: 500 });
      expect(await pack()).toMatchObject({ state: "granted", granted: 0 });
      expect(await pack({ eventId: "evt_2" })).toMatchObject({ granted: 0 });
      await Promise.all(Array.from({ length: 10 }, (_, i) => pack({ eventId: `evt_same_${i % 3}` })));
      expect(await pack({ eventId: "evt_3", kind: "failed" })).toMatchObject({ state: "granted", granted: 0 });
      expect(await balance()).toMatchObject({ purchased: 500, available: 1000 });
    });

    it("are refused for another amount, currency, pack or company, for real money, and while the wallet is off", async () => {
      const no = async (event: Parameters<typeof pack>[0], why: RegExp) => expect(await pack({ paymentId: `pay_${Math.random()}`, ...event })).toMatchObject({ state: "refused", granted: 0, why: expect.stringMatching(why) });
      await no({ cents: 100 }, /costs 2900/);
      await no({ packId: "pack_1000" }, /costs 4900/);
      await no({ currency: "eur" }, /priced in usd/);
      await no({ packId: "pack_9999" }, /No pack/);
      await no({ live: true }, /real money/);
      await no({ kind: "failed" }, /didn't go through/);
      await pack();
      const other = await newCompany(t, "owner-other", "Hazel Cleaning");
      expect(await send({ eventId: "evt_9", paymentId: "pay_1", kind: "paid", live: false, packId: "pack_500", cents: 2900, currency: "usd" }, other.companyId)).toMatchObject({ state: "refused", why: expect.stringMatching(/another company/) });
      expect(await balance()).toMatchObject({ purchased: 500 });
      vi.stubEnv("PROSPECTOR_WALLET", "");
      await no({ paymentId: "pay_off" }, /aren't on/);
      vi.stubEnv("PROSPECTOR_WALLET", "on");
      // It was kept, so nobody's money is lost sight of, and the same payment heard again is one pack.
      expect(await pack({ paymentId: "pay_off", eventId: "again" })).toMatchObject({ state: "granted", granted: 500 });
      // A payment that failed first and went through later is one pack.
      expect(await pack({ paymentId: "pay_2", eventId: "a", kind: "failed" })).toMatchObject({ state: "refused" });
      expect(await pack({ paymentId: "pay_2", eventId: "b" })).toMatchObject({ state: "granted", granted: 500 });
    });

    it("go back with a refund: what is left of them, never below zero, once, even when the refund is heard first or the wallet is off", async () => {
      expect(await pack({ paymentId: "pay_early", eventId: "r1", kind: "refunded" })).toMatchObject({ state: "refunded", takenBack: 0 });
      expect(await pack({ paymentId: "pay_early", eventId: "p1" })).toMatchObject({ state: "refunded", granted: 0 });
      await pack();
      // All of the month's and 100 of the pack's are used, and 12 more are set aside.
      for (let i = 0; i < 50; i += 1) await spend(`u-${i}`);
      const under = await ask("under-way");
      expect(await balance()).toMatchObject({ available: 388, purchased: 388, held: 12 });
      vi.stubEnv("PROSPECTOR_WALLET", "");
      expect(await pack({ eventId: "r2", kind: "refunded", refundedCents: 1450 })).toMatchObject({ state: "granted", takenBack: 250 });
      expect(await pack({ eventId: "r2", kind: "refunded", refundedCents: 1450 })).toMatchObject({ takenBack: 0 });
      expect(await pack({ eventId: "r3", kind: "refunded", refundedCents: 2900 })).toMatchObject({ state: "refunded", takenBack: 138 });
      expect(await balance()).toMatchObject({ available: 0, held: 12 });
      // What was set aside comes back to a pack that is gone, and goes with it.
      await end(under, false);
      expect(await balance()).toMatchObject({ available: 0, held: 0 });
      vi.stubEnv("PROSPECTOR_WALLET", "on");
      expect(await pack({ eventId: "p-late" })).toMatchObject({ state: "refunded", granted: 0 });
    });
  });

  it("refuses one request's id for other work", async () => {
    await ask("same", "find_and_verify", "business-1");
    expect(await ask("same", "find_and_verify", "business-2")).toMatchObject({ ok: false, code: "conflict" });
    expect(await ask("same", "verify_address", "business-1")).toMatchObject({ ok: false, code: "conflict" });
  });

  it("agrees with a second, simpler count through hundreds of random steps", async () => {
    for (const seed of [7, 41, 2027]) {
      let state = seed;
      const random = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
      const own = await newCompany(t, `owner-random-${seed}`, `Random ${seed}`);
      const before = companyId;
      companyId = own.companyId;
      let time = Date.now();
      let periodEnd = time + 20 * DAY;
      billing.seed(companyId, { plan: "operate", grant: 1000, periodEnd });
      await sync();
      // The count: two numbers, and a list of what is out.
      let included = 500;
      let bought = 0;
      let month = 0;
      let packs = 0;
      const out: { held: Reserved; fromMonth: number; fromBought: number; month: number }[] = [];
      for (let step = 0; step < 150; step += 1) {
        const roll = random();
        if (roll < 0.55) {
          const product = (["find_and_verify", "verify_address", "enrich_basic"] as const)[Math.floor(random() * 3)]!;
          const price = POLICY.prices[product];
          const held = await ask(`r-${step}`, product);
          expect(held.ok, `seed ${seed} step ${step}`).toBe(included + bought >= price);
          if (!held.ok) continue;
          const fromMonth = Math.min(included, price);
          included -= fromMonth;
          bought -= price - fromMonth;
          out.push({ held, fromMonth, fromBought: price - fromMonth, month });
        } else if (roll < 0.94) {
          const [one] = out.splice(Math.floor(random() * out.length), 1);
          if (!one) continue;
          const used = random() < 0.5;
          await end(one.held, used);
          if (!used) {
            if (one.month === month) included += one.fromMonth;
            bought += one.fromBought;
          }
        } else if (roll < 0.97) {
          packs += 1;
          await pack({ eventId: `e-${seed}-${step}`, paymentId: `p-${seed}-${step}` });
          bought += 500;
        } else {
          time = periodEnd + 1000;
          at(time);
          periodEnd += 30 * DAY;
          billing.seed(companyId, { periodEnd });
          await sync();
          month += 1;
          included = 500;
        }
        const now = await balance();
        expect([now.included, now.purchased, now.held], `seed ${seed} step ${step}`).toEqual([included, bought, out.reduce((sum, one) => sum + one.fromMonth + one.fromBought, 0)]);
      }
      const answer = await t.run((ctx) => reconcile(ctx, companyId));
      expect(answer).toMatchObject({ ok: true, totals: { purchased: packs * 500, available: included + bought } });
      companyId = before;
    }
  });

  it("finds a balance that was changed by hand", async () => {
    await spend("one");
    const [lot] = await t.run((ctx) => ctx.db.query("prospectorLots").collect());
    await t.run((ctx) => ctx.db.patch((lot as Doc<"prospectorLots">)._id, { remaining: 489 }));
    expect(await t.query(internal.prospectorWallet.reconcile, { companyId })).toMatchObject({ ok: false, problems: [expect.stringMatching(/says 489 are left and its entries add up to 488/)] });
    await t.run((ctx) => ctx.db.patch((lot as Doc<"prospectorLots">)._id, { remaining: 488 }));
  });
});
