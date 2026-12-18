/**
 * @vitest-environment edge-runtime
 *
 * The price shown is the price being purchased (lib/billing/operateOffer.ts). For each state a company can be in,
 * the plan card's terms (billing.planAndUsage), the previewed intent (billing.startPlanChange), the provider request
 * (Autumn's attach) and the access that results agree, and a purchase whose terms changed between preview and
 * confirmation is stopped and shown again rather than charged. The Operate trial and the holiday offer were retired on
 * December 18, 2026: no state sends a trial. Autumn is a stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { EARLY_OFFER, HOLIDAY_OFFER } from "./lib/billing/catalog";

const DAY = 86_400_000;
const HOLIDAY = Date.UTC(2026, 11, 20, 18, 0);
const AFTER = HOLIDAY_OFFER.endsAt + DAY;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

async function fresh(t: T, subject: string, seed: Parameters<typeof billing.seed>[1] = {}) {
  const c = await company(t, subject, "Offer Cleaning");
  billing.seed(c.companyId, { plan: null, cardOnFile: true, ...seed });
  await sync(t, c.companyId);
  return c;
}

/** What the plan card shows, what the preview holds and what Autumn is asked for: they must agree. */
async function shownPreviewedSent(t: T, c: Awaited<ReturnType<typeof fresh>>) {
  const usage = await c.as.query(api.billing.planAndUsage, { companyId: c.companyId });
  if (!usage.connected) throw new Error("billing not connected");
  const intentId = await c.as.mutation(api.billing.startPlanChange, { companyId: c.companyId, plan: "operate" });
  await settle(t);
  const intent = (await c.as.query(api.billing.intent, { companyId: c.companyId, intentId }))!;
  await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
  await settle(t);
  const sent = attaches().at(-1)?.body as { plan_id: string; free_trial?: { duration_length: number } } | undefined;
  return { usage, intent, intentId, sent };
}

describe("the Operate offer: shown, previewed, sent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(AFTER);
    process.env.OPERATE_TRIAL = "on";
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["OPERATE_TRIAL", "HOLIDAY_OFFER"]) delete process.env[name];
  });

  it("outside the holiday offer, an early-price company is not promised a trial its purchase doesn't have", async () => {
    const t = start();
    const a = await fresh(t, "owner-early");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    // The card used to say "Start your 14-day free trial" while the purchase was $199 today with no trial.
    expect(usage.operateTrialDays).toBeNull();
    expect(usage.operateOffer).toMatchObject({ offer: "early", trialDays: null, firstMonthlyCents: EARLY_OFFER.monthlyCents, discountMonths: 12, regularMonthlyCents: 349_00, teamSetup: false });
    expect(usage.operateOffer?.eligibility).toMatchObject({ early: true, trialDays: null });
    expect(intent).toMatchObject({ offer: "early", trialDays: null, promo: null });
    expect(intent.terms).toMatchObject({ firstMonthlyCents: EARLY_OFFER.monthlyCents, discountMonths: 12, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate_early" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("with HOLIDAY_OFFER off during the holiday window, the same: early price, no trial, nothing promised", async () => {
    vi.setSystemTime(HOLIDAY);
    process.env.HOLIDAY_OFFER = "off";
    const t = start();
    const a = await fresh(t, "owner-holiday-off");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage.operateTrialDays).toBeNull();
    expect(usage.holidayOffer).toBeNull();
    expect(intent).toMatchObject({ offer: "early", trialDays: null, promo: null });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("in the old holiday window, with the old switches on: the early price today, no trial, nothing promised", async () => {
    vi.setSystemTime(HOLIDAY);
    process.env.HOLIDAY_OFFER = "on";
    const t = start();
    const a = await fresh(t, "owner-holiday");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, holidayOffer: null, operateOffer: { offer: "early", trialDays: null, promo: null, teamSetup: false } });
    expect(intent).toMatchObject({ offer: "early", trialDays: null, promo: null });
    expect(sent).toMatchObject({ plan_id: "operate_early" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("with no early place left: the full price today, no trial, everywhere", async () => {
    const t = start();
    // Every place claimed by other companies.
    await t.run(async (ctx) => {
      for (let i = 0; i < EARLY_OFFER.places; i += 1) {
        const other = await ctx.db.insert("companies", { name: `Other ${i}`, timezone: "America/Chicago", pausedAgents: [], createdAt: 1 } as never);
        await ctx.db.insert("earlyOffers", { companyId: other, env: "sandbox", state: "claimed", reservedAt: 1, reservedUntil: 1, claimedAt: 1, offerVersion: "v", updatedAt: 1 } as never);
      }
    });
    const a = await fresh(t, "owner-full");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: null, trialDays: null, firstMonthlyCents: 349_00, discountMonths: null } });
    expect(usage.operateOffer?.eligibility).toMatchObject({ early: false, earlyReason: "full" });
    expect(intent).toMatchObject({ offer: null, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("with the trial switched off: the early price today, and no trial anywhere", async () => {
    delete process.env.OPERATE_TRIAL;
    const t = start();
    const a = await fresh(t, "owner-no-trial");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: "early", trialDays: null } });
    expect(intent).toMatchObject({ offer: "early", trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate_early" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("a company that paid for Essentials before gets neither the early price nor a trial", async () => {
    const t = start();
    const a = await fresh(t, "owner-paid-essentials", { invoices: [{ id: "in_ess", plan_ids: ["essentials"], status: "paid", total: 129, currency: "usd", created_at: 1, hosted_invoice_url: null }] });
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: null, trialDays: null, firstMonthlyCents: 349_00 } });
    expect(intent).toMatchObject({ offer: null, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("a company that paid for Operate before gets neither the early price nor a trial", async () => {
    const t = start();
    const a = await fresh(t, "owner-paid-before", { invoices: [{ id: "in_old", plan_ids: ["operate"], status: "paid", total: 349, currency: "usd", created_at: 1, hosted_invoice_url: null }] });
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: null, trialDays: null, firstMonthlyCents: 349_00 } });
    expect(intent).toMatchObject({ offer: null, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("two companies racing for the last early place: one gets it, the other is shown the full price first and is never charged $199", async () => {
    const t = start();
    await t.run(async (ctx) => {
      for (let i = 0; i < EARLY_OFFER.places - 1; i += 1) {
        const other = await ctx.db.insert("companies", { name: `Other ${i}`, timezone: "America/Chicago", pausedAgents: [], createdAt: 1 } as never);
        await ctx.db.insert("earlyOffers", { companyId: other, env: "sandbox", state: "claimed", reservedAt: 1, reservedUntil: 1, claimedAt: 1, offerVersion: "v", updatedAt: 1 } as never);
      }
    });
    const a = await fresh(t, "owner-race-a");
    const b = await fresh(t, "owner-race-b");
    const ia = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "operate" });
    const ib = await b.as.mutation(api.billing.startPlanChange, { companyId: b.companyId, plan: "operate" });
    await settle(t);
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId: ia });
    await b.as.mutation(api.billing.confirmIntent, { companyId: b.companyId, intentId: ib });
    await settle(t);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate_early" });
    const second = (await b.as.query(api.billing.intent, { companyId: b.companyId, intentId: ib }))!;
    expect(second).toMatchObject({ stage: "awaiting_confirmation", offer: null });
    expect(second.problem).toMatch(/Nothing was charged/);
    // The full price is shown before it is confirmed, never sent unconfirmed; there is no trial.
    expect(second.trialDays).toBeNull();
    expect(second.preview).toMatchObject({ dueNowCents: 349_00 });
  });
});
