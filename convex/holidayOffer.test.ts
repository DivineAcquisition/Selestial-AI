/**
 * @vitest-environment edge-runtime
 *
 * The holiday offer (lib/billing/catalog.ts HOLIDAY_OFFER): until January 31, 2027 the Operate trial is 7 days, a
 * company that can have the early-user price gets it after the trial (the place held through the trial and claimed at
 * the first payment), and Selestial's team is asked to set the company up. Autumn is a stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, staffWith, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { HOLIDAY_OFFER } from "./lib/billing/catalog";
import { RESERVE_MS } from "./lib/billing/earlyOffer";
import { holidayOfferOn } from "./lib/billing/trial";
import { mockEmailOutbox } from "./lib/email/provider";

const DAY = 86_400_000;
/** December 20, 2026: inside the holiday window. */
const HOLIDAY = Date.UTC(2026, 11, 20, 18, 0);
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const offerOf = (t: T, companyId: Id<"companies">) => t.query(internal.earlyOffer.offerOf, { companyId, env: "sandbox" });
const setups = (t: T) => t.run((ctx) => ctx.db.query("teamSetups").collect());
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

async function fresh(t: T, subject: string) {
  const c = await company(t, subject, "Holiday Cleaning");
  billing.seed(c.companyId, { plan: null, cardOnFile: true });
  await sync(t, c.companyId);
  return c;
}

async function buyOperate(t: T, c: Awaited<ReturnType<typeof fresh>>) {
  const intentId = await c.as.mutation(api.billing.startPlanChange, { companyId: c.companyId, plan: "operate" });
  await settle(t);
  const intent = (await c.as.query(api.billing.intent, { companyId: c.companyId, intentId }))!;
  await c.as.mutation(api.billing.confirmIntent, { companyId: c.companyId, intentId });
  await settle(t);
  return intent;
}

describe("the holiday offer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(HOLIDAY);
    process.env.OPERATE_TRIAL = "on";
    process.env.EMAIL_PROVIDER = "mock";
    mockEmailOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["OPERATE_TRIAL", "HOLIDAY_OFFER", "EMAIL_PROVIDER"]) delete process.env[name];
  });

  it("runs until January 31, 2027 at 11:59 PM Central, unless switched off", () => {
    expect(new Date(HOLIDAY_OFFER.endsAt).toISOString()).toBe("2027-02-01T06:00:00.000Z");
    expect(holidayOfferOn(HOLIDAY_OFFER.endsAt - 1, {})).toBe(true);
    expect(holidayOfferOn(HOLIDAY_OFFER.endsAt, {})).toBe(false);
    expect(holidayOfferOn(HOLIDAY, { HOLIDAY_OFFER: "off" })).toBe(false);
  });

  it("gives 7 free days, then the early-user price: the place is held through the trial and claimed at the first payment", async () => {
    const t = start();
    await staffWith(t, { subject: "staff-1", email: "staff-1@example.com", name: "Ops" }, []);
    const a = await fresh(t, "owner-holiday");
    const usage = await a.as.query(api.billing.planAndUsage, { companyId: a.companyId });
    expect(usage).toMatchObject({ operateTrialDays: 7, holidayOffer: { endsAt: HOLIDAY_OFFER.endsAt, teamSetup: true } });

    const intent = await buyOperate(t, a);
    expect(intent).toMatchObject({ offer: "early", trialDays: 7, promo: HOLIDAY_OFFER.id });
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate_early", free_trial: { duration_length: 7 } });

    // In the trial: nothing paid, the place held (counted as used) until the trial ends, not claimed.
    const held = (await offerOf(t, a.companyId))!;
    const trialEndsAt = held.trialEndsAt!;
    expect(held.state).toBe("reserved");
    expect(Math.abs(trialEndsAt - (HOLIDAY + 7 * DAY))).toBeLessThan(60_000);
    expect(held.reservedUntil).toBe(trialEndsAt + RESERVE_MS);
    expect(await a.as.query(api.earlyOffer.mine, { companyId: a.companyId })).toMatchObject({ kind: "trial", startsAt: trialEndsAt, monthlyCents: 199_00, fullCents: 299_00, months: 12 });
    const company = (await t.run((ctx) => ctx.db.get(a.companyId)))!;
    expect(company.agentBonuses ?? []).toHaveLength(0);

    // Selestial's team is asked to set the company up, once, and staff are emailed.
    const [setup] = await setups(t);
    expect(setup).toMatchObject({ companyId: a.companyId, promo: HOLIDAY_OFFER.id, state: "waiting" });
    expect(setup.staffToldAt).toBeGreaterThan(0);
    expect(mockEmailOutbox.filter((mail) => mail.to === "staff-1@example.com" && /Set up Holiday Cleaning/.test(mail.subject))).toHaveLength(1);
    expect((await a.as.query(api.billing.planAndUsage, { companyId: a.companyId })).teamSetup).toEqual({ state: "waiting" });
    await sync(t, a.companyId);
    await settle(t);
    expect(await setups(t)).toHaveLength(1);

    // The trial ends and Autumn bills the first $199: the place is claimed, and the 12 months count from there.
    vi.setSystemTime(trialEndsAt + 60_000);
    await sync(t, a.companyId);
    const claimed = (await offerOf(t, a.companyId))!;
    expect(claimed).toMatchObject({ state: "claimed" });
    expect(claimed.startedAt).toBeGreaterThanOrEqual(trialEndsAt);
    expect(Math.abs(claimed.offerEndsAt! - Date.UTC(2027, 11, 27, 18, 0))).toBeLessThan(60_000);
  });

  it("gives the place back when the trial ends without a payment", async () => {
    const t = start();
    const a = await fresh(t, "owner-cancelled");
    await buyOperate(t, a);
    expect((await offerOf(t, a.companyId))!.state).toBe("reserved");
    billing.seed(a.companyId, { plan: null });
    await sync(t, a.companyId);
    expect((await offerOf(t, a.companyId))!).toMatchObject({ state: "released", releasedBy: "system" });
  });

  it("gives a company that can't have the early-user price 7 free days of Operate, and the team setup", async () => {
    delete process.env.EARLY_OFFER;
    const t = start();
    const a = await fresh(t, "owner-no-early");
    const intent = await buyOperate(t, a);
    expect(intent).toMatchObject({ offer: null, trialDays: 7, promo: HOLIDAY_OFFER.id });
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate", free_trial: { duration_length: 7 } });
    expect(await offerOf(t, a.companyId)).toBeNull();
    expect(await setups(t)).toHaveLength(1);
  });

  it("is over after January 31: the trial is 14 days again and the early-user price comes without one", async () => {
    vi.setSystemTime(HOLIDAY_OFFER.endsAt + DAY);
    const t = start();
    const a = await fresh(t, "owner-after");
    // The company could have the 14-day trial, but the purchase it would make is the early-user price, which has
    // none: the plan card is told no trial (it used to be told 14 days, a trial the purchase did not include).
    expect(await a.as.query(api.billing.planAndUsage, { companyId: a.companyId })).toMatchObject({ operateTrialDays: null, holidayOffer: null, operateOffer: { offer: "early", trialDays: null, eligibility: { early: true, trialDays: 14 } } });
    const intent = await buyOperate(t, a);
    expect(intent).toMatchObject({ offer: "early", trialDays: null, promo: null });
    expect(attaches()[0].body).not.toHaveProperty("free_trial");
    expect(await setups(t)).toHaveLength(0);
  });

  it("lets staff mark a setup done, or not needed with a reason", async () => {
    const t = start();
    await staffWith(t, { subject: "staff-2", email: "staff-2@example.com", name: "Ops" }, []);
    const staff = t.withIdentity(person("staff-2"));
    const a = await fresh(t, "owner-done");
    await buyOperate(t, a);
    const [row] = (await staff.query(api.teamSetup.list, {})).rows;
    expect(row).toMatchObject({ company: "Holiday Cleaning", state: "waiting", staffTold: true });
    await expect(staff.mutation(api.teamSetup.finish, { setupId: row.id, outcome: "not_needed" })).rejects.toThrow(/Say why/);
    await staff.mutation(api.teamSetup.finish, { setupId: row.id, outcome: "done" });
    expect((await staff.query(api.teamSetup.list, {})).rows[0]).toMatchObject({ state: "done" });
    await expect(a.as.query(api.teamSetup.list, {})).rejects.toThrow();
  });
});
