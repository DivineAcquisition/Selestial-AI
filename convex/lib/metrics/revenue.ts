/**
 * Completed service revenue and cash. Pure: the Convex readers (./read.ts) hand in plain rows.
 *
 * Completed service revenue is the operational value of priced, completed visits by the visit's local service day
 * (the same start-date convention as Home's weekly measures). It is not cash and not invoiced value:
 *   - a correction visit's price is the crew's pay basis, never revenue: it stays in the completed visit count only
 *   - a completed visit with no price is "unpriced": left out of revenue and reported on its own; a priced $0 visit counts
 *   - imported history still held by a migration is not the company's yet and is left out
 *   - cancelled work, tips and tax are never in a visit's price
 */
import type { Id } from "../../_generated/dataModel";
import type { PropertyKind } from "../clients/schema";

export const SEGMENTS = ["residential_recurring", "residential_one_time", "commercial", "short_term_rental", "unclassified"] as const;
export type Segment = (typeof SEGMENTS)[number];
export const SEGMENT_LABELS: Record<Segment, string> = {
  residential_recurring: "Residential recurring",
  residential_one_time: "Residential one-time",
  commercial: "Commercial",
  short_term_rental: "Short-term rental",
  unclassified: "Unclassified",
};

/** The business segment of a visit from its property and whether a plan booked it. Mutually exclusive. */
export function segmentOf(propertyKind: PropertyKind | null, recurring: boolean): Segment {
  if (propertyKind === null) return "unclassified";
  if (propertyKind === "commercial" || propertyKind === "office" || propertyKind === "property_manager") return "commercial";
  if (propertyKind === "short_term_rental") return "short_term_rental";
  return recurring ? "residential_recurring" : "residential_one_time";
}

export type RevenueJob = {
  id: Id<"jobs"> | string;
  startsAt: number;
  priceCents: number | null;
  correction: boolean;
  held: boolean;
  /** The service's name as it was when the visit was made; "" when unknown. */
  service: string;
  segment: Segment;
  area: string | null;
  recurring: boolean;
};

export type Exclusion = "correction" | "unpriced" | "import_held";
export const EXCLUSION_WORDS: Record<Exclusion, string> = {
  correction: "Correction visit: its price is the crew's pay basis, not revenue",
  unpriced: "Completed without a price",
  import_held: "Imported history still held by the migration",
};

export type RevenueSummary = {
  completedVisits: number;
  pricedVisits: number;
  revenueCents: number;
  unpricedVisits: number;
  correctionVisits: number;
  correctionPayBasisCents: number;
  heldImports: number;
};

export function exclusionOf(job: RevenueJob): Exclusion | null {
  if (job.held) return "import_held";
  if (job.correction) return "correction";
  if (job.priceCents === null) return "unpriced";
  return null;
}

export function summarizeRevenue(jobs: readonly RevenueJob[]): RevenueSummary {
  const out: RevenueSummary = { completedVisits: 0, pricedVisits: 0, revenueCents: 0, unpricedVisits: 0, correctionVisits: 0, correctionPayBasisCents: 0, heldImports: 0 };
  for (const job of jobs) {
    const excluded = exclusionOf(job);
    if (excluded === "import_held") {
      out.heldImports += 1;
      continue;
    }
    out.completedVisits += 1;
    if (excluded === "correction") {
      out.correctionVisits += 1;
      out.correctionPayBasisCents += job.priceCents ?? 0;
    } else if (excluded === "unpriced") out.unpricedVisits += 1;
    else {
      out.pricedVisits += 1;
      out.revenueCents += job.priceCents!;
    }
  }
  return out;
}

export type Bucket = { key: string; label: string; cents: number; count: number };

/**
 * Priced revenue split into mutually exclusive buckets that sum to the total, largest first, with an explicit
 * unclassified bucket last whenever anything could not be placed.
 */
export function breakdown(jobs: readonly RevenueJob[], by: "service" | "segment" | "area"): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const job of jobs) {
    if (exclusionOf(job) !== null) continue;
    const raw = by === "service" ? job.service.trim() : by === "segment" ? job.segment : job.area ?? "";
    const key = raw === "" || raw === "unclassified" ? "unclassified" : raw;
    const label = key === "unclassified" ? "Unclassified" : by === "segment" ? SEGMENT_LABELS[key as Segment] : key;
    const bucket = map.get(key) ?? { key, label, cents: 0, count: 0 };
    bucket.cents += job.priceCents!;
    bucket.count += 1;
    map.set(key, bucket);
  }
  return [...map.values()].sort((a, b) => (a.key === "unclassified" ? 1 : b.key === "unclassified" ? -1 : b.cents - a.cents || a.label.localeCompare(b.label)));
}

/** Priced revenue and visits per local day, for the trend. Days with no visits are zeros, not gaps: zero is measured. */
export function dailyRevenue(jobs: readonly RevenueJob[], days: readonly { day: string; from: number; to: number }[]): { day: string; cents: number; count: number }[] {
  return days.map((d) => {
    let cents = 0;
    let count = 0;
    for (const job of jobs) {
      if (job.startsAt < d.from || job.startsAt >= d.to || exclusionOf(job) !== null) continue;
      cents += job.priceCents!;
      count += 1;
    }
    return { day: d.day, cents, count };
  });
}

/**
 * Why revenue moved, for R = N × A (priced visits × average priced value):
 *   volume effect = (N1 − N0) × A0
 *   value effect  = N1 × (A1 − A0)
 * The two sum exactly to R1 − R0. Averages are kept unrounded; only the presentation rounds, and the rounding
 * difference is reported so the parts visibly add to the whole. A change of mix can explain a difference in the
 * average; it does not prove a cause, and the words never say it does.
 */
export type Decomposition =
  | { available: true; volumeCents: number; valueCents: number; totalCents: number; roundingCents: number; current: { count: number; average: number }; previous: { count: number; average: number } }
  | { available: false; reason: string };

export function explainRevenue(current: RevenueSummary, previous: RevenueSummary | null): Decomposition {
  if (!previous) return { available: false, reason: "No comparison period is selected." };
  if (previous.pricedVisits === 0) return { available: false, reason: "The comparison period has no priced completed visits, so there is no average to start from." };
  if (current.pricedVisits === 0) return { available: false, reason: "This period has no priced completed visits." };
  const a0 = previous.revenueCents / previous.pricedVisits;
  const a1 = current.revenueCents / current.pricedVisits;
  const volume = (current.pricedVisits - previous.pricedVisits) * a0;
  const value = current.pricedVisits * (a1 - a0);
  const total = current.revenueCents - previous.revenueCents;
  const volumeCents = Math.round(volume);
  const valueCents = Math.round(value);
  return { available: true, volumeCents, valueCents, totalCents: total, roundingCents: total - volumeCents - valueCents, current: { count: current.pricedVisits, average: a1 }, previous: { count: previous.pricedVisits, average: a0 } };
}

// ── Cash ────────────────────────────────────────────────────────────────────────────────────────────

export type CashPayment = { id: string; amountCents: number; status: string; succeededAt: number | null };
export type CashRefund = { id: string; amountCents: number; status: string; settledAt: number | null };
/** Finance's own rule (lib/finance/ledger.ts REFUND_COUNTS): a refund counts once it succeeded or was recorded. */
export const REFUND_COUNTED = ["succeeded", "recorded"];

/**
 * Money in and out in a window, each by its own effective date: payments that succeeded, by when they did; refunds that
 * went through, by when they settled. Refunds are read from refund rows only, never also from a payment's running
 * refunded total, so nothing is subtracted twice. An invoice credit lowers what is owed and is not money back. A payment
 * still pending or processing has not arrived. Tips ride on top of a payment and are the cleaners'.
 */
export function cashBetween(payments: readonly CashPayment[], refunds: readonly CashRefund[], from: number, to: number) {
  const received = payments.filter((p) => p.status === "succeeded" && p.succeededAt !== null && p.succeededAt >= from && p.succeededAt < to);
  const refunded = refunds.filter((r) => REFUND_COUNTED.includes(r.status) && r.settledAt !== null && r.settledAt >= from && r.settledAt < to);
  const pending = payments.filter((p) => p.status === "processing" || p.status === "awaiting_customer" || p.status === "checking");
  const grossCents = received.reduce((sum, p) => sum + p.amountCents, 0);
  const refundCents = refunded.reduce((sum, r) => sum + r.amountCents, 0);
  return { grossCents, refundCents, netCents: grossCents - refundCents, payments: received.length, refunds: refunded.length, pendingCents: pending.reduce((sum, p) => sum + p.amountCents, 0), pendingCount: pending.length };
}

/** Open balances by age past due: current (not yet due), 1–30, 31–60, 61–90 and over 90 days. */
export function aging(invoices: readonly { balanceCents: number; dueAt: number | null }[], asOf: number) {
  const DAY = 86_400_000;
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  for (const invoice of invoices) {
    if (invoice.balanceCents <= 0) continue;
    const late = invoice.dueAt === null ? 0 : (asOf - invoice.dueAt) / DAY;
    if (late <= 0) buckets.current += invoice.balanceCents;
    else if (late <= 30) buckets.d1_30 += invoice.balanceCents;
    else if (late <= 60) buckets.d31_60 += invoice.balanceCents;
    else if (late <= 90) buckets.d61_90 += invoice.balanceCents;
    else buckets.d90_plus += invoice.balanceCents;
  }
  return buckets;
}
