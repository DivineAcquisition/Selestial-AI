/**
 * What a company spent with Selestial in a period, from billing's own records (Autumn's invoices as Selestial
 * last copied them, the messaging top-ups and charges, and retention discounts). Never from catalog prices.
 *
 * Two different things, never mixed:
 *  - Payments made: cash charged in the period (paid invoices dated in it), less refunds known in it.
 *  - Cost attributed to the period: each plan invoice spread evenly over the month it pays for, plus messaging
 *    actually used in the period. A messaging top-up and the use of that balance are the same money at two
 *    stages: payments count the top-up, attribution counts the use, and neither counts both. Included AI
 *    credits are part of the plan and are never a second charge.
 *
 * Money is kept in two units and converted only here: cents for invoices and top-ups, whole units of $0.0001
 * for messaging (lib/messagingBilling/money.ts). Live and sandbox records are never read together.
 */
import { AUTUMN, CREDIT_PURCHASE_PLANS } from "../billing/catalog";
import { UNITS_PER_CENT } from "../messagingBilling/money";
import { addMonths } from "./periods";

export type InvoiceRow = { id: string; status: string; cents: number; currency: string; createdAt: number; planIds?: string[] };
export type TopUpRow = { invoiceId?: string; cents: number; amount: number; status: string; clawedBack: number; updatedAt: number };
export type ChargeRow = { kind: string; state: string; amount: number; createdAt: number; capturedAt?: number };
export type RetentionInvoice = { invoiceId: string; discountCents: number; refundedCents: number; at: number };

export type InvoiceKind = "plan" | "credit_top_up" | "messaging_top_up" | "other";

/** Units of $0.0001 to cents, exactly (fractions of a cent kept until the end). */
export const unitsToCents = (units: number) => units / UNITS_PER_CENT;

export function classifyInvoice(invoice: InvoiceRow, messagingInvoiceIds: ReadonlySet<string>): InvoiceKind {
  const plans = invoice.planIds ?? [];
  if (plans.some((plan) => CREDIT_PURCHASE_PLANS.has(plan))) return "credit_top_up";
  if (plans.includes(AUTUMN.messagingTopUpPlan) || messagingInvoiceIds.has(invoice.id)) return "messaging_top_up";
  if (plans.length) return "plan";
  return "other";
}

export type Spending =
  | { available: false; why: string }
  | {
      available: true;
      currency: "usd";
      payments: { totalCents: number; planCents: number; creditTopUpCents: number; messagingTopUpCents: number; otherCents: number; refundsCents: number; invoiceCount: number };
      attributed: { reliable: boolean; totalCents: number | null; planCents: number; messagingUsedCents: number; method: string; missing: string[] };
      discountsCents: number;
      /** Things the figures can't show, in plain words. */
      notes: string[];
      /** Which figure the labor comparison may use: attributed when reliable, otherwise payments, labelled as cash. */
      comparisonBasis: "attributed" | "cash";
    };

export const INVOICES_KEPT = 24;

export function reconcile(input: {
  connected: boolean;
  account: { invoices: InvoiceRow[]; credits: { purchased: { granted: number } } | null; messaging?: { promotional: { remaining: number } } } | null;
  topUps: TopUpRow[];
  charges: ChargeRow[];
  chargesTruncated: boolean;
  retention: RetentionInvoice[];
  from: number;
  to: number;
}): Spending {
  if (!input.connected) return { available: false, why: "Billing isn't available right now, so what you paid can't be shown. Your completed work is still listed." };
  if (!input.account) return { available: false, why: "Your billing record hasn't been read yet. It appears once billing syncs." };
  const { from, to } = input;
  const notes: string[] = ["Invoice totals include sales tax where it was charged; billing's copy doesn't list tax separately."];
  const missing: string[] = [];
  const messagingIds = new Set(input.topUps.map((row) => row.invoiceId).filter((id): id is string => Boolean(id)));
  const usd = input.account.invoices.filter((row) => row.currency.toLowerCase() === "usd");
  if (usd.length !== input.account.invoices.length) notes.push("Invoices in another currency aren't added in.");
  const paid = usd.filter((row) => row.status === "paid");

  // The copy holds the latest invoices only. If the period starts before the oldest one kept, earlier payments may be missing.
  const oldest = input.account.invoices.reduce((min, row) => Math.min(min, row.createdAt), Number.POSITIVE_INFINITY);
  const truncated = input.account.invoices.length >= INVOICES_KEPT && oldest > addMonths(from, -1);
  if (truncated) {
    notes.push(`Billing's copy keeps your latest ${INVOICES_KEPT} invoices, which don't reach back to the start of this period.`);
    missing.push("Invoices before the oldest one kept");
  }

  // ── Payments made ──
  const payments = { totalCents: 0, planCents: 0, creditTopUpCents: 0, messagingTopUpCents: 0, otherCents: 0, refundsCents: 0, invoiceCount: 0 };
  for (const row of paid) {
    if (row.createdAt < from || row.createdAt >= to) continue;
    const kind = classifyInvoice(row, messagingIds);
    payments.invoiceCount += 1;
    if (kind === "plan") payments.planCents += row.cents;
    else if (kind === "credit_top_up") payments.creditTopUpCents += row.cents;
    else if (kind === "messaging_top_up") payments.messagingTopUpCents += row.cents;
    else payments.otherCents += row.cents;
  }
  // Refunds known in the period: messaging top-ups taken back, and plan refunds after a retention offer.
  for (const row of input.topUps) {
    if ((row.status === "refunded" || row.status === "partly_refunded") && row.updatedAt >= from && row.updatedAt < to) payments.refundsCents += row.status === "refunded" ? row.cents : Math.round(unitsToCents(row.clawedBack));
  }
  let discountsCents = 0;
  const planRefunds = new Map<string, number>();
  for (const row of input.retention) {
    if (row.at >= from && row.at < to) {
      payments.refundsCents += row.refundedCents;
      discountsCents += row.discountCents;
    }
    planRefunds.set(row.invoiceId, (planRefunds.get(row.invoiceId) ?? 0) + row.refundedCents);
  }
  payments.totalCents = payments.planCents + payments.creditTopUpCents + payments.messagingTopUpCents + payments.otherCents - payments.refundsCents;
  notes.push("Refunds are included when billing's records show them: messaging top-ups and plan refunds after a retention offer.");

  // ── Cost attributed to the period ──
  let planCents = 0;
  for (const row of paid) {
    if (classifyInvoice(row, messagingIds) !== "plan") continue;
    const start = row.createdAt;
    const end = addMonths(start, 1);
    const overlap = Math.max(0, Math.min(end, to) - Math.max(start, from));
    if (overlap <= 0) continue;
    const net = Math.max(0, row.cents - (planRefunds.get(row.id) ?? 0));
    planCents += (net * overlap) / (end - start);
  }
  let messagingUnits = 0;
  for (const row of input.charges) {
    const at = row.capturedAt ?? row.createdAt;
    if (at < from || at >= to) continue;
    // Captured charges are use; refund and adjustment rows are negative and correct them.
    if (row.state === "captured" || row.state === "refunded" || row.kind === "refund" || row.kind === "adjustment") messagingUnits += row.amount;
  }
  if (input.chargesTruncated) missing.push("Some messaging charges in this period (more than the report reads at once)");
  if ((input.account.messaging?.promotional.remaining ?? 0) > 0) notes.push("Some messaging may have used promotional funds, which you didn't pay for; they're counted as used.");
  // Purchased AI credits are paid when bought; which credits a piece of work used (included or purchased) isn't recorded.
  const boughtCredits = paid.some((row) => classifyInvoice(row, messagingIds) === "credit_top_up" && row.createdAt < to && row.createdAt >= addMonths(from, -12)) || (input.account.credits?.purchased.granted ?? 0) > 0;
  if (boughtCredits) missing.push("Which AI work used purchased credits rather than your plan's included credits");
  const messagingUsedCents = Math.round(unitsToCents(messagingUnits));
  const reliable = !truncated && !boughtCredits && !input.chargesTruncated;
  return {
    available: true,
    currency: "usd",
    payments,
    attributed: {
      reliable,
      totalCents: reliable ? Math.round(planCents) + messagingUsedCents : null,
      planCents: Math.round(planCents),
      messagingUsedCents,
      method: "Each plan invoice is spread evenly over the month it pays for, and only this period's share is counted. Messaging is counted as it is used, not when the balance is bought. Included AI credits are part of the plan.",
      missing,
    },
    discountsCents,
    notes,
    comparisonBasis: reliable ? "attributed" : "cash",
  };
}
