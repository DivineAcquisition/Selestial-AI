/**
 * This deployment's Marketing setup, checked against the live providers. Run it from the Convex dashboard
 * (Functions, marketingSetupCheck:run, no arguments). It touches no company's records and no ad account:
 *
 *  - the settings Marketing reads: whether each secret is set (never its value), and the non-secret values;
 *  - Meta: Selestial's own app, read with the app's own token, so a wrong app id or secret, or a Graph version Meta
 *    no longer serves, shows here before an Owner tries to connect;
 *  - Google Ads: whether the API version Selestial calls still answers. Without a signed-in Google user it answers
 *    "sign in", which is the expected answer; the developer token is not sent.
 *
 * What it can't check: Meta's App Review and Business Verification, and the developer token's access level. Those
 * show only when an Owner connects a real account (docs/marketing/01-handoff.md).
 */
import { internalAction } from "./_generated/server";
import { claudeKey } from "./lib/ai/claude";
import { activeRateCard, priceOf } from "./lib/billing/rateCards";
import { adsVersion } from "./lib/google/ads";
import { checkApp, MetaError, metaApp, metaAppSettings, metaRedirectUri } from "./lib/marketing/meta";

type Check = { ok: true; detail: string } | { ok: false; detail: string };
const SECRETS = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "META_MARKETING_APP_ID", "META_MARKETING_APP_SECRET", "META_APP_ID", "META_APP_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MAILBOX_TOKEN_KEY"] as const;
const VALUES = ["BILLING_RATE_CARD", "MARKETING_MODEL", "META_MARKETING_GRAPH_VERSION", "GOOGLE_ADS_API_VERSION", "CONVEX_SITE_URL", "APP_ORIGIN"] as const;

export const run = internalAction({
  args: {},
  handler: async () => {
    const env = (name: string) => process.env[name]?.trim() || null;
    const settings: Record<string, string> = {};
    for (const name of SECRETS) settings[name] = env(name) ? "set" : "missing";
    for (const name of VALUES) settings[name] = env(name) ?? "not set";

    const card = activeRateCard();
    const drafting: Check = !card
      ? { ok: false, detail: `No rate card is in force (BILLING_RATE_CARD is ${settings.BILLING_RATE_CARD}), so campaign drafts can't be charged or run.` }
      : priceOf(card, "campaign_generation", 1) === null
        ? { ok: false, detail: `Rate card ${card.version} has no rate for campaign drafts. Set BILLING_RATE_CARD to 2026-12a.` }
        : env("MARKETING_MODEL")?.toLowerCase() !== "claude"
          ? { ok: false, detail: `Drafts are priced at ${priceOf(card, "campaign_generation", 1)} credits, but MARKETING_MODEL isn't "claude", so no writer runs.` }
          : !claudeKey()
            ? { ok: false, detail: "MARKETING_MODEL is claude, but neither OPENROUTER_API_KEY nor ANTHROPIC_API_KEY is set." }
            : { ok: true, detail: `Drafts run on the writer and cost ${priceOf(card, "campaign_generation", 1)} credits (rate card ${card.version}).` };

    const app = metaApp();
    const names = metaAppSettings();
    let meta: Check;
    if (!app)
      meta = {
        ok: false,
        detail:
          env(names.id) && !/^\d{5,20}$/.test(env(names.id)!)
            ? `${names.id} isn't a Meta app id (digits only).`
            : names.id === "META_APP_ID"
              ? "No Meta app is set: set META_APP_ID and META_APP_SECRET (or META_MARKETING_APP_ID and META_MARKETING_APP_SECRET for a separate Marketing app), so Meta can't be connected."
              : "META_MARKETING_APP_ID or META_MARKETING_APP_SECRET is missing, so Meta can't be connected.",
      };
    else {
      try {
        const found = await checkApp(app);
        meta = found.id === app.appId ? { ok: true, detail: `Meta accepted ${names.id} and ${names.secret} for "${found.name}" on Graph ${app.version}.` } : { ok: false, detail: `Meta answered for a different app (${found.id}).` };
      } catch (error) {
        meta = { ok: false, detail: error instanceof MetaError ? `Meta refused the app (${error.kind}): ${error.message}` : "Meta couldn't be asked." };
      }
    }
    const redirect = metaRedirectUri();

    let google: Check;
    const version = adsVersion();
    try {
      const response = await fetch(`https://googleads.googleapis.com/${version}/customers:listAccessibleCustomers`, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
      google =
        response.status === 401 || response.status === 403
          ? { ok: true, detail: `The Google Ads API answers on ${version} and asks for a signed-in Google user, as expected.` }
          : response.status === 404
            ? { ok: false, detail: `Google doesn't serve the Ads API on ${version} any more. Set GOOGLE_ADS_API_VERSION to a current version.` }
            : { ok: false, detail: `The Google Ads API answered ${response.status} on ${version}.` };
    } catch {
      google = { ok: false, detail: "Google couldn't be reached." };
    }
    if (google.ok && !env("GOOGLE_ADS_DEVELOPER_TOKEN")) google = { ok: false, detail: "GOOGLE_ADS_DEVELOPER_TOKEN is missing, so Google Ads results and keyword ideas can't be read." };

    return {
      settings,
      drafting,
      meta,
      metaRedirectUri: redirect ?? "CONVEX_SITE_URL isn't an https address, so Meta has nowhere to send the Owner back.",
      google,
      notChecked: [
        "Meta App Review for ads_read (Advanced Access) and Business Verification: they show when an Owner connects.",
        "The Google Ads developer token's access level (Basic or Standard): it shows on the first results read or keyword ideas.",
      ],
    };
  },
});
