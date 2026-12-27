/**
 * Meta for a cleaning company, one capability at a time (docs/marketing/04-meta-ads.md). Pure.
 *
 * Reading ad results, receiving Instant Form leads, telling Meta what became of a lead, and running paid campaigns are
 * four separate permissions the Owner gives (or doesn't) on their own. Each has its own sign-in, its own stored access,
 * its own switch on the deployment and its own proof that it works. Connecting one never grants another, and "Meta is
 * connected" is never said for all of them at once.
 *
 * Reading results is the existing `ads_read` connection (convex/marketingMeta.ts). Organic posts keep their own
 * connection too (convex/marketingPublishing.ts). The rest are grants (convex/marketingMetaAccess.ts).
 */
import { ADS_SCOPES } from "./metaAds";

type Env = Record<string, string | undefined>;

export const GRANT_CAPABILITIES = ["leads", "conversions", "ads"] as const;
export type GrantCapability = (typeof GRANT_CAPABILITIES)[number];

/**
 * What each asks Meta for. Leads: Meta's lead guides also list a broader ads permission, needed only for the ad and campaign
 * fields on a lead. Selestial doesn't ask for it: the webhook already names the ad, and the read-only reporting
 * connection says which campaign that ad belongs to.
 */
export const GRANT_SCOPES: Record<GrantCapability, readonly string[]> = {
  leads: ["pages_show_list", "pages_read_engagement", "pages_manage_metadata", "pages_manage_ads", "leads_retrieval"],
  conversions: ["ads_read"],
  ads: ADS_SCOPES,
};

/** The deployment switch for each. Off unless it says exactly "on": nothing new reaches Meta until an operator turns it on. */
export const GRANT_SWITCH: Record<GrantCapability, string> = { leads: "META_LEAD_CAPTURE", conversions: "META_CONVERSION_FEEDBACK", ads: "META_ADS_MANAGEMENT" };
/** Optional Facebook Login for Business configuration ids, one per capability. */
export const GRANT_LOGIN_CONFIG: Record<GrantCapability, string> = { leads: "META_MARKETING_LOGIN_CONFIG_LEADS", conversions: "META_MARKETING_LOGIN_CONFIG_CONVERSIONS", ads: "META_MARKETING_LOGIN_CONFIG_ADS" };
export const WEBHOOK_TOKEN = "META_WEBHOOK_VERIFY_TOKEN";

export const switchedOnHere = (capability: GrantCapability, env: Env = process.env): boolean => env[GRANT_SWITCH[capability]]?.trim().toLowerCase() === "on";

/** The kind of asset the Owner picks for each. */
export const GRANT_ASSET: Record<GrantCapability, "page" | "dataset" | "ad_account"> = { leads: "page", conversions: "dataset", ads: "ad_account" };

export const LEAD_WEBHOOK_PATH = "/webhooks/meta/leadgen";
export const DEAUTHORIZE_PATH = "/webhooks/meta/deauthorize";
export const DELETION_PATH = "/webhooks/meta/data-deletion";

/** The fully qualified addresses to register in the Meta app, from this deployment's own origin. */
export function metaAddresses(env: Env = process.env) {
  const site = env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? "";
  if (!/^https:\/\/[^\s/]+$/.test(site)) return null;
  return {
    reportingCallback: `${site}/oauth/meta/callback`,
    publishingCallback: `${site}/oauth/meta/pages/callback`,
    leadWebhook: `${site}${LEAD_WEBHOOK_PATH}`,
    deauthorize: `${site}${DEAUTHORIZE_PATH}`,
    dataDeletion: `${site}${DELETION_PATH}`,
  };
}

// ── What each one is, right now ────────────────────────────────────────────────────────────────────

/**
 * unavailable: this deployment can't offer it. configured: it can, and the company hasn't connected it. connected: the
 * sign-in finished and something is still to choose. awaiting_test: set up, with nothing yet proving it works. active:
 * proven, and recent. delayed: proven once, but not lately, or a step is failing. revoked: Meta stopped accepting the
 * access. disconnected: the Owner turned it off.
 */
export const CAPABILITY_STATES = ["unavailable", "configured", "connected", "awaiting_test", "active", "delayed", "revoked", "disconnected"] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];
export const CAPABILITY_STATE_WORDS: Record<CapabilityState, string> = {
  unavailable: "Not available yet",
  configured: "Not connected",
  connected: "Finish setting up",
  awaiting_test: "Waiting for a test",
  active: "Working",
  delayed: "Delayed",
  revoked: "Access lost",
  disconnected: "Disconnected",
};

export type CapabilityFacts = {
  /** The deployment has what this needs (its app, its switch). */
  offered: boolean;
  link: "none" | "connected" | "needs_attention" | "disconnected";
  /** What the Owner has to choose after signing in is chosen (an ad account, a Page and a form, a dataset). */
  chosen: boolean;
  provenAt: number | null;
  /** The last time it worked, and how long it may go without before it counts as late. Null: never late. */
  lastGoodAt: number | null;
  lateAfterMs: number | null;
  /** A step that is failing now. */
  failing: boolean;
};

export function capabilityState(facts: CapabilityFacts, now: number): CapabilityState {
  // A connection stays told as it is even where the deployment stopped offering it: the Owner may still disconnect it.
  if (facts.link === "needs_attention") return "revoked";
  if (facts.link !== "connected") return !facts.offered ? "unavailable" : facts.link === "disconnected" ? "disconnected" : "configured";
  if (!facts.chosen) return "connected";
  if (facts.provenAt === null) return "awaiting_test";
  if (facts.failing) return "delayed";
  if (facts.lateAfterMs !== null && (facts.lastGoodAt === null || now - facts.lastGoodAt > facts.lateAfterMs)) return "delayed";
  return facts.offered ? "active" : "unavailable";
}

/** Results are read every six hours: two missed reads in a row is late. */
export const REPORTING_LATE_MS = 13 * 60 * 60 * 1000;

/** The end of an id, enough to recognise it. */
export const partialId = (id: string | null | undefined): string | null => (id ? (id.length > 6 ? `…${id.slice(-6)}` : id) : null);
