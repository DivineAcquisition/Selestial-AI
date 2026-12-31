/**
 * @vitest-environment edge-runtime
 *
 * The early-user price rose from $199 to $249 on December 30, 2026. A company that bought it before keeps $199 for its
 * 12 months: it is told, counted and moved to the full price at what it pays, never at the price on sale now. And a
 * purchase reviewed at $199 is never sent at $249: it is shown again first. Autumn is a stand-in (tests/fakeAutumn.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AUTUMN, EARLY_OFFER, earlyCentsOf, isEarlyAutumnPlan, monthlyCentsOf, planIdFromAutumn } from "./lib/billing/catalog";
import { planArrived, targetPlanOf } from "./lib/billing/hosted";
import { recurringMonthlyCents } from "./lib/growth/revenue";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 30, 18, 0);
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

describe("the early-user price after it rose", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    delete process.env.FREE_TRIAL;
  });
  afterEach(() => vi.useRealTimers());

  it("reads both plans as the early-user price of Operate, each at its own amount", () => {
    expect(AUTUMN.earlyPlan).toBe("operate_early_249");
    expect(EARLY_OFFER.monthlyCents).toBe(249_00);
    for (const [plan, cents] of [["operate_early_249", 249_00], ["operate_early", 199_00]] as const) {
      expect(isEarlyAutumnPlan(plan)).toBe(true);
      expect(planIdFromAutumn(plan)).toBe("operate");
      expect([earlyCentsOf(plan), monthlyCentsOf(plan), recurringMonthlyCents(plan)]).toEqual([cents, cents, cents]);
    }
    for (const other of ["operate", "operate_founding_partner", "constructor", null, undefined]) expect(isEarlyAutumnPlan(other)).toBe(false);
  });

  it("keeps a company that bought it at $199 on $199: through its trial, its year, its notice and its move", async () => {
    const t = start();
    const a = await company(t, "owner-before", "Before Cleaning");
    const ends = NOW + 3 * DAY;
    billing.seed(a.companyId, { plan: "operate_early", cardOnFile: true, startedAt: NOW - 4 * DAY, trialEndsAt: ends, periodEnd: ends });
    await sync(t, a.companyId);
    expect(await a.as.query(api.earlyOffer.mine, { companyId: a.companyId })).toMatchObject({ kind: "trial", startsAt: ends, monthlyCents: 199_00 });
    expect((await a.as.query(api.founding.mine, { companyId: a.companyId })).step).toMatchObject({ kind: "trial", monthlyCents: 199_00 });

    // The trial ends and Autumn takes the first $199.
    vi.setSystemTime(ends + 2 * HOUR);
    const customer = billing.customerFor(`company_${a.companyId}`);
    Object.assign(customer, { trialEndsAt: null, periodEnd: ends + 30 * DAY });
    customer.invoices.push({ id: "inv_first", plan_ids: ["operate_early"], status: "paid", total: 199, currency: "usd", created_at: ends, hosted_invoice_url: null });
    await sync(t, a.companyId);
    const row = (await t.query(internal.earlyOffer.offerOf, { companyId: a.companyId, env: "sandbox" }))!;
    expect(row).toMatchObject({ state: "claimed", offerEndsAt: expect.any(Number) });
    expect(await a.as.query(api.earlyOffer.mine, { companyId: a.companyId })).toMatchObject({ kind: "active", monthlyCents: 199_00, fullCents: 299_00 });

    // Month 12: the notice names $199, and the move to Operate is asked for at the end of the period.
    vi.setSystemTime(row.offerEndsAt! - 10 * DAY);
    customer.periodEnd = row.offerEndsAt!;
    await sync(t, a.companyId);
    await t.mutation(internal.earlyOffer.sweep, {});
    await settle(t);
    const view = await a.as.query(api.billing.planAndUsage, { companyId: a.companyId });
    const notice = view.connected ? view.account?.notices.find((n) => n.kind === "price_change")?.text : undefined;
    expect(notice).toMatch(/^Your early-user price of \$199 a month ends on /);
    expect(attaches().at(-1)?.body).toMatchObject({ plan_id: "operate", plan_schedule: "end_of_cycle" });
  });

  it("shows a purchase reviewed at $199 again at $249 before anything is sent", async () => {
    const t = start();
    const a = await company(t, "owner-between", "Between Cleaning");
    billing.seed(a.companyId, { plan: null, cardOnFile: true });
    await sync(t, a.companyId);
    const intentId = await a.as.mutation(api.billing.startPlanChange, { companyId: a.companyId, plan: "operate" });
    await settle(t);
    // As a purchase looked when it was reviewed before the change: no plan kept with it.
    await t.run((ctx) => ctx.db.patch(intentId, { offerPlanId: undefined }));
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId });
    await settle(t);
    expect(attaches()).toHaveLength(0);
    const shown = (await a.as.query(api.billing.intent, { companyId: a.companyId, intentId }))!;
    expect(shown).toMatchObject({ stage: "awaiting_confirmation", offer: "early", terms: { firstMonthlyCents: 249_00 } });
    expect(shown.problem).toMatch(/the early-user price is now \$249 a month for 12 paid months, then \$299\. Nothing was charged/);
    await a.as.mutation(api.billing.confirmIntent, { companyId: a.companyId, intentId });
    await settle(t);
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["operate_early_249"]);
  });

  it("still recognises a $199 purchase that was already on its payment page", () => {
    const before = { kind: "plan_change", planId: "operate", offer: "early" };
    expect(targetPlanOf(before)).toBe("operate_early");
    expect(planArrived(targetPlanOf(before), { autumnPlanId: "operate_early" })).toBe(true);
    expect(targetPlanOf({ ...before, offerPlanId: "operate_early_249" })).toBe("operate_early_249");
  });
});
