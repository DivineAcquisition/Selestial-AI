/**
 * One reading of Selestial's own ad spend (docs/sales/acquisition.md, "Ad spend"). Two tables hold it: `growthSpend`
 * (Growth › Revenue, any period, channel and campaign) is the ledger; `acquisitionSpend` (Setup funnel, one Meta figure a
 * month) came first and is kept. Every cost per anything on a staff page is worked out from here, so Setup and Growth can
 * never show two different costs for the same month.
 *
 *   A month's Meta figure counts once: from the ledger when it has any Meta entry for that month, else the older one.
 *   Both present and different is a conflict: the ledger's figure is used and the difference is said, never averaged.
 *   Entries for the same channel and campaign whose days overlap, or typed in by hand and read from Meta, are flagged.
 *   Currencies are never added together, and days are UTC. Missing is null ("not entered"), never zero.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

const CAP = 2000;
/** The longest period an entry can cover and still be found from a window it only ends in. */
const LOOK_BACK = 366 * 86_400_000;

export type SpendReading = {
  /** Cents by currency (upper case). Empty: nothing was entered for the window. */
  byCurrency: Record<string, number>;
  usdCents: number | null;
  entries: number;
  source: "ledger" | "monthly_figure" | "both" | "none";
  timezone: "UTC";
  /** Plain sentences for the page: conflicts, overlaps, partial periods, missing. */
  notes: string[];
  conflict: boolean;
};

type Ledger = Pick<Doc<"growthSpend">, "channel" | "campaignId" | "periodStart" | "periodEnd" | "amountCents" | "currency" | "source">;
type Monthly = Pick<Doc<"acquisitionSpend">, "month" | "amountCents" | "currency">;

const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);
const monthStart = (month: string) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
const monthEnd = (month: string) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1);
const money = (cents: number, currency: string) => `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

/** The rules. Pure. An entry belongs to the window its first day is in. */
export function readSpend(ledger: Ledger[], monthly: Monthly[], window: { from: number; to: number }): SpendReading {
  const notes: string[] = [];
  let conflict = false;
  const inside = ledger.filter((row) => row.periodStart >= window.from && row.periodStart < window.to);
  const byCurrency: Record<string, number> = {};
  const add = (currency: string, cents: number) => (byCurrency[currency.toUpperCase()] = (byCurrency[currency.toUpperCase()] ?? 0) + cents);
  for (const row of inside) add(row.currency, row.amountCents);
  if (inside.some((row) => row.periodEnd > window.to)) notes.push("An entry runs past the end of this window; its whole amount is counted here.");
  if (ledger.some((row) => row.periodStart < window.from && row.periodEnd >= window.from)) notes.push("An entry that began before this window runs into it; its amount is counted in the earlier one.");

  const sorted = [...inside].sort((a, b) => a.periodStart - b.periodStart);
  const overlaps = sorted.some((a, i) => sorted.slice(i + 1).some((b) => a.channel.toLowerCase() === b.channel.toLowerCase() && (a.campaignId === b.campaignId || a.campaignId === undefined || b.campaignId === undefined) && b.periodStart <= a.periodEnd));
  if (overlaps) {
    conflict = true;
    notes.push(inside.some((row) => row.source === "meta_api") && inside.some((row) => row.source === "manual") ? "Spend typed in by hand and spend read from Meta cover the same days: it may be counted twice." : "Two entries for the same channel cover the same days: spend may be counted twice.");
  }

  let used = 0;
  for (const row of monthly.filter((m) => monthStart(m.month) >= window.from && monthStart(m.month) < window.to)) {
    const same = ledger.filter((entry) => entry.channel.toLowerCase().includes("meta") && entry.periodStart < monthEnd(row.month) && entry.periodEnd >= monthStart(row.month));
    if (!same.length) {
      add(row.currency, row.amountCents);
      used += 1;
      continue;
    }
    const currency = row.currency.toUpperCase();
    const total = same.filter((entry) => entry.currency.toUpperCase() === currency && monthOf(entry.periodStart) === row.month).reduce((sum, entry) => sum + entry.amountCents, 0);
    if (total !== row.amountCents) {
      conflict = true;
      notes.push(`${row.month}: the Setup funnel says ${money(row.amountCents, currency)} for Meta and the Growth ledger says ${money(total, currency)}. The ledger is used; correct whichever is wrong.`);
    }
  }
  if (Object.keys(byCurrency).length > 1) notes.push("Spend is in more than one currency. Costs per customer use USD only; nothing is converted.");
  const source = inside.length && used ? "both" : inside.length ? "ledger" : used ? "monthly_figure" : "none";
  if (source === "none") notes.push("No ad spend is entered for this window, so no cost per anything is shown.");
  return { byCurrency, usdCents: byCurrency.USD ?? null, entries: inside.length + used, source, timezone: "UTC", notes, conflict };
}

/** Selestial's ad spend for a window, from both tables. */
export async function spendIn(ctx: QueryCtx, from: number, to: number): Promise<SpendReading> {
  const ledger = await ctx.db
    .query("growthSpend")
    .withIndex("by_period", (q) => q.gte("periodStart", from - LOOK_BACK).lt("periodStart", to))
    .take(CAP + 1);
  const monthly = await ctx.db
    .query("acquisitionSpend")
    .withIndex("by_month_channel", (q) => q.gte("month", monthOf(from)).lte("month", monthOf(to)))
    .take(200);
  const reading = readSpend(ledger.slice(0, CAP), monthly, { from, to });
  return ledger.length > CAP ? { ...reading, notes: [...reading.notes, `More than ${CAP.toLocaleString("en-US")} spend entries: the total is short.`] } : reading;
}
