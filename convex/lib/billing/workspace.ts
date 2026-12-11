/**
 * The billing workspace's reading of Stripe (convex/billingWorkspace.ts). Selestial's subscription is billed by Autumn on
 * Selestial's own Stripe account: plans, credit packs and messaging funds are Autumn's purchases, and their invoices are
 * Stripe's. This file only reads those objects into the few fields the Owner sees. It never creates a charge of its own,
 * so a purchase can never be paid in Stripe without Autumn knowing about it.
 *
 * Kept from a payment method: its kind, brand, last four digits, expiry, and whether it is the default. Kept from an
 * invoice: its number, dates, amounts, lines, and Stripe's own PDF and payment page. Nothing else.
 */
import { v } from "convex/values";

import { cardFactsOf, paymentMethodFactsOf, type RawBillingCustomer } from "../finance/stripe";

const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" ? (value as Record<string, unknown>) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const idOf = (value: unknown): string | null => str(value) ?? str(obj(value)?.id);
const clip = (value: unknown, max: number) => (str(value) ?? "").slice(0, max);

export const methodValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("card"), v.literal("link"), v.literal("bank")),
  brand: v.string(),
  last4: v.string(),
  expMonth: v.union(v.number(), v.null()),
  expYear: v.union(v.number(), v.null()),
  isDefault: v.boolean(),
});
export type MethodRow = typeof methodValidator.type;

export const addressValidator = v.object({ line1: v.string(), line2: v.string(), city: v.string(), state: v.string(), postalCode: v.string(), country: v.string() });
export const taxIdValidator = v.object({ id: v.string(), type: v.string(), value: v.string() });
/**
 * `language` and `reference` are the receipt preferences Stripe keeps per customer: the language of invoices and
 * receipts (preferred_locales; "" is the account default) and a reference, such as a PO number, printed on each one
 * (an invoice custom field). Receipts themselves are Stripe's, sent to the billing email.
 */
export const detailsValidator = v.object({ name: v.string(), email: v.string(), address: addressValidator, taxIds: v.array(taxIdValidator), language: v.optional(v.string()), reference: v.optional(v.string()) });
export type BillingDetails = typeof detailsValidator.type;

/** A payment method as the workspace shows it, or null for one Stripe could charge but Selestial can't describe. */
export function methodRow(method: unknown, defaultId: string | null): MethodRow | null {
  const id = str(obj(method)?.id);
  if (!id) return null;
  const card = cardFactsOf(method);
  if (card) return { id, kind: "card", brand: card.brand, last4: card.last4, expMonth: card.expMonth, expYear: card.expYear, isDefault: id === defaultId };
  const other = paymentMethodFactsOf(method);
  if (!other) return null;
  return { id, kind: other.brand === "link" ? "link" : "bank", brand: other.brand, last4: other.last4, expMonth: null, expYear: null, isDefault: id === defaultId };
}

/** The customer's saved methods, the default first. */
export function methodRows(methods: unknown[], defaultMethod: unknown): MethodRow[] {
  const defaultId = idOf(defaultMethod);
  const rows = methods.map((method) => methodRow(method, defaultId)).filter((row): row is MethodRow => row !== null);
  // A default that isn't in the list (Stripe lists only attached methods; it is always one of them, but be safe).
  if (defaultId && !rows.some((row) => row.id === defaultId)) {
    const row = methodRow(defaultMethod, defaultId);
    if (row) rows.unshift(row);
  }
  return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

export function detailsOf(customer: RawBillingCustomer): BillingDetails {
  const address = customer.address ?? {};
  return {
    name: clip(customer.name, 200),
    email: clip(customer.email, 200),
    address: { line1: clip(address.line1, 200), line2: clip(address.line2, 200), city: clip(address.city, 120), state: clip(address.state, 120), postalCode: clip(address.postal_code, 30), country: clip(address.country, 2).toUpperCase() },
    taxIds: (customer.tax_ids?.data ?? []).slice(0, 10).map((row) => ({ id: clip(row.id, 80), type: clip(row.type, 40), value: clip(row.value, 80) })),
    language: (RECEIPT_LANGUAGES as readonly string[]).includes(customer.preferred_locales?.[0] ?? "") ? customer.preferred_locales![0] : "",
    reference: clip(customer.invoice_settings?.custom_fields?.find((row) => row.name === REFERENCE_FIELD)?.value, REFERENCE_MAX),
  };
}

/** Languages Stripe writes invoices and receipts in that the form offers; "" is the account's default. */
export const RECEIPT_LANGUAGES = ["", "en", "es", "fr"] as const;
/** The invoice custom field the reference is printed under. */
export const REFERENCE_FIELD = "Reference";
export const REFERENCE_MAX = 60;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The tax ID types the form offers. Stripe checks the number itself. */
export const TAX_ID_TYPES = ["us_ein", "ca_bn", "ca_gst_hst", "eu_vat", "gb_vat", "au_abn"] as const;

/** What the Owner typed, trimmed and checked, or the words for what is wrong. */
export function checkDetails(input: { name: string; email: string; address: BillingDetails["address"]; language?: string; reference?: string }): { ok: true; details: { name: string; email: string; address: BillingDetails["address"]; language: string; reference: string } } | { ok: false; problem: string } {
  const t = (value: string, max: number) => value.trim().slice(0, max);
  const name = t(input.name, 200);
  const email = t(input.email, 200).toLowerCase();
  const address = { line1: t(input.address.line1, 200), line2: t(input.address.line2, 200), city: t(input.address.city, 120), state: t(input.address.state, 120), postalCode: t(input.address.postalCode, 30), country: t(input.address.country, 2).toUpperCase() };
  if (!name) return { ok: false, problem: "Add the business name to print on invoices." };
  if (!EMAIL.test(email)) return { ok: false, problem: "Add the email address invoices and receipts go to." };
  if (!/^[A-Z]{2}$/.test(address.country)) return { ok: false, problem: "Choose the billing country." };
  // Sales tax is worked out from the address, so it must be whole enough to place.
  if (!address.line1 || !address.postalCode) return { ok: false, problem: "Add the street address and postal code. Sales tax is worked out from them." };
  const language = (input.language ?? "").trim();
  if (!(RECEIPT_LANGUAGES as readonly string[]).includes(language)) return { ok: false, problem: "Choose a language for invoices and receipts." };
  const reference = t(input.reference ?? "", 200);
  if (reference.length > REFERENCE_MAX) return { ok: false, problem: `Keep the reference to ${REFERENCE_MAX} characters.` };
  return { ok: true, details: { name, email, address, language, reference } };
}

export const invoiceLineValidator = v.object({ label: v.string(), cents: v.number(), quantity: v.union(v.number(), v.null()), periodStart: v.union(v.number(), v.null()), periodEnd: v.union(v.number(), v.null()) });
export const invoiceFields = {
  invoiceId: v.string(),
  number: v.union(v.string(), v.null()),
  createdAt: v.number(),
  status: v.string(),
  /** What it was for, in words: "Monthly subscription", "AI credit purchase", … */
  label: v.string(),
  currency: v.string(),
  subtotalCents: v.number(),
  discountCents: v.number(),
  taxCents: v.number(),
  totalCents: v.number(),
  paidCents: v.number(),
  dueCents: v.number(),
  /** Credited back after payment (credit notes, which is how Stripe records an invoice refund). */
  refundedCents: v.number(),
  periodStart: v.union(v.number(), v.null()),
  periodEnd: v.union(v.number(), v.null()),
  dueAt: v.union(v.number(), v.null()),
  lines: v.array(invoiceLineValidator),
  pdfUrl: v.union(v.string(), v.null()),
  hostedUrl: v.union(v.string(), v.null()),
};
export const invoiceValidator = v.object(invoiceFields);
export type InvoiceRow = typeof invoiceValidator.type;

const secs = (value: unknown): number | null => (typeof value === "number" && value > 0 ? value * 1000 : null);
const STRIPE_URL = /^https:\/\/(invoice|pay|files)\.stripe\.com\//;
const stripeUrl = (value: unknown) => {
  const url = str(value);
  return url && STRIPE_URL.test(url) ? url.slice(0, 2000) : null;
};

/** What the invoice was for, from Stripe's reason and its first line. */
function labelOf(invoice: Record<string, unknown>, lines: InvoiceRow["lines"]): string {
  const reason = str(invoice.billing_reason);
  const text = lines.map((line) => line.label.toLowerCase()).join(" ");
  if (reason === "subscription_cycle") return "Monthly subscription";
  if (reason === "subscription_create") return "New subscription";
  if (reason === "subscription_update") return "Plan change";
  if (/messag/.test(text)) return "Messaging balance";
  if (/credit/.test(text)) return "AI credit purchase";
  return lines[0]?.label || "Invoice";
}

/** One Stripe invoice as the workspace shows it, or null for anything that isn't one. */
export function invoiceRow(raw: unknown): InvoiceRow | null {
  const invoice = obj(raw);
  const invoiceId = str(invoice?.id);
  if (!invoice || !invoiceId || !invoiceId.startsWith("in_")) return null;
  const lineData = obj(invoice.lines)?.data;
  const lines = (Array.isArray(lineData) ? lineData : []).slice(0, 25).map((row) => {
    const line = obj(row) ?? {};
    const period = obj(line.period);
    return { label: clip(line.description, 200) || "Charge", cents: num(line.amount), quantity: typeof line.quantity === "number" ? line.quantity : null, periodStart: secs(period?.start), periodEnd: secs(period?.end) };
  });
  const discounts = obj(invoice)?.total_discount_amounts;
  const discountCents = (Array.isArray(discounts) ? discounts : []).reduce((sum: number, row) => sum + num(obj(row)?.amount), 0);
  // `tax` on older API versions, `total_taxes` on newer ones.
  const taxes = invoice.total_taxes;
  const taxCents = typeof invoice.tax === "number" ? invoice.tax : (Array.isArray(taxes) ? taxes : []).reduce((sum: number, row) => sum + num(obj(row)?.amount), 0);
  return {
    invoiceId,
    number: str(invoice.number)?.slice(0, 60) ?? null,
    createdAt: secs(invoice.created) ?? 0,
    status: clip(invoice.status, 30) || "draft",
    label: labelOf(invoice, lines),
    currency: clip(invoice.currency, 3) || "usd",
    subtotalCents: num(invoice.subtotal),
    discountCents,
    taxCents,
    totalCents: num(invoice.total),
    paidCents: num(invoice.amount_paid),
    dueCents: num(invoice.amount_remaining),
    refundedCents: num(invoice.post_payment_credit_notes_amount),
    periodStart: secs(invoice.period_start),
    periodEnd: secs(invoice.period_end),
    dueAt: secs(invoice.due_date),
    lines,
    pdfUrl: stripeUrl(invoice.invoice_pdf),
    hostedUrl: stripeUrl(invoice.hosted_invoice_url),
  };
}

/** The PaymentIntent's client secret on an invoice fetched for payment, under either API version's field. */
export function invoicePaymentSecret(raw: unknown): { paymentIntentId: string; clientSecret: string; status: string } | null {
  const invoice = obj(raw);
  const direct = obj(invoice?.payment_intent);
  const listed = obj(invoice?.payments)?.data;
  const fromList = (Array.isArray(listed) ? listed : []).map((row) => obj(obj(obj(row)?.payment)?.payment_intent)).find((row) => row && str(row.client_secret));
  const intent = direct && str(direct.client_secret) ? direct : fromList;
  const paymentIntentId = str(intent?.id);
  const clientSecret = str(intent?.client_secret);
  return paymentIntentId && clientSecret ? { paymentIntentId, clientSecret, status: clip(intent?.status, 40) } : null;
}

export type InvoiceCategory = "subscriptions" | "credits" | "messaging" | "other";

/** What an invoice paid for, from the label `invoiceRow` gives it: the staff finance workspace's columns. */
export function categoryOf(label: string): InvoiceCategory {
  if (label === "Monthly subscription" || label === "New subscription" || label === "Plan change") return "subscriptions";
  if (label === "Messaging balance") return "messaging";
  if (label === "AI credit purchase") return "credits";
  return "other";
}
