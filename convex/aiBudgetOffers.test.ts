/**
 * What companies hold and buy against the monthly AI ceiling: trials and free offers have a smaller limit, starting to pay
 * never hands over a fresh month, credits that couldn't be used aren't sold, and every notice reaches Operations once and
 * closes when it is over. With the two staff reads of Platform Economics (convex/platformEconomics.ts).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { limitFor, ownerOf, packsHeld } from "./lib/aiBudget/ledger";
import { monthOf } from "./lib/aiBudget/policy";

const NOW = Date.UTC(2026, 11, 14, 15);
const DAY = 86_400_000;
let t: T;
let companyId: Id<"companies">;

const account = (over: Record<string, unknown> = {}, subscription: Record<string, unknown> = {}) => ({ companyId, env: "sandbox", customerId: `company_${companyId}`, plan: "operate", autumnPlanId: "operate", subscription: { pastDue: false, startedAt: NOW - 3 * DAY, periodEnd: NOW + 27 * DAY, endsAt: null, scheduledPlan: null, scheduledAt: null, ...subscription }, credits: { remaining: 4_000, granted: 5_000, used: 1_000, included: { granted: 5_000, remaining: 3_800 }, purchased: { granted: 200, remaining: 200, expiresAt: null }, nextResetAt: null }, controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } }, alertsSent: { period: "2026-12", percents: [] }, notices: [], invoices: [], syncedAt: NOW, ...over });
const hold = (over?: Record<string, unknown>, subscription?: Record<string, unknown>) =>
  t.run(async (ctx) => {
    const row = await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", "sandbox")).unique();
    if (row) await ctx.db.delete(row._id);
    await ctx.db.insert("billingAccounts", account(over, subscription) as never);
  });
const limit = () => t.run(async (ctx) => (await limitFor(ctx, (await ownerOf(ctx, { companyId }))!)).micros);
const ask = (micros: number) => t.mutation(internal.aiBudget.reserve, { payer: { companyId }, key: crypto.randomUUID(), task: crypto.randomUUID(), claim: true, agent: "sales", what: "x.y", work: "customer", provider: "anthropic", model: "m", fingerprint: "", tariff: "t", boundMicros: micros, leaseMs: 60_000 });
const spend = async (micros: number) => {
  const answer = await ask(micros);
  if (!answer.ok) throw new Error(answer.reason);
  await t.mutation(internal.aiBudget.settle, { attemptId: answer.attemptId, micros, evidence: "test" });
};
const incidents = () => t.run((ctx) => ctx.db.query("aiBudgetIncidents").collect());
const admin = () => t.withIdentity(person("admin-ceiling"));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = start();
  ({ companyId } = await company(t, "user_offers", "Offer Cleaning"));
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  await staffWith(t, { subject: "admin-ceiling", email: "admin-ceiling@example.com", name: "Admin" }, []);
});
afterEach(() => vi.useRealTimers());

describe("a smaller limit while nothing is paid", () => {
  test("holds for the trial, and starting to pay raises the limit without giving back what was used", async () => {
    await hold({}, { trialEndsAt: NOW + 4 * DAY });
    expect(await limit()).toBe(45_000_000);
    await admin().mutation(api.aiBudget.setLimit, { scope: "offer:trial", limitMicros: 12_000_000, note: "Approved trial limit" });
    expect(await limit()).toBe(12_000_000);
    await spend(11_000_000);
    expect(await ask(2_000_000)).toMatchObject({ ok: false, reason: "too_large" });

    await hold({}, { trialEndsAt: null });
    expect(await limit()).toBe(45_000_000);
    expect(await ask(34_000_001)).toMatchObject({ ok: false });
    expect(await ask(34_000_000)).toMatchObject({ ok: true });
  });
  test.each([["offer:free", { plan: "recruiter", autumnPlanId: "recruiter_free" }], ["offer:partner", { autumnPlanId: "operate_founding_partner" }]])("%s has its own", async (scope, over) => {
    await admin().mutation(api.aiBudget.setLimit, { scope, limitMicros: 2_000_000, note: "Approved limit" });
    await hold(over);
    expect(await limit()).toBe(2_000_000);
    await hold();
    expect(await limit()).toBe(45_000_000);
  });
  test("Recruiter has $10 however it is paid for, everyone else $45, and staff can only lower it", async () => {
    const on = (plan: string | undefined, id = companyId) => t.run((ctx) => ctx.db.patch(id, { plan } as never));
    for (const plan of ["essentials", "operate", "expand", undefined]) {
      await on(plan);
      expect(await limit(), String(plan)).toBe(45_000_000);
    }
    await on("recruiter");
    for (const autumnPlanId of ["recruiter", "recruiter_intro", "recruiter_free"]) {
      await hold({ plan: "recruiter", autumnPlanId });
      expect(await limit(), autumnPlanId).toBe(10_000_000);
    }
    await spend(9_000_000);
    expect(await ask(1_000_001)).toMatchObject({ ok: false });
    expect(await refusal(admin().mutation(api.aiBudget.setLimit, { scope: "plan:recruiter", limitMicros: 20_000_000, note: "More please" }))).toContain("lowered here, not raised");
    await admin().mutation(api.aiBudget.setLimit, { scope: "plan:recruiter", limitMicros: 8_000_000, note: "Lower" });
    expect(await limit()).toBe(8_000_000);

    // A second workspace on Operate shares the same room, which is then Operate's.
    const second = await company(t, "user_second", "Second Cleaning");
    await t.run((ctx) => ctx.db.patch(second.companyId, { plan: "operate", budgetRootId: companyId }));
    expect(await limit()).toBe(45_000_000);
    await on("recruiter", second.companyId);
    expect(await limit()).toBe(8_000_000);
  });
  test("a limit can't pass the ceiling, needs a reason, and keeps what it was before", async () => {
    expect(await refusal(admin().mutation(api.aiBudget.setLimit, { scope: "offer:trial", limitMicros: 45_000_001, note: "More please" }))).toContain("can't be raised");
    expect(await refusal(admin().mutation(api.aiBudget.setLimit, { scope: "offer:trial", limitMicros: 1, note: "" }))).toContain("Say why");
    expect(await refusal(admin().mutation(api.aiBudget.setLimit, { scope: "offer:everyone", limitMicros: 1, note: "Because" }))).toContain("Choose");
    for (const micros of [5_000_000, 6_000_000]) await admin().mutation(api.aiBudget.setLimit, { scope: "offer:trial", limitMicros: micros, note: `Set ${micros}` });
    expect(await t.run((ctx) => ctx.db.query("aiBudgetLimits").collect())).toEqual([expect.objectContaining({ limitMicros: 6_000_000, before: [expect.objectContaining({ limitMicros: 5_000_000 })] })]);
  });
});

test("a pack too big for the rest of the month isn't sold, and a smaller one is", async () => {
  const held = (credits: number) => t.run((ctx) => packsHeld(ctx, companyId, NOW, credits));
  expect(await held(2_090)).toBeNull();
  await spend(30_000_000);
  expect(await held(2_090)).toMatch(/can't use 2,090 more credits before January 1.*Nothing was charged/);
  expect(await held(2_090)).not.toMatch(/\$|budget|provider/i);
  expect(await held(1_000)).toBeNull();
});

describe("notices", () => {
  const check = () => t.mutation(internal.operations.runCheck, { check: "ai_ceiling" });
  const shown = () => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "ai_ceiling" && !row.resolvedAt));

  test("a company near its limit is one incident with what to do next, however often it is seen, and closes with the month", async () => {
    await spend(39_000_000);
    await spend(100_000);
    await check();
    await check();
    const [one, ...more] = await shown();
    expect(more).toEqual([]);
    expect(one).toMatchObject({ kind: "ai_ceiling_alert", companyId, severity: "medium", state: "needs_staff", nextAction: expect.stringContaining("Platform economics") });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 10));
    await t.mutation(internal.aiBudget.daily, {});
    await check();
    expect(await shown()).toEqual([]);
    expect(await incidents()).toEqual([expect.objectContaining({ state: "resolved", resolvedBy: "system", resolution: "That month has ended." })]);
  });
  test("one marked as handled closes in Operations too, and opens again if it comes back", async () => {
    const deny = () => t.mutation(internal.aiBudget.noteDenied, { payer: { companyId }, reason: "blocked", agent: "studio", what: "studio.video", provider: "google", model: "v", boundMicros: null });
    await deny();
    await check();
    expect(await shown()).toHaveLength(1);
    await admin().mutation(api.aiBudget.resolveIncident, { incidentId: (await incidents())[0]!._id, resolution: "Video stays off for now" });
    await check();
    expect(await shown()).toEqual([]);
    await deny();
    await check();
    expect(await shown()).toHaveLength(1);
  });
  test("a company that costs more than its plan can carry is brought up", async () => {
    // Spent on Operate, then moved down: Recruiter itself has no room for this much.
    await spend(20_000_000);
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "recruiter" }));
    const [period] = await t.run((ctx) => ctx.db.query("aiBudgetPeriods").collect());
    await t.mutation(internal.aiBudget.compare, { periodId: period!._id, at: { company: 1, cursor: null, micros: 0 } });
    expect(await incidents()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "margin", severity: "warning" })]));
  });
});

describe("Platform Economics", () => {
  const month = monthOf(NOW);
  const paid = (id: Id<"companies">, cents: number) =>
    t.run((ctx) => ctx.db.insert("economicsMonthly", { companyId: id, env: "sandbox", month, revenue: { available: true, planCents: cents, creditTopUpCents: 0, messagingTopUpCents: 0, otherCents: 0, refundsCents: 0, discountsCents: 0, disputesCents: 0, totalCents: cents, attributedCents: null, gaps: [] }, ai: { total: { calls: 1, actualMicros: 0, estimatedMicros: 1_000_000, missingCalls: 0, failedCalls: 0 }, byAgent: {}, byProvider: {}, byTask: {}, agentMetered: 1 }, messaging: { captured: 0, providerUnits: 10_000, missing: 0, byChannel: {} }, truncated: [], computedAt: NOW }));

  test("one line per business: money collected, the ledger's AI cost, credits and margin, weighted totals, and no company can read it", async () => {
    await hold();
    await paid(companyId, 34_900);
    await spend(20_000_000);
    const open = await ask(1_000_000);
    expect(open.ok).toBe(true);
    const own = await company(t, "user_internal", "Selestial Test");
    await t.run(async (ctx) => {
      await ctx.db.patch(own.companyId, { plan: "operate" });
      const by = (await ctx.db.query("staff").first())!._id;
      await ctx.db.insert("internalCompanyMarks", { companyId: own.companyId, internal: true, by, at: NOW, note: "test" } as never);
    });
    const data = await admin().query(api.platformEconomics.companies, { month });
    const row = data.rows.find((one) => one.id === companyId)!;
    expect(row).toMatchObject({ kind: "paying", plan: "operate", revenue: 349, mrr: 349, aiSettled: 20, aiOutstanding: 1, messaging: 1, limit: 45, remaining: 24, aiFrom: "ledger", dearest: true, credits: { included: 3_800, purchased: 200, used: 1_000 }, byAgent: { sales: 20 } });
    expect(row.deliveryMargin).toBeCloseTo((349 - 21 - 1 - 12 - 0.05 - (349 * 0.036 + 0.3) - 85.55) / 349, 6);
    expect(data.rows.find((one) => one.id === own.companyId)).toMatchObject({ kind: "internal" });
    expect(data.totals).toMatchObject({ companies: 1, revenue: 349, aiSettled: 20 });
    const { as } = await company(t, "user_nosy", "Nosy Cleaning");
    expect(await refusal(as.query(api.platformEconomics.companies, { month }))).toMatch(/Not (found|allowed)/);
    expect(await refusal(as.query(api.platformEconomics.customers, {}))).toMatch(/Not (found|allowed)/);
  });

  test("customers: only what was recorded, with nothing filled in from the goals", async () => {
    const empty = await admin().query(api.platformEconomics.customers, {});
    expect(empty).toMatchObject({ connected: true, last30: { churn: null, netRevenueRetention: null }, trials: { conversion: null }, acquisition: { cacUsd: null, paybackMonths: null, lifetimeUsd: null, ltvToCac: null } });
    await t.run(async (ctx) => {
      await ctx.db.insert("growthMrrChanges", { env: "sandbox", companyId, fromCents: 0, toCents: 34_900, kind: "new", at: NOW - 40 * DAY });
      await ctx.db.insert("growthEvents", { key: "u:1", kind: "useful_output", phase: "outcome", companyId, ref: { table: "jobs", id: "x" }, words: "First job", at: NOW + DAY });
    });
    vi.setSystemTime(NOW + 2 * DAY);
    const data = await admin().query(api.platformEconomics.customers, {});
    expect(data).toMatchObject({ last30: { payingAtStart: 1, left: 0, churn: 0, netRevenueRetention: 1 }, firstOutcome: { companies: 1, medianDays: 1 } });
  });
});
