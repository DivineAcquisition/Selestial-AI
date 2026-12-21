/**
 * @vitest-environment edge-runtime
 *
 * The holiday offer (lib/billing/catalog.ts HOLIDAY_OFFER) ended on December 18, 2026, with the Operate trial it was
 * built on (the Owner's decision: no free trial on any plan, lib/billing/trial.ts). Inside its old window, with its old
 * switches on, an Operate purchase is the early-user price charged today: no trial, no promotion, no team setup. A team
 * setup opened before then can still be finished by staff. Autumn is a stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, staffWith, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { HOLIDAY_OFFER } from "./lib/billing/catalog";
import { holidayOfferOn, operateTrialOn } from "./lib/billing/trial";

/** December 20, 2026: inside the old holiday window. */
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

describe("the holiday offer, ended", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(HOLIDAY);
    process.env.OPERATE_TRIAL = "on";
    process.env.HOLIDAY_OFFER = "on";
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["OPERATE_TRIAL", "HOLIDAY_OFFER"]) delete process.env[name];
  });

  it("is off on every date, whatever the old switches say", () => {
    expect(holidayOfferOn(HOLIDAY, { HOLIDAY_OFFER: "on", OPERATE_TRIAL: "on" })).toBe(false);
    expect(holidayOfferOn(HOLIDAY_OFFER.endsAt - 1, {})).toBe(false);
    expect(operateTrialOn({ OPERATE_TRIAL: "on" })).toBe(false);
  });

  it("sells Operate in the old window at the early-user price charged today: no trial, no promotion, no team setup", async () => {
    const t = start();
    const a = await fresh(t, "owner-holiday");
    expect(await a.as.query(api.billing.planAndUsage, { companyId: a.companyId })).toMatchObject({ operateTrialDays: null, holidayOffer: null, operateOffer: { offer: "early", trialDays: null, promo: null, teamSetup: false } });
    expect((await t.query(api.founding.status, {})).holiday).toBeNull();
    const intentId = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "operate" });
    await settle(t);
    expect(await a.as.query(api.billing.intent, { companyId: a.companyId, intentId })).toMatchObject({ offer: "early", trialDays: null, promo: null, preview: { dueNowCents: 199_00 } });
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId });
    await settle(t);
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "operate_early" });
    expect(attaches()[0].body).not.toHaveProperty("free_trial");
    // Paid today, so the place is claimed today, not held through a trial.
    expect((await offerOf(t, a.companyId))!.state).toBe("claimed");
    expect(await setups(t)).toHaveLength(0);
  });

  it("lets staff finish a team setup opened before the offer ended", async () => {
    const t = start();
    await staffWith(t, { subject: "staff-2", email: "staff-2@example.com", name: "Ops" }, []);
    const staff = t.withIdentity(person("staff-2"));
    const a = await fresh(t, "owner-done");
    await t.run((ctx) => ctx.db.insert("teamSetups", { companyId: a.companyId, env: "sandbox", promo: HOLIDAY_OFFER.id, state: "waiting", requestedAt: HOLIDAY, staffToldAt: HOLIDAY, updatedAt: HOLIDAY }));
    const [row] = (await staff.query(api.teamSetup.list, {})).rows;
    expect(row).toMatchObject({ company: "Holiday Cleaning", state: "waiting", staffTold: true });
    await expect(staff.mutation(api.teamSetup.finish, { setupId: row.id, outcome: "not_needed" })).rejects.toThrow(/Say why/);
    await staff.mutation(api.teamSetup.finish, { setupId: row.id, outcome: "done" });
    expect((await staff.query(api.teamSetup.list, {})).rows[0]).toMatchObject({ state: "done" });
    await expect(a.as.query(api.teamSetup.list, {})).rejects.toThrow();
  });
});
