/**
 * What a company really pays: its own invoices first, the plan's price only as a labelled stand-in, and never a guess.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { company, start } from "../../../tests/harness";
import type { Doc, Id } from "../../_generated/dataModel";
import { companyRevenue } from "./revenue";
import { monthRange } from "./costs";

const MONTH = "2026-11";
const { from, to } = monthRange(MONTH);
type Account = Partial<Pick<Doc<"billingAccounts">, "plan" | "autumnPlanId" | "invoices">> & { trialEndsAt?: number };

async function revenueOf(account: Account | null, plan?: "operate" | "expand") {
  const t = start();
  const companyId = (await company(t, "user_revenue", "Revenue Cleaning")).companyId as Id<"companies">;
  return t.run(async (ctx) => {
    if (plan) await ctx.db.patch(companyId, { plan });
    if (account) {
      const { trialEndsAt, ...rest } = account;
      await ctx.db.insert("billingAccounts", { companyId, env: "sandbox", customerId: `company_${companyId}`, plan: "operate", autumnPlanId: "operate", subscription: { pastDue: false, startedAt: from, periodEnd: to, endsAt: null, scheduledPlan: null, scheduledAt: null, trialEndsAt: trialEndsAt ?? null }, credits: null, controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } }, alertsSent: { period: MONTH, percents: [] }, notices: [], invoices: [], syncedAt: from, ...rest });
    }
    return companyRevenue(ctx, companyId, MONTH, to - 1);
  });
}
const invoice = (cents: number, planIds: string[], id = "in_1") => ({ id, status: "paid", cents, currency: "usd", createdAt: from, url: null, planIds });

describe("a company's revenue for a month", () => {
  it("is what was invoiced, not the list price, when the price was discounted", async () => {
    const paid = await revenueOf({ invoices: [invoice(19_900, ["operate"])] });
    expect(paid).toMatchObject({ cents: 19_900, label: "MEASURED" });
    // One invoice over $199 more: the same company at list price would read differently, so the invoice is what decides.
    expect((await revenueOf({ invoices: [invoice(34_900, ["operate"])] })).cents).toBe(34_900);
  });

  it("counts a credit pack once, in the month it was sold", async () => {
    const paid = await revenueOf({ invoices: [invoice(34_900, ["operate"]), invoice(2_500, ["credit_pack_25"], "in_2")] });
    expect(paid).toMatchObject({ planCents: 34_900, creditPackCents: 2_500, cents: 37_400 });
  });

  it("is zero on a trial, and the plan on record stands in, marked estimated, before the first invoice", async () => {
    expect(await revenueOf({ trialEndsAt: to + 86_400_000 })).toMatchObject({ cents: 0, label: "MEASURED" });
    const waiting = await revenueOf({});
    expect(waiting).toMatchObject({ label: "ESTIMATED" });
    expect(waiting.basis).toMatch(/No paid invoice/);
    expect(await revenueOf(null, "operate")).toMatchObject({ label: "ESTIMATED" });
  });

  it("is unknown for a special agreement with no invoice, and with no plan at all", async () => {
    expect(await revenueOf({ autumnPlanId: "enterprise_contract_42" })).toMatchObject({ cents: null, label: "UNKNOWN" });
    expect(await revenueOf(null)).toMatchObject({ cents: null, label: "UNKNOWN" });
  });
});
