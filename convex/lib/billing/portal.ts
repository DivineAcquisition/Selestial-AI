/**
 * Stripe's customer billing portal ("Manage billing in Stripe"). Selestial opens it on its own Stripe account for the
 * company's own Stripe customer (convex/billing.ts runIntent), with Autumn's portal link as the fallback.
 */

/** The environment variable naming a portal configuration made in Stripe's dashboard (bpc_…). Optional. */
export const PORTAL_CONFIGURATION_VAR = "STRIPE_PORTAL_CONFIGURATION";

/** The portal configuration to open, or null for Stripe's default one. Anything that isn't a configuration id is ignored. */
export function portalConfiguration(env: Record<string, string | undefined> = process.env): string | null {
  const value = env[PORTAL_CONFIGURATION_VAR]?.trim() ?? "";
  return /^bpc_[A-Za-z0-9]+$/.test(value) ? value : null;
}

/** Only a link to Stripe's own billing portal is followed: never another host, and never plain http. */
export function stripePortalUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "billing.stripe.com";
  } catch {
    return false;
  }
}
