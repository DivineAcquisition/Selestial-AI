/**
 * A fixed monthly fee: what a client pays for a month of service, whatever number of visits it holds.
 *
 * It is one of three ways to bill, and never mixed with the others: each visit on its own, one invoice a month for the
 * visits done, or this. Pure, so the proposal, the agreement, the draft invoice and a test all say the same thing.
 */
import { dayNumber } from "../sales/cadence";

export const FEE_TIMING = ["start", "end"] as const;
export type FeeTiming = (typeof FEE_TIMING)[number];
/** A month the service doesn't cover whole: billed by the day, or in full. The company chooses, and the client reads it. */
export const PART_MONTH = ["days", "full"] as const;
export type PartMonth = (typeof PART_MONTH)[number];

export type FeeShare = { siteKey: string; cents: number };
/** `split` is null for one price over several sites that nobody has divided. Nothing here divides it. */
export type FixedFee = { cents: number; timing: FeeTiming; partMonth: PartMonth; split: FeeShare[] | null };

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

/** The fee as the client reads it, on the proposal and in the agreement. */
export function feeWords(fee: Pick<FixedFee, "cents" | "timing" | "partMonth">): string {
  return `${usd(fee.cents)} a month, a fixed fee invoiced at the ${fee.timing} of each month. ${partMonthWords(fee.partMonth)}`;
}
export const partMonthWords = (rule: PartMonth) => (rule === "days" ? "A month with service for only part of it is billed by the day." : "A month with service for only part of it is billed in full.");

const pad = (n: number) => String(n).padStart(2, "0");
export const monthOf = (date: string) => date.slice(0, 7);
export const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export function addMonth(month: string, by: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}
export const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const firstDay = (month: string) => `${month}-01`;
export const lastDay = (month: string) => `${month}-${pad(daysIn(month))}`;
export const monthWords = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** When service runs, both days included. No `to` is service with no end set. */
export type Service = { from: string; to: string | null };

/** The days of a month with service, out of the days in it. Null when there are none. */
export function daysCovered(month: string, service: Service): { days: number; of: number } | null {
  const from = service.from > firstDay(month) ? service.from : firstDay(month);
  const to = service.to && service.to < lastDay(month) ? service.to : lastDay(month);
  const days = dayNumber(to)! - dayNumber(from)! + 1;
  return days > 0 ? { days, of: daysIn(month) } : null;
}

/** One amount for one month. Null: no service in it. */
export function amountFor(cents: number, rule: PartMonth, month: string, service: Service): { cents: number; days: number; of: number } | null {
  const covered = daysCovered(month, service);
  if (!covered) return null;
  return { ...covered, cents: rule === "full" ? cents : Math.round((cents * covered.days) / covered.of) };
}

/** Whether a month's invoice is ready to draft: from the first day of service in it, or once it is over. */
export function readyToDraft(timing: FeeTiming, month: string, service: Service, today: string): boolean {
  if (!daysCovered(month, service)) return false;
  return timing === "start" ? today >= (service.from > firstDay(month) ? service.from : firstDay(month)) : today > lastDay(month);
}

/** Selestial looks at this month and the two before it. Older months are a person's to bill. */
export const monthsToCheck = (today: string) => [-2, -1, 0].map((by) => addMonth(monthOf(today), by));

/** A split that adds up to the fee, for exactly these sites, or what is wrong with it. */
export function splitProblem(cents: number, split: readonly FeeShare[], siteKeys: readonly string[]): string | null {
  if (split.length !== siteKeys.length || new Set(split.map((row) => row.siteKey)).size !== split.length || !split.every((row) => siteKeys.includes(row.siteKey))) return "Give each site one amount.";
  if (!split.every((row) => Number.isSafeInteger(row.cents) && row.cents >= 0)) return "Enter each site's amount as money, zero or more.";
  const total = split.reduce((sum, row) => sum + row.cents, 0);
  return total === cents ? null : `The amounts come to ${usd(total)}, and the fee is ${usd(cents)}.`;
}
