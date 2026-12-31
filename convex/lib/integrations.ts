/**
 * The integrations the Integrations page lists (src/lib/app/integrations.ts), by id, so the server can
 * check a request names one of them. A test keeps the two lists the same.
 *
 * Platforms an owner may be leaving are migration sources, not integrations (convex/lib/migration/sources.ts),
 * and never appear here.
 *
 * `setUp` names the integrations that are built and where each is set up: the page sends people there
 * rather than repeating the setup. Everything else is planned: an Owner can ask for it, which records the
 * company's interest for Selestial and promises no date.
 */
export const INTEGRATION_IDS = [
  "stripe", "square", "quickbooks-payments", "paypal",
  "google-local-services-ads", "google-ads", "meta-lead-ads",
  "google-drive", "google-sheets", "google-calendar", "gmail", "google-business-profile",
  "outlook", "onedrive",
  "yelp", "facebook-reviews",
  "texting-number", "quo", "highlevel",
  "quickbooks-online", "xero",
] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];

/** Built integrations: no request needed, the page links to where they are set up. */
export const BUILT: readonly IntegrationId[] = ["stripe", "square", "gmail", "texting-number", "quo", "highlevel", "google-drive", "google-calendar", "google-business-profile", "google-ads", "google-local-services-ads", "google-sheets", "quickbooks-online"];

export function isIntegrationId(value: string): value is IntegrationId {
  return (INTEGRATION_IDS as readonly string[]).includes(value);
}

/**
 * What each is called, and where the Owner connects or looks after it, for chat to say and link to. The page's own list
 * (src/lib/app/integrations.ts) says the same, and a test keeps them equal. A Google tool opens on its own card.
 */
export const INTEGRATION_PLACES: Record<IntegrationId, { name: string; href: string }> = {
  stripe: { name: "Stripe", href: "/app/finance/setup" },
  square: { name: "Square", href: "/app/finance/setup" },
  "quickbooks-payments": { name: "QuickBooks Payments", href: "/app/settings/integrations" },
  paypal: { name: "PayPal and Venmo", href: "/app/settings/integrations" },
  "google-local-services-ads": { name: "Google Local Services Ads", href: "/app/settings/integrations?tool=ads" },
  "google-ads": { name: "Google Ads", href: "/app/settings/integrations?tool=ads" },
  "meta-lead-ads": { name: "Meta lead ads", href: "/app/agents/marketing/results?view=connections" },
  "google-drive": { name: "Google Drive", href: "/app/settings/integrations?tool=drive" },
  "google-sheets": { name: "Google Sheets", href: "/app/settings/integrations/google-sheets" },
  "google-calendar": { name: "Google Calendar", href: "/app/settings/integrations?tool=calendar" },
  gmail: { name: "Gmail", href: "/app/settings/integrations?tool=gmail" },
  "google-business-profile": { name: "Google Business Profile", href: "/app/settings/integrations?tool=business_profile" },
  outlook: { name: "Microsoft Outlook and 365", href: "/app/settings/integrations" },
  onedrive: { name: "OneDrive", href: "/app/settings/integrations" },
  yelp: { name: "Yelp", href: "/app/settings/integrations" },
  "facebook-reviews": { name: "Facebook recommendations", href: "/app/settings/integrations" },
  "texting-number": { name: "Business texting number", href: "/app/texting" },
  quo: { name: "Quo (formerly OpenPhone)", href: "/app/settings/integrations/quo" },
  highlevel: { name: "HighLevel", href: "/app/settings/integrations/highlevel" },
  "quickbooks-online": { name: "QuickBooks Online", href: "/app/settings/integrations/quickbooks" },
  xero: { name: "Xero", href: "/app/settings/integrations" },
};
