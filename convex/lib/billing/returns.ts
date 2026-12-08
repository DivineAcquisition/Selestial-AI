/**
 * Where an Owner comes back to after a payment page, the billing portal or a card update. A purchase names
 * one of these pages by key; the address is built here, on the server, from the app's own origin. Nothing a
 * browser sends can become a redirect target, so a payment page can only ever return into Selestial.
 *
 * Coming back proves nothing about payment: every page below shows "Confirming your payment" and asks
 * billing again (convex/billing.ts refresh) until Autumn's own record shows the plan or the paid invoice.
 */
export const RETURN_PAGES = {
  billing: "/app/settings/billing",
  recruiter_start: "/app/recruiter-start",
} as const;
export type ReturnPage = keyof typeof RETURN_PAGES;
export const RETURN_PAGE_KEYS = ["billing", "recruiter_start"] as const satisfies readonly ReturnPage[];

const FALLBACK_ORIGIN = "https://app.selestial.io";

/** The full return address for a purchase. `origin` is the app's configured origin (lib/invitations appOrigin). */
export function purchaseReturnUrl(origin: string | null, page: ReturnPage | undefined, intentId: string): string {
  const base = origin && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin) ? origin : origin && /^http:\/\/localhost(:\d+)?$/i.test(origin) ? origin : FALLBACK_ORIGIN;
  const path = RETURN_PAGES[page ?? "billing"] ?? RETURN_PAGES.billing;
  return `${base}${path}?billing=returned&purchase=${encodeURIComponent(intentId)}`;
}
