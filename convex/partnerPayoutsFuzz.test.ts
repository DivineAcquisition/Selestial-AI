/**
 * @vitest-environment edge-runtime
 *
 * Partner payouts in any order: plan payments, refunds, chargebacks, holds, batches and a Stripe that loses answers,
 * goes down, refuses and reverses. After every step the ledger adds up, and what reached the partner's Stripe account
 * is what the ledger says was paid. Stripe is a stand-in that forgets an idempotency key after a day, as the real one
 * does.
 *
 *   FUZZ_SEEDS=1,2,3 FUZZ_STEPS=40 npx vitest run convex/partnerPayoutsFuzz.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, refusal, start, type T, TERMS } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { DAY_MS } from "./lib/partners/rules";
import { onRevenueEvent } from "./partners";

// Each history plays months of payouts, more than the 5 seconds a test gets by default.
vi.setConfig({ testTimeout: 60_000 });

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2,3").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const HOUR = 60 * 60_000;

type Transfer = { id: string; amount: number; transfer_group: string; key: string; at: number; reversed: boolean };
type Fault = "lost_after" | "lost_before" | "refused";
let transfers: Transfer[] = [];
let faults: Fault[] = [];
let down = false;
function stripe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  if (url.pathname !== "/v1/transfers") return answer({ error: { message: "unknown" } }, 404);
  if (down) return Promise.reject(new Error("timeout"));
  if ((init?.method ?? "GET") === "GET") return answer({ data: transfers.filter((row) => row.transfer_group === url.searchParams.get("transfer_group")) });
  const fault = faults.shift();
  if (fault === "lost_before") return Promise.reject(new Error("timeout"));
  if (fault === "refused") return answer({ error: { type: "invalid_request_error", message: "Insufficient funds" } }, 400);
  const body = new URLSearchParams(String(init!.body));
  const key = new Headers(init!.headers).get("Idempotency-Key") ?? "";
  let row = transfers.find((each) => each.key === key && Date.now() - each.at < DAY_MS);
  if (!row) transfers.push((row = { id: `tr_${transfers.length + 1}`, amount: Number(body.get("amount")), transfer_group: body.get("transfer_group") ?? "", key, at: Date.now(), reversed: false }));
  return fault === "lost_after" ? Promise.reject(new Error("timeout")) : answer(row);
}

const staffIdentity = person("staff-1", { email: "staff-1@selestial.io" });
const ALL = ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts", "growth.partnerLedger"];
let t: T;
const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);

/** One partner ready to be paid, and staff who may do everything. */
async function ready() {
  await t.run((ctx) => ctx.db.insert("staff", { userId: staffIdentity.subject, email: staffIdentity.email, name: "Staff", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: ALL as never }));
  const money = t.withIdentity(staffIdentity);
  const as = t.withIdentity(person("alice"));
  await as.mutation(api.partners.join, { name: "Alice", kind: "individual", channels: ["social"], country: "US", acceptTerms: 1 });
  const partner = (await as.query(api.partners.me, {})).partner!;
  await money.mutation(api.partners.review, { partnerId: partner.id, decision: "approve", reason: "Good" });
  await money.mutation(api.partners.setProgram, { published: true, reason: "Reviewed" });
  await money.mutation(api.partners.approveForPayout, { partnerId: partner.id, reason: "Reviewed" });
  await t.run((ctx) => ctx.db.patch(partner.id, { stripeAccountId: "acct_alice", payoutsEnabled: true }));
  await settle();
  return { as, money, partnerId: partner.id, code: partner.code };
}
async function referred(code: string, n: number) {
  const owner = t.withIdentity(person(`owner-${n}`));
  return owner.mutation(api.companies.create, { acceptTerms: TERMS, name: `Company ${n}`, timezone: "America/Chicago", referral: { code } });
}
const event = (companyId: Id<"companies">, kind: "renewal" | "refund", ref: string, cents: number, reason = "plan payment", env: "sandbox" | "production" = "sandbox") =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert("revenueEvents", { companyId, env, kind, product: "platform", ref, amountCents: cents, valueCents: cents, taxCents: 0, currency: "usd", reason, occurredAt: Date.now(), createdAt: Date.now() } as never);
    return onRevenueEvent(ctx, id);
  });
const payouts = () => t.run((ctx) => ctx.db.query("partnerPayouts").collect());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
  vi.stubEnv("PUBLIC_FORM_SECRET", "test-only-public-form-secret-0123456789");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  transfers = [];
  faults = [];
  down = false;
  setStripeTransportForTests(stripe as typeof fetch);
  t = start();
});
afterEach(() => {
  setStripeTransportForTests(null);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("partner payouts, in any order", () => {
  it.each(SEEDS)("history %i", async (seed) => {
    let state = seed * 7919 + 13;
    const next = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = <X>(list: readonly X[]) => list[Math.floor(next() * list.length)];
    const { as, money, partnerId, code } = await ready();
    const companies = [await referred(code, 1), await referred(code, 2)];
    const invoices: { ref: string; companyId: Id<"companies">; cents: number; refunded: number; dispute?: string }[] = [];
    const done: string[] = [];
    let n = 0;
    let month = 0;
    const go = async (what: string, run: () => Promise<unknown>) => {
      const said = await run().then(
        () => "",
        (error: unknown) => ` REFUSED ${String((error as { data?: { message?: string } }).data?.message ?? error).slice(0, 90)}`,
      );
      done.push(`${new Date().toISOString().slice(5, 16)} ${what}${said}`);
    };
    const drafts = async () => (await t.run((ctx) => ctx.db.query("partnerPayoutBatches").collect())).filter((batch) => batch.status === "draft");
    const check = async (settled: boolean) => {
      const story = `seed ${seed}\n${done.join("\n")}`;
      const { totals } = (await as.query(api.partners.overview, {}))!;
      const { commissions, adjustments } = await t.run(async (ctx) => ({ commissions: await ctx.db.query("partnerCommissions").collect(), adjustments: await ctx.db.query("partnerAdjustments").collect() }));
      const owed = commissions.reduce((sum, c) => sum + c.cents - c.reversedCents, 0) + adjustments.reduce((sum, a) => sum + a.cents, 0);
      expect(totals.pendingCents + totals.availableCents + totals.processingCents + totals.paidCents, `every cent is in one place\n${story}`).toBe(owed);
      for (const invoice of invoices) {
        const c = commissions.find((row) => row.invoiceRef === invoice.ref);
        if (!c) continue;
        const net = c.cents - c.reversedCents + adjustments.filter((a) => a.commissionId === c._id).reduce((sum, a) => sum + a.cents, 0);
        expect(net, `${invoice.ref} is worth something between nothing and its commission\n${story}`).toBeGreaterThanOrEqual(0);
        expect(net, `${invoice.ref}\n${story}`).toBeLessThanOrEqual(c.cents);
        if (invoice.refunded >= invoice.cents && !invoice.dispute) expect(net, `${invoice.ref} was refunded in full\n${story}`).toBe(0);
      }
      const rows = await payouts();
      for (const payout of rows) {
        const out = transfers.filter((row) => row.transfer_group === payout._id);
        expect(out.length, `one transfer at most for a payout\n${story}`).toBeLessThanOrEqual(1);
        if (payout.status === "transferred") expect(out[0]?.amount, `what was sent is what is recorded\n${story}`).toBe(payout.cents);
        if (payout.status === "failed") expect(out.length, `a payout said not to be sent wasn't\n${story}`).toBe(0);
      }
      if (settled) {
        expect(rows.filter((row) => row.status === "processing"), `nothing is left part way\n${story}`).toEqual([]);
        expect(totals.paidCents, `paid is what reached the partner\n${story}`).toBe(transfers.filter((row) => !row.reversed).reduce((sum, row) => sum + row.amount, 0));
      }
    };

    for (let step = 0; step < STEPS; step += 1) {
      const roll = next();
      if (roll < 0.22) {
        const invoice = { ref: `in_${(n += 1)}`, companyId: pick(companies), cents: pick([4900, 29900, 29900, 9999]), refunded: 0 };
        invoices.push(invoice);
        await go(`${invoice.ref} paid ${invoice.cents}`, () => event(invoice.companyId, "renewal", invoice.ref, invoice.cents));
      } else if (roll < 0.34 && invoices.length) {
        const invoice = pick(invoices);
        const left = invoice.cents - invoice.refunded;
        if (left > 0) {
          const cents = next() < 0.4 ? left : Math.min(left, 1 + Math.floor(next() * left));
          invoice.refunded += cents;
          await go(`${invoice.ref} refunded ${cents}`, () => event(invoice.companyId, "refund", `refund:${invoice.ref}:${invoice.refunded}`, cents, `refund of renewal ${invoice.ref}`));
        }
      } else if (roll < 0.4 && invoices.length) {
        const invoice = pick(invoices);
        const status = invoice.dispute ? "won" : "lost";
        invoice.dispute ??= `dp_${invoice.ref}`;
        await go(`${invoice.ref} dispute ${status}`, () => t.mutation(internal.partners.disputeClosed, { disputeId: invoice.dispute!, invoiceId: invoice.ref, status, amountCents: pick([invoice.cents, Math.ceil(invoice.cents / 3)]) }));
      } else if (roll < 0.56) {
        await go("prepares a batch", () => money.mutation(api.partners.prepareBatch, { period: `20${30 + Math.floor((month += 1) / 12)}-${String((month % 12) + 1).padStart(2, "0")}` }));
      } else if (roll < 0.7) {
        const batch = (await drafts())[0];
        if (batch) await go("releases it", () => money.mutation(api.partners.releaseBatch, { batchId: batch._id, reason: "Monthly" }));
      } else if (roll < 0.73) {
        const batch = (await drafts())[0];
        if (batch) await go("cancels it", () => money.mutation(api.partners.cancelBatch, { batchId: batch._id, reason: "Not yet" }));
      } else if (roll < 0.79) {
        const hold = next() < 0.5;
        await go(hold ? "holds the partner" : "lifts the hold", () => money.mutation(api.partners.setHold, { partnerId, hold, reason: "Checking" }));
      } else if (roll < 0.87) {
        const fault = pick(["lost_after", "lost_before", "refused", "down", "up"] as const);
        if (fault === "down" || fault === "up") down = fault === "down";
        else faults.push(fault);
        done.push(`Stripe: ${fault}`);
      } else if (roll < 0.9) {
        const row = pick(transfers.filter((each) => !each.reversed && each.amount > 0).concat([undefined as never]));
        const known = row && (await payouts()).some((p) => p.stripeTransferId === row.id);
        if (row && known) {
          row.reversed = true;
          await go(`${row.id} reversed by Stripe`, () => t.mutation(internal.partners.transferReversedEvent, { transferId: row.id }));
        }
      } else if (roll < 0.93) {
        const { totals } = (await as.query(api.partners.overview, {}))!;
        await go(`writes off ${-totals.availableCents}, twice`, async () => {
          const off = (requestId: string) => money.mutation(api.partners.adjust, { partnerId, kind: "write_off", cents: Math.max(1, -totals.availableCents), reason: "Too small to chase", requestId });
          const before = totals.availableCents;
          await off(`w-${step}-a`).catch(() => null);
          await off(`w-${step}-b`).catch(() => null);
          const after = (await as.query(api.partners.overview, {}))!.totals.availableCents;
          expect(after, "a write-off never leaves the partner more than nothing").toBe(before < 0 ? 0 : before);
        });
        expect(done.at(-1)).not.toMatch(/AssertionError/);
      } else {
        const days = pick([1, 9, 31]);
        vi.advanceTimersByTime(days * DAY_MS);
        done.push(`${days} days later`);
      }
      // Half the time nobody has worked through the queue yet.
      if (next() < 0.6) await settle();
      await check(false);
    }

    // Stripe answers again and the hourly look goes round: nothing stays part way.
    down = false;
    faults = [];
    await settle();
    for (let round = 0; round < 2; round += 1) {
      vi.advanceTimersByTime(2 * HOUR);
      await t.mutation(internal.partners.sweepPayouts, {});
      await settle();
    }
    done.push("all is quiet");
    await check(true);
  });
});

describe("a payout left part way", () => {
  /** A released payout whose send was cut off: "processing", with nothing else coming for it. */
  async function cutOff(sent: boolean) {
    const s = await ready();
    const companyId = await referred(s.code, 1);
    await event(companyId, "renewal", "in_1", 29900);
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await s.money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    const payout = (await payouts())[0];
    await t.run(async (ctx) => {
      await ctx.db.patch(batch.batchId, { status: "released", releasedAt: Date.now() });
      await ctx.db.patch(payout._id, { status: "processing", attempts: 1, updatedAt: Date.now() });
      for (const c of await ctx.db.query("partnerCommissions").collect()) await ctx.db.patch(c._id, { payoutStatus: "processing" });
    });
    if (sent) transfers.push({ id: "tr_1", amount: payout.cents, transfer_group: payout._id, key: payout.idempotencyKey, at: Date.now(), reversed: false });
    return { ...s, payout };
  }
  const look = async () => {
    vi.advanceTimersByTime(2 * DAY_MS);
    await t.mutation(internal.partners.sweepPayouts, {});
    await settle();
  };

  it.each([false, true])("is finished once, whether or not the money had gone (gone: %s)", async (sent) => {
    const { payout } = await cutOff(sent);
    expect(await t.mutation(internal.partners.sweepPayouts, {})).toBe(0);
    await look();
    await look();
    expect(transfers.map((row) => row.amount)).toEqual([7475]);
    expect(await t.run((ctx) => ctx.db.get(payout._id))).toMatchObject({ status: "transferred", stripeTransferId: "tr_1" });
  });

  it("isn't sent to a partner put on hold since, and the balance is theirs again", async () => {
    const { money, as, partnerId, payout } = await cutOff(false);
    await money.mutation(api.partners.setHold, { partnerId, hold: true, reason: "Checking" });
    await look();
    expect(transfers).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(payout._id))).toMatchObject({ status: "failed", problem: "Payouts are on hold for this partner." });
    expect((await as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 7475, processingCents: 0 });
  });

  it("is sent when the batch was released and the send never started", async () => {
    const { money, code } = await ready();
    await event(await referred(code, 1), "renewal", "in_1", 29900);
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    // Still a draft: however old, nobody has decided to send it.
    await look();
    expect(transfers).toEqual([]);
    await t.run((ctx) => ctx.db.patch(batch.batchId, { status: "released", releasedAt: Date.now() }));
    await look();
    expect(transfers.map((row) => row.amount)).toEqual([7475]);
  });
});

describe("what staff see and enter", () => {
  it("shows who a batch pays, how much, and where each stands; preparing the month again says it was", async () => {
    const { money, code } = await ready();
    await event(await referred(code, 1), "renewal", "in_1", 29900);
    vi.advanceTimersByTime(31 * DAY_MS);
    expect(await money.mutation(api.partners.prepareBatch, { period: "2027-02" })).toMatchObject({ payouts: 1, already: null });
    expect(await money.mutation(api.partners.prepareBatch, { period: "2027-02" })).toMatchObject({ payouts: 0, already: "draft" });
    const [batch] = await money.query(api.partners.batches, {});
    expect(batch).toMatchObject({ period: "2027-02", status: "draft", payouts: [{ name: "Alice", cents: 7475, status: "reserved", problem: null }] });
    await money.mutation(api.partners.releaseBatch, { batchId: batch.id, reason: "February" });
    await settle();
    expect((await money.query(api.partners.batches, {}))[0]).toMatchObject({ status: "released", payouts: [{ status: "transferred" }] });
  });

  it("a write-off only clears what is below zero, and one request can't be used for two amounts", async () => {
    const { as, money, partnerId } = await ready();
    const adjust = (kind: "manual" | "write_off", cents: number, requestId: string) => money.mutation(api.partners.adjust, { partnerId, kind, cents, reason: "Checked", requestId });
    expect(await refusal(adjust("write_off", 500, "r1"))).toMatch(/isn't negative/);
    await adjust("manual", -2000, "r2");
    expect(await refusal(adjust("write_off", 2500, "r3"))).toMatch(/-\$20\.00/);
    await adjust("write_off", 2000, "r4");
    await adjust("write_off", 2000, "r4");
    expect(await refusal(adjust("write_off", 2000, "r5"))).toMatch(/isn't negative/);
    expect(await refusal(adjust("manual", 700, "r2"))).toMatch(/already recorded with a different amount/);
    expect((await as.query(api.partners.overview, {}))!.totals.availableCents).toBe(0);
  });

  it("never owes what was earned while Stripe was in test mode", async () => {
    const { as, code } = await ready();
    const companyId = await referred(code, 1);
    await event(companyId, "renewal", "in_test", 29900);
    await event(companyId, "renewal", "in_live", 4900, "plan payment", "production");
    vi.advanceTimersByTime(31 * DAY_MS);
    expect((await as.query(api.partners.overview, {}))!.totals.availableCents).toBe(7475);
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_live_only");
    expect((await as.query(api.partners.overview, {}))!.totals.availableCents).toBe(1225);
  });
});
