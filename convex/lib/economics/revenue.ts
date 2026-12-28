/**
 * What a company really pays for a month, from billing's own invoices, for every margin that is about one company.
 *
 * Basis, written with each figure:
 *  - Plan: each paid plan invoice is spread evenly over the month it pays for, after the discounts already on it and the
 *    refunds recorded against it (lib/impact/spending.ts). A discounted, early or special price is what was invoiced.
 *  - Credit packs: counted once, in the month they were sold. Spending those credits later adds no revenue.
 *  - Never counted: messaging top-ups (their own balance and costs), money for ads, and a balance not yet spent.
 *  - Sales tax isn't listed apart on billing's copy of an invoice, so an invoice with tax reads a little high. Said so.
 *
 * With no invoice to read, the price of the plan billing has on record stands in and is labelled ESTIMATED. A free plan or
 * a trial is zero: a subsidy, not a margin. With neither, it is unknown.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { accountFor, billingState } from "../billing/access";
import { monthlyCentsOf, PLANS } from "../billing/catalog";
import { reconcile } from "../impact/spending";
import { monthRange } from "./costs";

export type Revenue = { cents: number | null; planCents: number | null; creditPackCents: number; label: "MEASURED" | "ESTIMATED" | "UNKNOWN"; basis: string };

/** The catalog's price for a plan, the last resort. */
export const listPriceCents = (company: Pick<Doc<"companies">, "plan"> | null): number | null => (company?.plan && company.plan in PLANS ? PLANS[company.plan as keyof typeof PLANS].monthlyCents : null);

export async function companyRevenue(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, month: string, now: number): Promise<Revenue> {
  const company = await ctx.db.get(companyId);
  const state = billingState();
  const account = state.connected ? await accountFor(ctx, companyId, state.env) : null;
  const { from, to } = monthRange(month);
  if (account) {
    const topUps = (await ctx.db.query("messagingTopUps").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(200)).filter((row) => row.env === account.env);
    const offers = (await ctx.db.query("retentionOffers").withIndex("by_company_accepted", (q) => q.eq("companyId", companyId)).order("desc").take(50)).filter((row) => row.env === account.env);
    const spending = reconcile({ connected: true, account, topUps: topUps.map((row) => ({ invoiceId: row.invoiceId, cents: row.cents, amount: row.amount, status: row.status, clawedBack: row.clawedBack, updatedAt: row.updatedAt })), charges: [], chargesTruncated: false, retention: offers.flatMap((row) => row.invoices.map((invoice) => ({ invoiceId: invoice.invoiceId, discountCents: invoice.discountCents, refundedCents: invoice.refundedCents, at: invoice.at }))), from, to });
    const paidPlan = account.invoices.some((row) => row.status === "paid" && (row.planIds ?? []).length > 0);
    if (spending.available && paidPlan && (spending.attributed.planCents > 0 || spending.payments.creditTopUpCents > 0)) {
      const creditPackCents = spending.payments.creditTopUpCents;
      return { cents: spending.attributed.planCents + creditPackCents, planCents: spending.attributed.planCents, creditPackCents, label: "MEASURED", basis: "Paid plan invoices spread over the month they pay for, less refunds, plus credit packs in the month they were sold. Includes sales tax where it was charged." };
    }
    if ((account.subscription.trialEndsAt ?? 0) > now) return { cents: 0, planCents: 0, creditPackCents: 0, label: "MEASURED", basis: "On a free trial, so nothing is paid yet." };
    const price = monthlyCentsOf(account.autumnPlanId);
    if (account.plan && price !== null) return { cents: price, planCents: price, creditPackCents: 0, label: price === 0 ? "MEASURED" : "ESTIMATED", basis: price === 0 ? "A free plan, so nothing is paid." : "No paid invoice for this month yet: the price of the plan on record." };
    // A contract's price isn't in the catalog, so nothing defensible can stand in for it.
    if (account.plan) return { cents: null, planCents: null, creditPackCents: 0, label: "UNKNOWN", basis: "A special agreement with no paid invoice for this month." };
  }
  const list = listPriceCents(company);
  return list === null ? { cents: null, planCents: null, creditPackCents: 0, label: "UNKNOWN", basis: "No plan on record." } : { cents: list, planCents: list, creditPackCents: 0, label: "ESTIMATED", basis: "Billing hasn't been read for this company: the plan's list price." };
}
