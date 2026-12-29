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
  invoices: "/app/settings/billing?tab=billing",
  usage: "/app/settings/billing?tab=usage",
  messaging: "/app/settings/billing?tab=messaging",
  recruiter_start: "/app/recruiter-start",
  // Setup's plan step (docs/setup/multi-agent-onboarding.md): back to the same setup, which waits for billing to confirm.
  setup: "/app/setup",
} as const;
export type ReturnPage = keyof typeof RETURN_PAGES;
export const RETURN_PAGE_KEYS = ["billing", "invoices", "usage", "messaging", "recruiter_start", "setup"] as const satisfies readonly ReturnPage[];

/**
 * Where an Owner started a purchase. It decides the page a hosted payment returns to (never a browser-supplied
 * address) and the "Return to …" words on the receipt. A low-credit prompt opens the checkout in place, so its
 * hosted fallback returns to AI credits, where the purchase's confirmation is shown.
 */
export const CHECKOUT_ORIGINS = ["usage", "billing", "low_balance", "messaging", "plan"] as const;
export type CheckoutOrigin = (typeof CHECKOUT_ORIGINS)[number];
export function returnPageFor(origin: CheckoutOrigin | undefined): ReturnPage {
  return origin === "usage" || origin === "low_balance" ? "usage" : origin === "messaging" ? "messaging" : origin === "billing" ? "invoices" : "billing";
}

const FALLBACK_ORIGIN = "https://app.selestial.io";

/**
 * The full return address for a purchase. `origin` is the app's configured origin (lib/invitations appOrigin).
 * It names the company the purchase was for: the workspace opens on it, whichever of an Owner's companies was open last
 * (the app only ever opens a company the person belongs to), so what they paid for is on the page they come back to.
 * Recruiter's page and setup also get `checkout=returned`, which keeps them waiting for billing.
 * `outcome` is "left" for a payment page's own Back link. It only chooses words: neither value says anything about payment.
 */
export function purchaseReturnUrl(origin: string | null, page: ReturnPage | undefined, intentId: string, companyId?: string, outcome: "returned" | "left" = "returned"): string {
  const base = origin && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin) ? origin : origin && /^http:\/\/localhost(:\d+)?$/i.test(origin) ? origin : FALLBACK_ORIGIN;
  const key = page ?? "billing";
  const path = RETURN_PAGES[key] ?? RETURN_PAGES.billing;
  const waits = (key === "recruiter_start" || key === "setup") && companyId ? "&checkout=returned" : "";
  const company = companyId ? `&company=${encodeURIComponent(companyId)}` : "";
  return `${base}${path}${path.includes("?") ? "&" : "?"}billing=${outcome}&purchase=${encodeURIComponent(intentId)}${waits}${company}`;
}
