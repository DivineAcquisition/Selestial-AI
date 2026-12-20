/**
 * Words and numbers the checkout shows. Amounts come from billing in cents and are always shown to the cent, so the
 * total on the Pay button is the same string as the total in the order summary.
 */
import type { CheckoutOrigin } from "../../../../../convex/lib/billing/returns";

export function price(cents: number, currency = "usd"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
}

export const credits = (value: number) => value.toLocaleString("en-US");

export const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay", cartes_bancaires: "Cartes Bancaires" };

/** "Visa •••• 4242": brand and last four only. Stripe Link and bank accounts read as what they are. */
export function methodName(method: { brand: string; last4: string }): string {
  if (method.brand === "link") return "Stripe Link";
  if (method.brand === "bank") return `Bank account •••• ${method.last4}`;
  const brand = BRANDS[method.brand] ?? method.brand.charAt(0).toUpperCase() + method.brand.slice(1);
  return `${brand} •••• ${method.last4}`;
}

export const expiry = (method: { expMonth: number; expYear: number }) => `${String(method.expMonth).padStart(2, "0")}/${String(method.expYear % 100).padStart(2, "0")}`;

/** Where "Return to …" goes back to. The checkout opens in place, so returning closes it on that page. */
export const ORIGIN_LABEL: Record<CheckoutOrigin, string> = { usage: "Usage", billing: "Billing", low_balance: "your work", messaging: "Messaging", plan: "Plan" };
