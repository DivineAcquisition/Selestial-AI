/**
 * Platform economics formulas (docs/economics/05-credit-economics.md). Pure and integer: money is whole cents, rates are basis
 * points (1% = 100 bps). Nothing here rounds a loss away or computes a percentage on zero revenue.
 *
 * Every figure the economics layer shows carries one of five labels, so a simulated saving is never read as a result:
 *   MEASURED   read from a bill, a provider's usage report or Selestial's own records
 *   ESTIMATED  a verified list price applied to measured or modeled usage
 *   SIMULATED  the output of the workload simulator under stated assumptions
 *   ASSUMED    a planning number with no source yet; replace it when one exists
 *   UNKNOWN    no number; never counted as zero
 */

export const LABELS = ["MEASURED", "ESTIMATED", "SIMULATED", "ASSUMED", "UNKNOWN"] as const;
export type Label = (typeof LABELS)[number];

/** A number and where it came from. `cents` is null exactly when the label is UNKNOWN. */
export type Figure = { cents: number | null; label: Label; source: string };

export const figure = (cents: number | null, label: Label, source: string): Figure => ({ cents: label === "UNKNOWN" ? null : cents, label: cents === null ? "UNKNOWN" : label, source });

/** The weakest label of several: a total is only as good as its least certain part. */
export function weakest(labels: readonly Label[]): Label {
  const order: Label[] = ["UNKNOWN", "ASSUMED", "SIMULATED", "ESTIMATED", "MEASURED"];
  for (const label of order) if (labels.includes(label)) return label;
  return "MEASURED";
}

/** Dollars (as the simulator gives them) to whole cents. */
export const usdToCents = (usd: number): number => Math.round(usd * 100);
/** Millionths of a dollar (aiUsage) to whole cents, rounded half up. */
export const microsToCents = (micros: number): number => Math.round(micros / 10_000);
/** A share as basis points: 0.755 → 7550. */
export const toBps = (share: number): number => Math.round(share * 10_000);

/** Gross profit in cents: revenue less every cost of delivering it. */
export const grossProfitCents = (revenueCents: number, deliveryCostCents: number): number => revenueCents - deliveryCostCents;

/**
 * Gross margin in basis points, or null when there is no revenue: a free month, a trial or a fully discounted month
 * has no margin, only a cost (an acquisition subsidy).
 */
export function marginBps(revenueCents: number, deliveryCostCents: number): number | null {
  if (!(revenueCents > 0)) return null;
  return Math.round(((revenueCents - deliveryCostCents) * 10_000) / revenueCents);
}

/** Contribution after a referral commission: the commission is paid out of gross profit, not counted in delivery cost. */
export function contributionAfterReferralCents(revenueCents: number, deliveryCostCents: number, referralBps: number): number {
  return revenueCents - deliveryCostCents - Math.floor((revenueCents * referralBps) / 10_000);
}

/** Fees a payment carries: a share of the amount and a fixed part (card processing, billing platform). */
export type PaymentFees = { percentBps: number; fixedCents: number };

export const feeCents = (revenueCents: number, fees: PaymentFees): number => (revenueCents > 0 ? Math.round((revenueCents * fees.percentBps) / 10_000) + fees.fixedCents : 0);

/** The most a month may cost to deliver, every cost included, and still meet the target margin. */
export function maxDeliveryBudgetCents(revenueCents: number, targetBps: number): number {
  return Math.max(0, Math.floor((revenueCents * (10_000 - targetBps)) / 10_000));
}

/**
 * The most the AI provider bill may be at the target margin, after payment fees and the other delivery costs (platform
 * allocation and, when it is counted, support). Zero when the other costs alone already exceed the budget.
 */
export function maxProviderBudgetCents(revenueCents: number, targetBps: number, fees: PaymentFees, otherDeliveryCents: number): number {
  return Math.max(0, maxDeliveryBudgetCents(revenueCents, targetBps) - feeCents(revenueCents, fees) - otherDeliveryCents);
}

/**
 * The lowest monthly price that meets the target margin:
 *   price = (fixed costs + variable costs + fixed fee) / (1 − target − percentage fee)
 * Rounded up to the cent. Null when the target and the fee together leave nothing (target + fee ≥ 100%).
 */
export function minimumPriceCents(input: { fixedCents: number; variableCents: number; targetBps: number; fees: PaymentFees }): number | null {
  const denominatorBps = 10_000 - input.targetBps - input.fees.percentBps;
  if (denominatorBps <= 0) return null;
  return Math.ceil(((input.fixedCents + input.variableCents + input.fees.fixedCents) * 10_000) / denominatorBps);
}

/** The owner's margin bands (the economics brief, section 15). */
export const MARGIN_STATUSES = [
  { id: "exceptional", label: "Exceptional", minBps: 8_500 },
  { id: "excellent", label: "Excellent", minBps: 8_000 },
  { id: "target", label: "Target", minBps: 7_500 },
  { id: "acceptable", label: "Acceptable", minBps: 7_000 },
  { id: "optimization_required", label: "Optimization required", minBps: 6_000 },
  { id: "high_risk", label: "High risk", minBps: 5_000 },
  { id: "critical", label: "Critical", minBps: 0 },
  { id: "loss_making", label: "Loss-making", minBps: -Infinity },
] as const;

export type MarginStatusId = (typeof MARGIN_STATUSES)[number]["id"] | "acquisition_subsidy" | "unknown";

/** The planning floor, the target band and the stretch goal, in basis points. */
export const TARGETS = { floorBps: 7_000, targetLowBps: 7_500, targetHighBps: 8_000, stretchBps: 8_500 } as const;

/**
 * A margin's status. No revenue is an acquisition subsidy (never a margin); an unknown cost is unknown, never a guess.
 * Loss-making is strictly below zero; zero itself is Critical.
 */
export function marginStatus(bps: number | null, options: { costKnown?: boolean } = {}): { id: MarginStatusId; label: string } {
  if (bps === null) return { id: "acquisition_subsidy", label: "Acquisition subsidy" };
  if (options.costKnown === false) return { id: "unknown", label: "Unknown: a cost is missing" };
  if (bps < 0) return { id: "loss_making", label: "Loss-making" };
  const row = MARGIN_STATUSES.find((status) => bps >= status.minBps)!;
  return { id: row.id, label: row.label };
}

/** "75.5%" from basis points; "n/a" for no margin. */
export const bpsText = (bps: number | null): string => (bps === null ? "n/a" : `${(bps / 100).toFixed(1)}%`);
/** "$1,234.56" from cents; "unknown" for null. */
export const centsText = (cents: number | null): string => (cents === null ? "unknown" : `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
