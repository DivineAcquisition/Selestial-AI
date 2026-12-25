/**
 * Sales objective: "add $X in net recurring monthly revenue within N days" (or "reach $X a month"). The measure is
 * the company's scheduled recurring service value per month, read from its recurring plans: each active plan's
 * price in force today, times its visits per year, divided by twelve, in whole cents. It is labelled for what it
 * is. It is not collected cash, and it is not a forecast from the pipeline.
 *
 *   - A paused plan counts nothing while it is paused, and its value comes back when it resumes.
 *   - A plan that ended counts nothing. A confirmed plan counts from the day it's booked, even if its first visit is
 *     later: signing a recurring customer is the growth asked for, and a plan cancelled before it starts comes back
 *     off at the next check. A plan still waiting to be confirmed counts nothing.
 *   - A price change waiting for the Owner is never used; the version in force today is.
 *   - "Add": net change against the baseline read at the start, per plan, so a lost or shrunk plan subtracts. Adding
 *     $5,000 and losing $1,000 is $4,000. "Reach": the total now.
 *
 * Evidence is one row per plan whose value moved since the start (new, grew, shrank, paused or ended), with the
 * signed change. A sent or accepted quote is never counted: only a recurring plan with a price in force is.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { todayIn, versionFor, versionsOf } from "../sales/plans";

export const SALES_KIND = "sales.net_recurring";
export const SALES_METRIC = { key: "recurring_monthly_value", version: "recurring-monthly-2026-12-14", unit: "cents" } as const;
/** Sales' part: follow up open quotes and inquiries, answer with approved prices, and confirm the times customers choose. */
export const SALES_ACTIONS = ["sales.follow_up", "sales.reply_and_quote", "sales.confirm_booking"] as const;
export const SALES_DISCOUNT_ACTION = "sales.discount_in_band";
export const SALES_WITH_YOU = ["Prices outside your published rates and any discount beyond your rules.", "Taking on work your team can't staff."];

type Ctx = QueryCtx | MutationCtx;
type Cadence = Doc<"recurringPlanVersions">["cadence"];

/** Visits a cadence makes in a year. Whole numbers, so the monthly value is one rounding of an exact product. */
export function visitsPerYear(cadence: Cadence): number {
  switch (cadence.kind) {
    case "weekly":
      return 52 * Math.max(1, new Set(cadence.weekdays).size);
    case "every_2_weeks":
      return 26;
    case "every_4_weeks":
      return 13;
    case "monthly":
      return 12;
    case "twice_monthly":
      return 12 * Math.max(1, new Set(cadence.days).size);
  }
}

/** One visit's price as a monthly amount, in whole cents. */
export function monthlyCents(visitPriceCents: number, cadence: Cadence): number {
  if (!Number.isFinite(visitPriceCents) || visitPriceCents <= 0) return 0;
  return Math.round((Math.round(visitPriceCents) * visitsPerYear(cadence)) / 12);
}

export type PlanValue = { planId: Id<"recurringPlans">; customerId: Id<"customers">; cents: number; why: "active" | "paused" | "ended" | "not_started" | "no_price" };

function pausedOn(plan: Doc<"recurringPlans">, date: string): boolean {
  if (plan.status === "paused") return true;
  if (!plan.pause) return false;
  return plan.pause.from <= date && (plan.pause.until === undefined || plan.pause.until >= date);
}

/** What one plan is worth a month today, and why, from its own record. */
export async function planValue(ctx: Ctx, plan: Doc<"recurringPlans">, date: string): Promise<PlanValue> {
  const base = { planId: plan._id, customerId: plan.customerId };
  if (plan.status === "ended" || (plan.endDate !== undefined && plan.endDate < date)) return { ...base, cents: 0, why: "ended" };
  if (plan.status === "pending") return { ...base, cents: 0, why: "not_started" };
  if (pausedOn(plan, date)) return { ...base, cents: 0, why: "paused" };
  // The price in force today, or the first one for a plan that starts later.
  const versions = await versionsOf(ctx, plan._id);
  const version = versionFor(versions, date) ?? versions[0] ?? null;
  if (!version) return { ...base, cents: 0, why: "no_price" };
  return { ...base, cents: monthlyCents(version.visitPriceCents, version.cadence), why: "active" };
}

const STATUSES = ["active", "paused", "ended", "pending"] as const;
/** Plans read at most, per status; a company with more is read in part and the objective says so. */
export const READ_CAP = 2000;

/**
 * Every plan's monthly value today. `partial` when the company has more plans than one read covers. With `zips`, only
 * plans whose property is in those ZIP codes count (an objective for one area, the Owner's confirmed list).
 */
export async function recurringValues(ctx: Ctx, company: Doc<"companies">, now: number, zips?: readonly string[]): Promise<{ values: PlanValue[]; total: number; partial: boolean }> {
  const date = todayIn(company.timezone, now);
  const values: PlanValue[] = [];
  let partial = false;
  const area = zips?.length ? new Set(zips) : null;
  const inArea = new Map<string, boolean>();
  const counts = async (plan: Doc<"recurringPlans">): Promise<boolean> => {
    if (!area) return true;
    const key = plan.propertyId as string;
    if (!inArea.has(key)) {
      const property = await ctx.db.get(plan.propertyId);
      inArea.set(key, Boolean(property && property.companyId === company._id && area.has(property.address.postalCode.trim().slice(0, 5))));
    }
    return inArea.get(key)!;
  };
  for (const status of STATUSES) {
    const plans = await ctx.db
      .query("recurringPlans")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
      .take(READ_CAP + 1);
    if (plans.length > READ_CAP) partial = true;
    for (const plan of plans.slice(0, READ_CAP)) if (await counts(plan)) values.push(await planValue(ctx, plan, date));
  }
  return { values, total: values.reduce((sum, row) => sum + row.cents, 0), partial };
}

/** The baseline as kept on the objective: each plan's value at the start, as "planId:cents". */
export function encodeBaseline(values: PlanValue[]): string[] {
  return values.filter((row) => row.cents > 0).map((row) => `${row.planId}:${row.cents}`);
}
export function decodeBaseline(ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of ids) {
    const at = id.lastIndexOf(":");
    if (at > 0) out.set(id.slice(0, at), Number(id.slice(at + 1)) || 0);
  }
  return out;
}

export type Movement = { planId: Id<"recurringPlans">; customerId: Id<"customers">; before: number; after: number; delta: number; words: string };

/** How each plan moved against the baseline, the net change, and the total now. Pure. */
export function movements(values: PlanValue[], baseline: Map<string, number>, money: (cents: number) => string): { moves: Movement[]; net: number; total: number } {
  const moves: Movement[] = [];
  const seen = new Set<string>();
  for (const row of values) {
    seen.add(row.planId);
    const before = baseline.get(row.planId) ?? 0;
    const after = row.cents;
    if (before === after) continue;
    const words =
      before === 0
        ? `New recurring service: ${money(after)} a month.`
        : after === 0
          ? row.why === "paused"
            ? `Paused: ${money(before)} a month no longer counts while it's paused.`
            : `Ended: ${money(before)} a month lost.`
          : after > before
            ? `Grew from ${money(before)} to ${money(after)} a month.`
            : `Shrank from ${money(before)} to ${money(after)} a month.`;
    moves.push({ planId: row.planId, customerId: row.customerId, before, after, delta: after - before, words });
  }
  // A plan counted at the start that no longer appears at all (deleted with its company's data) counts as lost.
  for (const [planId, before] of baseline) {
    if (seen.has(planId) || before === 0) continue;
    moves.push({ planId: planId as Id<"recurringPlans">, customerId: "" as Id<"customers">, before, after: 0, delta: -before, words: `No longer on record: ${money(before)} a month lost.` });
  }
  const net = moves.reduce((sum, move) => sum + move.delta, 0);
  const total = values.reduce((sum, row) => sum + row.cents, 0);
  return { moves, net, total };
}

/** Dollars for people, from whole cents. */
export function dollars(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(Math.round(cents));
  return `${sign}$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: abs % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
