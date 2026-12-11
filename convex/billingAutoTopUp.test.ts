/**
 * @vitest-environment edge-runtime
 *
 * Automatic AI credit top-ups (convex/billing.ts maybeAutoTopUp, convex/lib/billing/autoTopUp.ts): off until the
 * Owner agrees to the exact terms, then one approved pack bought through Autumn when credits fall below the level,
 * never twice for one dip, and never past the monthly limit. Autumn is the stand-in from tests/setupBilling.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { creditAutoTopUpWording } from "./lib/billing/autoTopUp";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const PACK = { credits: 480, priceCents: 2_500 };

async function setUp() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await sync(t, owner.companyId);
  // The card on file, as Stripe reported it to billing sync.
  await t.run(async (ctx) => {
    const account = (await ctx.db.query("billingAccounts").collect()).find((row) => row.companyId === owner.companyId)!;
    await ctx.db.patch(account._id, { card: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030, checkedAt: NOW } });
  });
  return { t, ...owner };
}

const automatic = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("billingIntents").collect()).filter((row) => row.companyId === companyId && row.automatic));

describe("automatic AI credit top-ups", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.BILLING_TOP_UP_PACKS = "on";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.BILLING_TOP_UP_PACKS;
  });

  it("turn on only with the exact terms, by the Owner, for a pack on sale", async () => {
    const s = await setUp();
    const wording = creditAutoTopUpWording({ pack: PACK, belowCredits: 100, maxPerMonth: 2 });
    expect(wording).toContain("$25.00");
    expect(wording).toContain("2 times ($50.00) per calendar month");
    expect(await refusal(s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 2, wording: "I agree" }))).toMatch(/terms changed/);
    expect(await refusal(s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 500, belowCredits: 100, maxPerMonth: 2, wording }))).toMatch(/packs on sale/);
    expect(await refusal(s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 9, wording }))).toMatch(/from 1 to 5/);
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    await expect(manager.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 2, wording })).rejects.toThrow();
    await s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 2, wording });
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 2, wording, authorizedBy: expect.any(String) });
    // Saving the other spending controls keeps it as it is.
    await s.as.mutation(api.billing.setSpendingControls, { companyId: s.companyId, maxPerExecution: null, approvalThreshold: null, autonomousMonthly: null, agentBudgets: {}, lowBalance: null, alertPercents: [80], autoTopUp: { enabled: true } });
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ enabled: true });
    await s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: false });
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ enabled: false, wording: null });
  });

  it("buys one pack through Autumn when credits fall below the level, once per dip, and never past the monthly limit", async () => {
    const s = await setUp();
    const wording = creditAutoTopUpWording({ pack: PACK, belowCredits: 100, maxPerMonth: 1 });
    await s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 1, wording });
    const customer = billing.customerFor(`company_${s.companyId}`);

    // Above the level: nothing is bought.
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t, s.companyId)).toHaveLength(0);

    // Below it: one pack, bought through Autumn's own purchase, at its approved price.
    customer.usage = 950;
    await sync(s.t, s.companyId);
    await sync(s.t, s.companyId);
    await settle(s.t);
    const bought = await automatic(s.t, s.companyId);
    expect(bought).toHaveLength(1);
    expect(bought[0]).toMatchObject({ stage: "done", planId: expect.stringMatching(/credit_pack/), quantity: 480 });
    expect(customer.purchased).toBe(480);
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach")).toHaveLength(1);

    // Used up again the same month: the limit of one a month holds.
    customer.purchasedUsed = 470;
    vi.setSystemTime(NOW + 60 * 60_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t, s.companyId)).toHaveLength(1);
  });

  it("stops and tells the Owner when an automatic top-up can't be charged", async () => {
    const s = await setUp();
    const wording = creditAutoTopUpWording({ pack: PACK, belowCredits: 100, maxPerMonth: 3 });
    await s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 3, wording });
    const customer = billing.customerFor(`company_${s.companyId}`);
    customer.cardOnFile = false;
    customer.usage = 950;
    await sync(s.t, s.companyId);
    await settle(s.t);
    vi.setSystemTime(NOW + 60 * 60_000);
    await sync(s.t, s.companyId);
    await settle(s.t);
    const rows = await automatic(s.t, s.companyId);
    expect(rows.map((row) => row.stage)).toEqual(["payment_needed"]);
    const account = await s.t.run(async (ctx) => (await ctx.db.query("billingAccounts").collect()).find((row) => row.companyId === s.companyId)!);
    expect(account.notices.map((row) => row.kind)).toContain("auto_top_up_failed");
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ waitingForPayment: true });
  });
  it("buys nothing on terms the Owner didn't agree to: a changed price turns automatic top-up off and says so", async () => {
    const s = await setUp();
    const wording = creditAutoTopUpWording({ pack: PACK, belowCredits: 100, maxPerMonth: 2 });
    await s.as.mutation(api.billing.setCreditAutoTopUp, { companyId: s.companyId, enabled: true, credits: 480, belowCredits: 100, maxPerMonth: 2, wording });
    // The Owner agreed when the pack cost $20.00; it costs $25.00 now.
    await s.t.run(async (ctx) => {
      const account = (await ctx.db.query("billingAccounts").collect()).find((row) => row.companyId === s.companyId)!;
      await ctx.db.patch(account._id, { controls: { ...account.controls, autoTopUp: { ...account.controls.autoTopUp, wording: creditAutoTopUpWording({ pack: { credits: 480, priceCents: 2_000 }, belowCredits: 100, maxPerMonth: 2 }) } } });
    });
    billing.customerFor(`company_${s.companyId}`).usage = 950;
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect(await automatic(s.t, s.companyId)).toHaveLength(0);
    expect(billing.state.calls.filter((call) => call.path === "/v1/billing.attach")).toHaveLength(0);
    expect(await s.as.query(api.billing.creditAutoTopUp, { companyId: s.companyId })).toMatchObject({ enabled: false });
    const account = await s.t.run(async (ctx) => (await ctx.db.query("billingAccounts").collect()).find((row) => row.companyId === s.companyId)!);
    expect(account.notices.find((row) => row.kind === "auto_top_up_failed")?.text).toMatch(/terms changed/);
  });
});
