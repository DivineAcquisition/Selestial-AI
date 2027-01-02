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
 *  - Meta, step by step (`metaSteps`): the app's settings, whether Meta answers, which permissions people granted, whether they could
 *    choose an asset, whether Pages send their leads here, and whether anything has actually been through from end to end. Each is
 *    said on its own: a valid app secret proves the first two and nothing after them. Counts only, never whose they are.
 *
 * What it can't check: Meta's App Review and Business Verification, and the Google Cloud project's Google Ads access level. Those
 * show only when an Owner connects a real account (docs/marketing/01-handoff.md).
 */
import { internal } from "./_generated/api";
import { internalAction, internalQuery } from "./_generated/server";
import { claudeKey } from "./lib/ai/claude";
import { activeRateCard, priceOf } from "./lib/billing/rateCards";
import { adsVersion } from "./lib/google/ads";
import { SIMULATED_SITE } from "./lib/marketing/metaSimulator";
import { checkApp, MetaError, metaApp, metaAppSettings, metaRedirectUri } from "./lib/marketing/meta";

import { GRANT_CAPABILITIES, GRANT_LOGIN_CONFIG, GRANT_SCOPES, GRANT_SWITCH, metaAddresses, switchedOnHere, WEBHOOK_TOKEN, type GrantCapability } from "./lib/marketing/metaCapabilities";
import { appLeadSubscription } from "./lib/marketing/metaLeads";

type Check = { ok: true; detail: string } | { ok: false; detail: string };
const SECRETS = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "META_MARKETING_APP_ID", "META_MARKETING_APP_SECRET", "META_APP_ID", "META_APP_SECRET", WEBHOOK_TOKEN, "GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MAILBOX_TOKEN_KEY"] as const;
const VALUES = ["BILLING_RATE_CARD", "MARKETING_MODEL", "META_MARKETING_GRAPH_VERSION", "GOOGLE_ADS_API_VERSION", "CONVEX_SITE_URL", "APP_ORIGIN", ...Object.values(GRANT_SWITCH), ...Object.values(GRANT_LOGIN_CONFIG), "META_MARKETING_LOGIN_CONFIG_REPORTING", "AD_LAUNCHES"] as const;

/** ok: seen to work. missing: a setting or a step of Selestial's. failing: tried and refused. unproven: nothing has shown it yet. off: switched off on purpose. */
type StepState = "ok" | "missing" | "failing" | "unproven" | "off";
type MetaStep = { capability: "reporting" | GrantCapability; step: "configuration" | "provider" | "permissions" | "assets" | "subscription" | "end_to_end"; state: StepState; detail: string };

/** How many connections stand where, across every company. Numbers only: no company, person, Page, form or lead. */
export const metaHealth = internalQuery({
  args: {},
  handler: async (ctx) => {
    const count = { signedIn: 0, lost: 0, proven: 0, withAllScopes: 0, noticesOn: 0, noticesFailing: 0 };
    const out: Record<GrantCapability, typeof count> = { leads: { ...count }, conversions: { ...count }, ads: { ...count } };
    for (const capability of GRANT_CAPABILITIES) {
      const held = out[capability];
      for (const status of ["connected", "needs_attention"] as const) {
        for (const row of await ctx.db.query("marketingMetaGrants").withIndex("by_capability_status", (q) => q.eq("capability", capability).eq("status", status)).take(1000)) {
          if (row.simulated) continue;
          if (status === "connected") held.signedIn += 1;
          else held.lost += 1;
          if (row.provenAt !== undefined) held.proven += 1;
          if (GRANT_SCOPES[capability].every((scope) => row.scopes.includes(scope))) held.withAllScopes += 1;
          if (row.subscription?.state === "on") held.noticesOn += 1;
          else if (row.subscription) held.noticesFailing += 1;
        }
      }
    }
    const reporting = { signedIn: 0, lost: 0, proven: 0 };
    for (const status of ["connected", "needs_attention"] as const) {
      for (const row of await ctx.db.query("marketingConnections").withIndex("by_status", (q) => q.eq("status", status)).take(1000)) {
        if (row.site === SIMULATED_SITE) continue;
        if (status === "connected") reporting.signedIn += 1;
        else reporting.lost += 1;
        if (row.provenAt !== undefined || row.lastReadAt !== undefined) reporting.proven += 1;
      }
    }
    const stuck = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_state_next", (q) => q.eq("state", "failed")).take(500)).length;
    return { ...out, reporting, stuck };
  },
});

export const run = internalAction({
  args: {},
  handler: async (ctx): Promise<{ settings: Record<string, string>; drafting: Check; meta: Check; metaRedirectUri: string; metaAddresses: ReturnType<typeof metaAddresses>; metaSteps: MetaStep[]; google: Check; notChecked: string[] }> => {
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

    // Meta, one step at a time, for each thing Selestial can do with it.
    const health = await ctx.runQuery(internal.marketingSetupCheck.metaHealth, {});
    const metaSteps: MetaStep[] = [];
    const people = (n: number) => `${n} ${n === 1 ? "company" : "companies"}`;
    const appState: StepState = !app ? "missing" : meta.ok ? "ok" : "failing";
    for (const capability of ["reporting", ...GRANT_CAPABILITIES] as const) {
      const say = (step: MetaStep["step"], state: StepState, detail: string) => metaSteps.push({ capability, step, state, detail });
      const on = capability === "reporting" || switchedOnHere(capability);
      const webhookSet = capability !== "leads" || settings[WEBHOOK_TOKEN] === "set";
      if (!on) {
        say("configuration", "off", `${GRANT_SWITCH[capability as GrantCapability]} isn't "on", so this is offered to nobody.`);
        continue;
      }
      say("configuration", app && webhookSet ? "ok" : "missing", !app ? "The Meta app id and secret aren't both set." : webhookSet ? "Everything this needs is set." : `${WEBHOOK_TOKEN} isn't set, so Meta can't check the webhook address.`);
      say("provider", appState, meta.detail);
      const h = health[capability];
      const all = h.signedIn + h.lost;
      const granted = capability === "reporting" ? h.signedIn : health[capability].withAllScopes;
      say("permissions", all === 0 ? "unproven" : granted > 0 ? "ok" : "failing", all === 0 ? "Nobody has finished Meta's sign-in for this yet, so App Review can't be told from here." : `${granted} of ${people(all)} granted everything it asks for.`);
      say("assets", h.signedIn > 0 ? "ok" : h.lost > 0 ? "failing" : "unproven", h.lost ? `${people(h.signedIn)} connected, ${h.lost} that Meta stopped accepting.` : `${people(h.signedIn)} connected.`);
      if (capability === "leads") {
        let own: { state: StepState; detail: string };
        try {
          const subscription = app && meta.ok ? await appLeadSubscription(app) : null;
          const address = metaAddresses()?.leadWebhook ?? "";
          own = !app || !meta.ok ? { state: "unproven", detail: "The app has to answer first." } : !subscription?.leadgen || !subscription.active ? { state: "missing", detail: `The app doesn't get the Page object's leadgen field. In the app's Webhooks settings, choose Page, set the address to ${address} and subscribe to leadgen.` } : subscription.callback !== address ? { state: "failing", detail: `The app sends Page notices to ${subscription.callback || "another address"}, not ${address}.` } : { state: "ok", detail: "The app gets leadgen notices at this deployment's address." };
        } catch (error) {
          own = { state: "failing", detail: error instanceof MetaError ? `Meta wouldn't say where the app sends notices (${error.kind}).` : "Meta couldn't be asked." };
        }
        const pages = `${health.leads.noticesOn} ${health.leads.noticesOn === 1 ? "Page sends" : "Pages send"} their leads${health.leads.noticesFailing ? `, ${health.leads.noticesFailing} don't` : ""}.`;
        say("subscription", own.state === "ok" && health.leads.noticesFailing ? "failing" : own.state, `${own.detail} ${pages}`);
      }
      const stuck = capability === "leads" && health.stuck ? ` ${health.stuck} ${health.stuck === 1 ? "lead needs" : "leads need"} someone.` : "";
      say("end_to_end", h.proven > 0 ? "ok" : "unproven", `${h.proven > 0 ? `Seen to work from end to end for ${people(h.proven)}.` : "Nothing has been through from end to end on this deployment."}${stuck}`);
    }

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
    if (google.ok && !env("GOOGLE_ADS_DEVELOPER_TOKEN")) google = { ok: false, detail: "GOOGLE_ADS_DEVELOPER_TOKEN isn't set, so Selestial keeps Google Ads off. Google no longer reads the value: any text turns it on." };

    return {
      settings,
      drafting,
      meta,
      metaRedirectUri: redirect ?? "CONVEX_SITE_URL isn't an https address, so Meta has nowhere to send the Owner back.",
      /** To copy into the Meta app: docs/marketing/meta-ads-operator-setup.md says where each goes. */
      metaAddresses: metaAddresses(),
      metaSteps,
      google,
      notChecked: [
        "Meta App Review (Advanced Access for each permission) and Business Verification: they show when an Owner outside Selestial's own Meta business connects.",
        "The Google Ads access level of the Google Cloud project behind GOOGLE_CLIENT_ID: see the Google Ads API Overview page in Google Cloud. At Test level only test accounts answer.",
      ],
    };
  },
});
