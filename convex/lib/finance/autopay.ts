/**
 * Recurring autopay for company-funded ACH: the paydays, and whether a standing authorization still holds. It is its own
 * switch (ACH_AUTOPAY), off unless set to "on", and it needs an Owner's explicit authorization besides. A review reminder
 * (payReleaseSettings) is never one.
 *
 * Paydays are worked out from the first one, by number, never by adding to the last. So weeks stay on their weekday,
 * "the 31st" comes back after a short month, and nothing drifts however long it runs.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { memberMayUse } from "../areas";
import { isOwner, roleOf } from "../roles";
import { holds } from "./authority";
import { addDays, daysBetween } from "./release";
import * as ach from "./stripeAch";

export const CADENCES = ["weekly", "biweekly", "monthly"] as const;
export type AutopayCadence = (typeof CADENCES)[number];

/** Whether this deployment allows recurring autopay at all. One-time runs never depend on it. */
export const autopayOn = (): boolean => process.env.ACH_AUTOPAY === "on";

const lastOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The nth payday (0 is the first). Monthly keeps the first one's day, or the month's last day when it is shorter. */
export function payday(first: string, cadence: AutopayCadence, n: number): string {
  if (cadence !== "monthly") return addDays(first, n * (cadence === "weekly" ? 7 : 14));
  const [y, m, d] = first.split("-").map(Number);
  const index = m - 1 + n;
  const year = y + Math.floor(index / 12);
  const month = ((index % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, lastOfMonth(year, month))).padStart(2, "0")}`;
}

export type Calendar = { firstOn: string; cadence: AutopayCadence; endOn?: string };

/** The first payday after `after`, or null once the last one has passed. */
export function paydayAfter(c: Calendar, after: string): string | null {
  let n = 0;
  if (after >= c.firstOn) {
    if (c.cadence === "monthly") {
      const [y1, m1] = c.firstOn.split("-").map(Number);
      const [y2, m2] = after.split("-").map(Number);
      n = (y2 - y1) * 12 + (m2 - m1);
      if (payday(c.firstOn, c.cadence, n) <= after) n += 1;
    } else n = Math.floor(daysBetween(c.firstOn, after) / (c.cadence === "weekly" ? 7 : 14)) + 1;
  }
  const next = payday(c.firstOn, c.cadence, n);
  return c.endOn && next > c.endOn ? null : next;
}

/** The payday before `payOn`, for naming the days it covers. Before the first one, where one would have been. */
export function paydayBefore(c: Calendar, payOn: string): string {
  if (c.cadence !== "monthly") return addDays(payOn, c.cadence === "weekly" ? -7 : -14);
  const [y1, m1] = c.firstOn.split("-").map(Number);
  const [y2, m2] = payOn.split("-").map(Number);
  return payday(c.firstOn, c.cadence, (y2 - y1) * 12 + (m2 - m1) - 1);
}

/** Work through the end of the day before is what a payday covers. */
export const cutoffFor = (payOn: string): string => addDays(payOn, -1);

type Authorization = Doc<"payAutopayAuthorizations">;

/**
 * What stops the whole authorization, as a code from achWords.ts, or null while it holds. The first group needs the Owner
 * to review and authorize again; the rest may pass by themselves (a switch, an unpaid plan).
 */
export async function authorizationProblem(ctx: QueryCtx | MutationCtx, a: Authorization, company: Doc<"companies"> | null): Promise<{ code: string; again: boolean } | null> {
  if (!company || company.suspendedAt || company.billingLockedAt || company.closingAt || company.deletedAt) return { code: "company_locked", again: false };
  const owner = await ctx.db.get(a.approvedBy);
  if (!owner || owner.companyId !== a.companyId || owner.status !== "active" || !isOwner(roleOf(owner.role)) || !holds({ role: roleOf(owner.role), member: owner }, "initiate_payments") || !memberMayUse(owner, roleOf(owner.role), "finance")) return { code: "owner_access", again: true };
  const s = ach.sender(a.companyId);
  if (!s) return { code: "setup_changed", again: false };
  if (s.account !== a.source.account || s.mode !== a.source.mode || s.deployment !== a.source.deployment || s.reserveCents !== a.reserveCents || company.timezone !== a.timezone) return { code: "authorization_changed", again: true };
  if (!autopayOn()) return { code: "autopay_off", again: false };
  if (!ach.enabled(s)) return { code: "sending_off", again: false };
  return null;
}

export async function planOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"payAutopays"> | null> {
  return ctx.db.query("payAutopays").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
}

/**
 * Asked in the same transaction that requests each transfer of a run autopay opened: the switch is on, the plan is active
 * and it still stands on the very authorization the run was opened under. A pause, a cancellation, or a new authorization
 * ends every transfer not yet requested.
 */
export async function autopayProblem(ctx: QueryCtx | MutationCtx, batch: Doc<"payReleaseBatches">): Promise<string | null> {
  if (!batch.autopay) return null;
  const plan = await ctx.db.get(batch.autopay.autopayId);
  if (!plan || plan.companyId !== batch.companyId || plan.status === "paused" || plan.status === "canceled" || plan.authorizationId !== batch.autopay.authorizationId) return "autopay_stopped";
  const a = await ctx.db.get(plan.authorizationId);
  if (!a) return "autopay_stopped";
  return (await authorizationProblem(ctx, a, await ctx.db.get(batch.companyId)))?.code ?? null;
}
