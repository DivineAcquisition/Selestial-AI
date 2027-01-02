/**
 * The company's invoice settings and the calendar arithmetic Finance needs, on the company's clock.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { addLocalDays, startOfLocalDay } from "../time";
import { userError } from "../errors";
import { DEFAULT_CATEGORIES, type ExpenseCategory } from "./categories";

export const DEFAULTS = {
  paymentTermsDays: 7,
  allowPartialPayments: false,
  invoicePrefix: "INV",
  nextInvoiceNumber: 1001,
} as const;

export type FinanceSettings = {
  taxRateBps: number | null;
  taxLabel: string;
  taxableServiceIds: string[];
  paymentTermsDays: number;
  allowPartialPayments: boolean;
  invoiceNote: string | null;
  remindersOn: boolean;
  /** Closing a visit asks for what is left after its deposit. */
  requestBalance: boolean;
  replyTo: string | null;
  tipsOn: boolean;
  /** Which provider takes new online payment requests (docs/finance/square.md). */
  paymentProvider: "stripe" | "square";
  expenseCategories: ExpenseCategory[];
  invoicePrefix: string;
  nextInvoiceNumber: number;
  revision: number;
};

export async function settingsRow(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"financeSettings"> | null> {
  return ctx.db
    .query("financeSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
}

export function settingsOf(row: Doc<"financeSettings"> | null): FinanceSettings {
  return {
    taxRateBps: row?.taxRateBps ?? null,
    taxLabel: row?.taxLabel ?? "Sales tax",
    taxableServiceIds: row?.taxableServiceIds ?? [],
    paymentTermsDays: row?.paymentTermsDays ?? DEFAULTS.paymentTermsDays,
    allowPartialPayments: row?.allowPartialPayments ?? DEFAULTS.allowPartialPayments,
    invoiceNote: row?.invoiceNote ?? null,
    remindersOn: row?.remindersOn ?? true,
    requestBalance: row?.requestBalance ?? true,
    replyTo: row?.replyTo ?? null,
    tipsOn: row?.tipsOn ?? true,
    paymentProvider: row?.paymentProvider ?? "stripe",
    expenseCategories: row?.expenseCategories ?? DEFAULT_CATEGORIES,
    invoicePrefix: row?.invoicePrefix ?? DEFAULTS.invoicePrefix,
    nextInvoiceNumber: row?.nextInvoiceNumber ?? DEFAULTS.nextInvoiceNumber,
    revision: row?.revision ?? 0,
  };
}

/**
 * How many days a client has to pay this invoice: what their commercial contract says, when it is for work under one, and the
 * company's own terms otherwise. A contract signed for 30 days was sent due in 7, because only the company's were read.
 */
export async function termsDaysFor(ctx: QueryCtx | MutationCtx, invoice: Pick<Doc<"invoices">, "companyId" | "contractFee" | "monthly">, settings: Pick<FinanceSettings, "paymentTermsDays">): Promise<number> {
  const plan = invoice.contractFee ? null : invoice.monthly ? await ctx.db.get(invoice.monthly.planId) : null;
  const contractId = invoice.contractFee?.contractId ?? plan?.contractId;
  const contract = contractId ? await ctx.db.get(contractId) : null;
  if (!contract || contract.companyId !== invoice.companyId) return settings.paymentTermsDays;
  const accepted = await ctx.db
    .query("proposalVersions")
    .withIndex("by_proposal_version", (q) => q.eq("proposalId", contract.proposalId).eq("version", contract.proposalVersion))
    .first();
  const days = (accepted?.content as { terms?: { netDays?: unknown } } | undefined)?.terms?.netDays;
  return typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= 365 ? days : settings.paymentTermsDays;
}

/** "2026-11-17" on the company's clock. */
export function localDateKey(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** The first moment of a calendar date on the company's clock. Refuses a date that is not a date. */
export function startOfLocalDate(date: string, timezone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw userError("Choose a date.");
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const noon = Date.UTC(y, m - 1, d, 12);
  if (Number.isNaN(noon) || new Date(noon).getUTCDate() !== d) throw userError("Choose a date.");
  let start = startOfLocalDay(noon, timezone);
  // Noon UTC can sit on the neighbouring day far from Greenwich; step to the day that has this date.
  for (let i = 0; i < 2 && localDateKey(start, timezone) !== date; i += 1) start = addLocalDays(start, localDateKey(start, timezone) < date ? 1 : -1, timezone);
  return start;
}

/** The last moment of a calendar date on the company's clock. Refuses a date that is not a date. */
export function endOfLocalDate(date: string, timezone: string): number {
  return addLocalDays(startOfLocalDate(date, timezone), 1, timezone) - 1;
}

/** The end of the day `days` after today, on the company's clock. */
export function dueAfterDays(now: number, days: number, timezone: string): number {
  return addLocalDays(startOfLocalDay(now, timezone), days + 1, timezone) - 1;
}

export function invoiceNumber(settings: Pick<FinanceSettings, "invoicePrefix" | "nextInvoiceNumber">): string {
  return `${settings.invoicePrefix}-${settings.nextInvoiceNumber}`;
}

export const PERIODS = ["this_month", "last_month", "last_90_days", "this_year"] as const;
export type Period = (typeof PERIODS)[number];
export const periodValidator = v.union(...PERIODS.map((p) => v.literal(p)));

/** A reporting period on the company's clock: from its first moment to now (or to its end, for a past month). */
export function periodRange(period: Period, now: number, timezone: string): { from: number; to: number; label: string } {
  const today = localDateKey(now, timezone);
  const [y, m] = today.split("-").map(Number);
  const startOf = (date: string) => startOfLocalDay(endOfLocalDate(date, timezone), timezone);
  const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-01`;
  const name = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 15)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  switch (period) {
    case "this_month":
      return { from: startOf(monthKey(y, m)), to: now, label: name(y, m) };
    case "last_month": {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { from: startOf(monthKey(py, pm)), to: startOf(monthKey(y, m)) - 1, label: name(py, pm) };
    }
    case "last_90_days":
      return { from: addLocalDays(startOfLocalDay(now, timezone), -89, timezone), to: now, label: "Last 90 days" };
    case "this_year":
      return { from: startOf(`${y}-01-01`), to: now, label: String(y) };
  }
}
