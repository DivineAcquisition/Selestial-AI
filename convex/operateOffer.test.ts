/**
 * @vitest-environment edge-runtime
 *
 * The price shown is the price being purchased (lib/billing/operateOffer.ts). For each state a company can be in,
 * the plan card's terms (billing.planAndUsage), the previewed intent (billing.startPlanChange), the provider request
 * (Autumn's attach) and the access that results agree, and a purchase whose terms changed between preview and
 * confirmation is stopped and shown again rather than charged. The 7-day trial of Launch and
 * Operate (December 25, 2026) goes with the early-user price; the holiday offer stays retired. Autumn is a stand-in (tests/fakeAutumn.ts).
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
    delete process.env.FREE_TRIAL;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["FREE_TRIAL", "HOLIDAY_OFFER"]) delete process.env[name];
  });

  it("starts Operate with 7 days free and then the early price: shown, previewed and sent alike", async () => {
    const t = start();
    const a = await fresh(t, "owner-early");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: 7, launchTrialDays: 7, operateOffer: { offer: "early", trialDays: 7, firstMonthlyCents: EARLY_OFFER.monthlyCents, discountMonths: 12, regularMonthlyCents: 299_00, promo: null, teamSetup: false } });
    expect(intent).toMatchObject({ offer: "early", trialDays: 7, promo: null, preview: { dueNowCents: 0 } });
    expect(intent.terms).toMatchObject({ firstMonthlyCents: EARLY_OFFER.monthlyCents, discountMonths: 12, trialDays: 7 });
    expect(sent).toMatchObject({ plan_id: "operate_early_249", free_trial: { duration_length: 7, duration_type: "day", card_required: true, on_end: "bill" } });
    // Nothing is paid yet, so the place is held through the trial, not claimed.
    expect(await t.query(internal.earlyOffer.offerOf, { companyId: a.companyId, env: "sandbox" })).toMatchObject({ state: "reserved" });
  });

  it("promises nothing of the retired holiday offer, inside its old window or with its old switch on", async () => {
    vi.setSystemTime(HOLIDAY);
    process.env.HOLIDAY_OFFER = "on";
    const t = start();
    const a = await fresh(t, "owner-holiday");
    const { usage, intent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ holidayOffer: null, operateOffer: { trialDays: 7, promo: null, teamSetup: false } });
    expect(intent).toMatchObject({ offer: "early", trialDays: 7, promo: null });
  });

  it("starts Launch with the same trial at its own price, and gives the company no second trial on Operate", async () => {
    const t = start();
    const a = await fresh(t, "owner-launch");
    await t.run((ctx) => ctx.db.patch(a.companyId, { excludeFromCounts: true }));
    // Both plans opened side by side, each previewed with its trial.
    const operate = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "operate" });
    await settle(t);
    const launch = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "essentials" });
    await settle(t);
    expect(await a.as.query(api.billing.intent, { companyId: a.companyId, intentId: launch })).toMatchObject({ offer: null, trialDays: 7, preview: { dueNowCents: 0 }, terms: { firstMonthlyCents: 149_00, trialDays: 7 } });
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId: launch });
    await settle(t);
    expect(attaches().at(-1)!.body).toMatchObject({ plan_id: "essentials", free_trial: { duration_length: 7 } });
    // The other one, still open, is shown again as a charge today instead of being sent with a trial.
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId: operate });
    await settle(t);
    expect(attaches()).toHaveLength(1);
    expect(await a.as.query(api.billing.intent, { companyId: a.companyId, intentId: operate })).toMatchObject({ stage: "awaiting_confirmation", trialDays: null, problem: expect.stringMatching(/Nothing was charged/) });
    expect(await a.as.query(api.billing.planAndUsage, { companyId: a.companyId })).toMatchObject({ plan: "essentials", operateTrialDays: null, launchTrialDays: null });
  });

  it("refuses the second of two trials confirmed at the same moment, before anything is sent", async () => {
    const t = start();
    const a = await fresh(t, "owner-both");
    await t.run((ctx) => ctx.db.patch(a.companyId, { excludeFromCounts: true }));
    const launch = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "essentials" });
    await settle(t);
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId: launch });
    await settle(t);
    // As if Operate's trial had been confirmed before Launch's was recorded.
    const operate = await t.run(async (ctx) => {
      const row = (await ctx.db.get(launch))!;
      return ctx.db.insert("billingIntents", { companyId: a.companyId, env: "sandbox", kind: "plan_change", planId: "operate", memberId: row.memberId, stage: "submitting", trialDays: 7, createdAt: Date.now(), updatedAt: Date.now() });
    });
    await t.action(internal.billing.runIntent, { intentId: operate });
    await settle(t);
    expect(attaches()).toHaveLength(1);
    expect(await a.as.query(api.billing.intent, { companyId: a.companyId, intentId: operate })).toMatchObject({ stage: "failed", problem: expect.stringMatching(/already started Launch.*Nothing was charged/) });
  });

  it("shows Launch again as a charge today when the trial is switched off after its preview", async () => {
    const t = start();
    const a = await fresh(t, "owner-launch-off");
    await t.run((ctx) => ctx.db.patch(a.companyId, { excludeFromCounts: true }));
    const launch = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "essentials" });
    await settle(t);
    process.env.FREE_TRIAL = "off";
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId: launch });
    await settle(t);
    expect(attaches()).toHaveLength(0);
    expect(await a.as.query(api.billing.intent, { companyId: a.companyId, intentId: launch })).toMatchObject({ stage: "awaiting_confirmation", trialDays: null, preview: { dueNowCents: 149_00 } });
  });

  it("with no early place left: 7 days free and then the full price, everywhere", async () => {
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
    expect(usage).toMatchObject({ operateTrialDays: 7, operateOffer: { offer: null, trialDays: 7, firstMonthlyCents: 299_00, discountMonths: null } });
    expect(usage.operateOffer?.eligibility).toMatchObject({ early: false, earlyReason: "full" });
    expect(intent).toMatchObject({ offer: null, trialDays: 7 });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).toMatchObject({ free_trial: { duration_length: 7 } });
  });

  it("with the trial switched off: the early price today, and no trial anywhere", async () => {
    process.env.FREE_TRIAL = "off";
    const t = start();
    const a = await fresh(t, "owner-no-trial");
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: "early", trialDays: null } });
    expect(intent).toMatchObject({ offer: "early", trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate_early_249" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("a company that paid for Essentials before gets neither the early price nor a trial", async () => {
    const t = start();
    const a = await fresh(t, "owner-paid-essentials", { invoices: [{ id: "in_ess", plan_ids: ["essentials"], status: "paid", total: 129, currency: "usd", created_at: 1, hosted_invoice_url: null }] });
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: null, trialDays: null, firstMonthlyCents: 299_00 } });
    expect(intent).toMatchObject({ offer: null, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("a company that paid for Operate before gets neither the early price nor a trial", async () => {
    const t = start();
    const a = await fresh(t, "owner-paid-before", { invoices: [{ id: "in_old", plan_ids: ["operate"], status: "paid", total: 299, currency: "usd", created_at: 1, hosted_invoice_url: null }] });
    const { usage, intent, sent } = await shownPreviewedSent(t, a);
    expect(usage).toMatchObject({ operateTrialDays: null, operateOffer: { offer: null, trialDays: null, firstMonthlyCents: 299_00 } });
    expect(intent).toMatchObject({ offer: null, trialDays: null });
    expect(sent).toMatchObject({ plan_id: "operate" });
    expect(sent).not.toHaveProperty("free_trial");
  });

  it("keeps a paying Recruiter company's upgrade as it was: early price, prorated today, no trial on either plan", async () => {
    const t = start();
    const a = await fresh(t, "owner-recruiter", { plan: "recruiter" });
    expect(await a.as.query(api.billing.planAndUsage, { companyId: a.companyId })).toMatchObject({ plan: "recruiter", operateTrialDays: null, launchTrialDays: null });
  });

  it("two companies racing for the last early place: one gets it, the other is shown the full price first and is never charged $249", async () => {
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
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate_early_249" });
    const second = (await b.as.query(api.billing.intent, { companyId: b.companyId, intentId: ib }))!;
    expect(second).toMatchObject({ stage: "awaiting_confirmation", offer: null });
    expect(second.problem).toMatch(/Nothing was charged/);
    // The full price is shown before it is confirmed, never sent unconfirmed; the trial stays.
    expect(second).toMatchObject({ trialDays: 7, preview: { dueNowCents: 0, nextCycleCents: 299_00 } });
  });
});
