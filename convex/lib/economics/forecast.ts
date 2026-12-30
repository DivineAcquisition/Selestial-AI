/**
 * What a new customer is worth over 36 months, month by month (docs/economics/12-delivery-margin.md). A forecast from stated
 * assumptions: it never stands in for what companies did, which convex/platformEconomics.ts reads from records.
 */
import { feesUsd, supportUsd, USAGE_USD, type Fees } from "./delivery";

export const HORIZON_MONTHS = 36;
export const CHURNS = [0.03, 0.05, 0.08] as const;
/** The share of customers assumed to leave in the month a lower starting price ends, on top of the month's churn. ASSUMED, and shown with and without. */
export const STEP_UP_LOSS = 0.15;
/** Goals. A goal is what a number is compared with, never a number itself. */
export const GOALS = { paybackMonths: 3, ltvToCac: 5, monthlyChurn: 0.03, trialConversion: 0.25, netRevenueRetention: 1 } as const;

export type PricePath = { startUsd: number; startMonths?: number; thenUsd?: number; /** One-off cost of winning the customer over: migration help. */ setupUsd?: number };
export const priceIn = (path: PricePath, month: number): number => (path.startMonths !== undefined && month > path.startMonths ? path.thenUsd! : path.startUsd);

export type ForecastMonth = { month: number; priceUsd: number; surviving: number; revenueUsd: number; contributionUsd: number; totalUsd: number };

/**
 * One customer who signs up in month 1. Everyone pays the first month; churn is taken before each later payment, and the
 * price rise takes its extra share in the month it happens. Contribution leaves shared bills out: one more customer doesn't
 * raise them.
 */
export function forecast(input: { path: PricePath; aiUsd: number; offerId: string; churn: number; stepUpLoss?: number; months?: number; fees?: Fees }): { months: ForecastMonth[]; revenueUsd: number; contributionUsd: number } {
  const months: ForecastMonth[] = [];
  let surviving = 1;
  let totalUsd = -(input.path.setupUsd ?? 0);
  let revenueUsd = 0;
  const support = supportUsd(input.offerId).value;
  for (let month = 1; month <= (input.months ?? HORIZON_MONTHS); month += 1) {
    const priceUsd = priceIn(input.path, month);
    if (month > 1) surviving *= 1 - input.churn;
    if (month > 1 && priceUsd > priceIn(input.path, month - 1)) surviving *= 1 - (input.stepUpLoss ?? 0);
    const revenue = surviving * priceUsd;
    const contribution = surviving * (priceUsd - feesUsd(priceUsd, 1, input.fees) - support - USAGE_USD - input.aiUsd);
    revenueUsd += revenue;
    totalUsd += contribution;
    months.push({ month, priceUsd, surviving, revenueUsd: revenue, contributionUsd: contribution, totalUsd });
  }
  return { months, revenueUsd, contributionUsd: totalUsd };
}

/** The most that can be spent to win a customer and still meet both goals: five times back, and paid back inside three months. */
export function mostCacUsd(result: { months: ForecastMonth[]; contributionUsd: number }): { byLtv: number; byPayback: number; usd: number } {
  const byLtv = Math.max(0, result.contributionUsd / GOALS.ltvToCac);
  const byPayback = Math.max(0, result.months[GOALS.paybackMonths - 1]?.totalUsd ?? 0);
  return { byLtv, byPayback, usd: Math.min(byLtv, byPayback) };
}

/** Months until a customer has paid back what it cost to win them, or null within the horizon. */
export function paybackMonths(result: { months: ForecastMonth[] }, cacUsd: number): number | null {
  return result.months.find((row) => row.totalUsd >= cacUsd)?.month ?? null;
}
