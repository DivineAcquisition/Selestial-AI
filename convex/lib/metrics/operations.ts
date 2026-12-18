/**
 * Capacity, labor time and campaign economics. Pure.
 */
import type { CapacityDay } from "../../intelligence/capacity";

// ── Capacity: the next days, never compared with historical utilization under one unlabeled number ─────

export type CapacityTotals = {
  availableMinutes: number;
  committedMinutes: number;
  openMinutes: number;
  /** committed / available. Never capped at 100%. */
  committedShare: number | null;
  /** (committed + open) / available. Never capped at 100%. */
  demandShare: number | null;
  /** available − committed − open over all the days. Can be negative. A free day cannot cover another day's shortfall. */
  aggregateBalanceMinutes: number;
  /** Sum of each day's spare minutes (positive balances only). */
  spareMinutes: number;
  /** Sum of each day's shortfall. */
  shortMinutes: number;
  days: (CapacityDay & { balanceMinutes: number })[];
  shortDays: string[];
  openVisits: number;
};

export function capacityTotals(days: readonly CapacityDay[]): CapacityTotals {
  let available = 0;
  let committed = 0;
  let open = 0;
  let spare = 0;
  let short = 0;
  let openVisits = 0;
  const out: CapacityTotals["days"] = [];
  for (const day of days) {
    available += day.availableMinutes;
    committed += day.committedMinutes;
    open += day.openMinutes;
    openVisits += day.openVisits;
    const balance = day.availableMinutes - day.committedMinutes - day.openMinutes;
    if (balance > 0) spare += balance;
    else short += -balance;
    out.push({ ...day, balanceMinutes: balance });
  }
  return {
    availableMinutes: available,
    committedMinutes: committed,
    openMinutes: open,
    committedShare: available > 0 ? committed / available : null,
    demandShare: available > 0 ? (committed + open) / available : null,
    aggregateBalanceMinutes: available - committed - open,
    spareMinutes: spare,
    shortMinutes: short,
    days: out,
    shortDays: out.filter((day) => day.balanceMinutes < 0).map((day) => day.day),
    openVisits,
  };
}

// ── Labor time: cleaner-minutes and elapsed minutes are different quantities ────────────────────────────

export type WorkInterval = { person: string; startsAt: number; endsAt: number };

function union(spans: { startsAt: number; endsAt: number }[]): number {
  const sorted = spans.filter((s) => s.endsAt > s.startsAt).sort((a, b) => a.startsAt - b.startsAt);
  let total = 0;
  let start = -Infinity;
  let end = -Infinity;
  for (const s of sorted) {
    if (s.startsAt > end) {
      if (end > start) total += end - start;
      start = s.startsAt;
      end = s.endsAt;
    } else end = Math.max(end, s.endsAt);
  }
  if (end > start) total += end - start;
  return total;
}

/**
 * Two cleaners working the same 90 minutes are 180 cleaner-minutes (three cleaner-hours) and 90 elapsed minutes. A
 * person's own overlapping or repeated intervals are merged first, so a duplicate check-in never counts twice.
 */
export function laborTime(intervals: readonly WorkInterval[]): { cleanerMinutes: number; elapsedMinutes: number; people: number } {
  const byPerson = new Map<string, WorkInterval[]>();
  for (const i of intervals) byPerson.set(i.person, [...(byPerson.get(i.person) ?? []), i]);
  let cleaner = 0;
  for (const spans of byPerson.values()) cleaner += union(spans);
  return { cleanerMinutes: Math.round(cleaner / 60_000), elapsedMinutes: Math.round(union([...intervals]) / 60_000), people: byPerson.size };
}

// ── Campaign economics ──────────────────────────────────────────────────────────────────────────────────

export type Outcome = { key: string; customerKey: string | null; origin: "selestial" | "provider" };

/**
 * Selestial-confirmed outcomes counted once per record and per customer: the same customer reported by an ad network
 * and arriving through a booking form is one outcome. Provider-reported conversions are counted apart and never added.
 */
export function attributedOutcomes(rows: readonly Outcome[]): { confirmed: number; providerReported: number } {
  const keys = new Set<string>();
  const customers = new Set<string>();
  let confirmed = 0;
  let providerReported = 0;
  const providerKeys = new Set<string>();
  for (const row of rows) {
    if (row.origin === "provider") {
      if (!providerKeys.has(row.key)) providerReported += 1;
      providerKeys.add(row.key);
      continue;
    }
    if (keys.has(row.key) || (row.customerKey !== null && customers.has(row.customerKey))) continue;
    keys.add(row.key);
    if (row.customerKey !== null) customers.add(row.customerKey);
    confirmed += 1;
  }
  return { confirmed, providerReported };
}

export function campaignEconomics(input: { spendCents: number; leads: number; bookings: number; payingClients?: number | null; revenueCents?: number | null; nonMediaCostsCaptured?: boolean }) {
  const per = (n: number) => (n > 0 ? input.spendCents / n : null);
  return {
    costPerLeadCents: per(input.leads),
    costPerBookingCents: per(input.bookings),
    costPerPayingClientCents: input.payingClients ? per(input.payingClients) : null,
    leadToBooking: input.leads > 0 ? input.bookings / input.leads : null,
    // Realized return needs completed revenue matched to the campaign; acquisition cost needs non-media costs too.
    realizedReturn: input.revenueCents !== null && input.revenueCents !== undefined && input.spendCents > 0 ? input.revenueCents / input.spendCents : null,
    label: input.nonMediaCostsCaptured ? "Acquisition cost" : "Ad spend",
  };
}
