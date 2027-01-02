/**
 * What a verified payment on Selestial's own Stripe account means for acquisition. Pure: the facts come from
 * Stripe's invoice (read back from Stripe, never from a browser) and Selestial's own records.
 *
 *   first_payment       the company's first successful, non-zero plan payment. Exactly one per company, ever:
 *                       a new subscription bought by a company that already paid once (it cancelled and came
 *                       back, or moved from Recruiter to the full platform) is NOT a new customer.
 *   renewal             a later plan payment of the same kind of plan (Stripe's subscription_cycle).
 *   upgrade             a later payment that moved a Recruiter company onto the full platform: expansion of a
 *                       customer already acquired.
 *   plan_change         any other later plan payment (a proration, a move between full plans, a comeback).
 *   credit_purchase     a one-off Selestial Credits top-up.
 *   messaging_purchase  a one-off messaging-balance top-up.
 *   refund / cancellation  recorded from their own events, never as negative purchases.
 *
 * A zero-amount invoice (a 100% discount, a trial) is never a purchase: nothing was paid.
 */
import { CREDIT_PURCHASE_PLANS, isEarlyAutumnPlan } from "../billing/catalog";

export const REVENUE_KINDS = ["first_payment", "renewal", "upgrade", "plan_change", "credit_purchase", "messaging_purchase", "refund", "cancellation"] as const;
export type RevenueKind = (typeof REVENUE_KINDS)[number];

export const PRODUCTS = ["recruiter", "platform", "credits", "messaging", "unknown"] as const;
export type Product = (typeof PRODUCTS)[number];

/** The few invoice facts this needs, as read back from Stripe. */
export type PaidInvoice = {
  invoiceId: string;
  status: string;
  /** Stripe's own reason: subscription_create, subscription_cycle, subscription_update, manual, … */
  billingReason: string | null;
  subscription: boolean;
  /** What was actually charged, in the smallest currency unit, after discounts and credits. */
  amountPaid: number;
  /** Tax on the invoice, when Stripe computed any. */
  tax: number;
  currency: string;
  paidAt: number;
};

/**
 * The amount reported as a purchase's value: what was actually paid, without sales tax (tax is the
 * government's, not revenue). Never a projection, never a list price.
 */
export function reportedValueCents(invoice: Pick<PaidInvoice, "amountPaid" | "tax">): number {
  return Math.max(0, invoice.amountPaid - Math.max(0, invoice.tax));
}

/** Which product an Autumn plan id is. Introductory and early-user prices are the same product. */
export function productOfPlan(autumnPlanId: string | null | undefined): Product {
  if (!autumnPlanId) return "unknown";
  if (autumnPlanId === "recruiter" || autumnPlanId === "recruiter_intro") return "recruiter";
  if (autumnPlanId === "essentials" || autumnPlanId === "operate" || isEarlyAutumnPlan(autumnPlanId) || autumnPlanId === "expand") return "platform";
  if (CREDIT_PURCHASE_PLANS.has(autumnPlanId)) return "credits";
  if (autumnPlanId === "messaging_top_up") return "messaging";
  return "unknown";
}

export type Classification =
  | { kind: RevenueKind; product: Product; reason: string }
  | { kind: null; reason: string };

/**
 * Decides what one paid invoice is.
 *  - `acquiredBefore`: the company already has a first_payment (from Selestial's own acquisition records).
 *  - `paidPlanBefore`: Selestial's billing records show an earlier paid plan invoice (the unpaid-plan ledger
 *    keeps one row per plan invoice), for companies that paid before acquisition records existed.
 *  - `previousProduct`: the plan product of the company's acquisition, when there is one.
 *  - `oneOffProduct`: for a non-subscription invoice, what Selestial's own purchase record says was bought.
 */
export function classifyPaidInvoice(
  invoice: PaidInvoice,
  context: { acquiredBefore: boolean; paidPlanBefore: boolean; planProduct: Product; previousProduct: Product | null; oneOffProduct: Product | null },
): Classification {
  if (invoice.status !== "paid") return { kind: null, reason: `invoice is ${invoice.status}, not paid` };
  if (invoice.amountPaid <= 0) return { kind: null, reason: "nothing was paid" };
  if (!invoice.subscription) {
    if (context.oneOffProduct === "credits") return { kind: "credit_purchase", product: "credits", reason: "one-off credit top-up" };
    if (context.oneOffProduct === "messaging") return { kind: "messaging_purchase", product: "messaging", reason: "one-off messaging top-up" };
    return { kind: null, reason: "one-off invoice that isn't a known top-up" };
  }
  if (context.planProduct !== "recruiter" && context.planProduct !== "platform") return { kind: null, reason: "plan not known yet" };
  if (!context.acquiredBefore && !context.paidPlanBefore) {
    return { kind: "first_payment", product: context.planProduct, reason: `first paid plan invoice (${invoice.billingReason ?? "no reason"})` };
  }
  if (context.previousProduct === "recruiter" && context.planProduct === "platform") return { kind: "upgrade", product: "platform", reason: "Recruiter company moved to the full platform" };
  if (invoice.billingReason === "subscription_cycle") return { kind: "renewal", product: context.planProduct, reason: "subscription renewal" };
  return { kind: "plan_change", product: context.planProduct, reason: `later plan payment (${invoice.billingReason ?? "no reason"})` };
}
