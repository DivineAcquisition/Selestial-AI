/**
 * Meta, read only, for Marketing: sign-in with the `ads_read` permission and nothing else, the ad accounts that
 * person can read, daily Insights for the campaigns an Owner said they launched, and each campaign's delivery
 * status as Meta reports it. Every call is a GET except the token exchange at sign-in, which changes nothing in an
 * ad account. There is no call here that creates, edits, pauses, starts or budgets anything.
 *
 * NOT VERIFIED against the live API in this build. It is written to the Graph API (v27.0 unless
 * META_MARKETING_GRAPH_VERSION says otherwise) and tested against a fake. Reading other businesses' ad accounts
 * with `ads_read` needs Meta App Review (Advanced Access) and Business Verification; until both are granted,
 * connecting fails and results are entered by hand or imported from a CSV.
 */
import type { PlatformStatus } from "./spec";

export type Fetch = typeof fetch;
export const META_SCOPES = ["ads_read"] as const;
export const DEFAULT_GRAPH_VERSION = "v27.0";

export class MetaError extends Error {
  constructor(
    readonly kind: "not_configured" | "auth" | "forbidden" | "not_found" | "rate_limited" | "invalid" | "server",
    message: string,
  ) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limited" || this.kind === "server";
  }
}

export type MetaApp = { appId: string; appSecret: string; version: string };

/**
 * Which settings hold the Meta app. A separate Marketing app (META_MARKETING_APP_ID and META_MARKETING_APP_SECRET)
 * when either of those is set; otherwise the Meta app the deployment already has (META_APP_ID and META_APP_SECRET).
 * The two pairs are never mixed, so a half-set Marketing pair shows as missing rather than borrowing a secret.
 */
export function metaAppSettings(): { id: string; secret: string } {
  const marketing = process.env.META_MARKETING_APP_ID?.trim() || process.env.META_MARKETING_APP_SECRET?.trim();
  return marketing ? { id: "META_MARKETING_APP_ID", secret: "META_MARKETING_APP_SECRET" } : { id: "META_APP_ID", secret: "META_APP_SECRET" };
}

/** The deployment's Meta app for Marketing reporting, or null when it isn't set up. */
export function metaApp(): MetaApp | null {
  const names = metaAppSettings();
  const appId = process.env[names.id]?.trim();
  const appSecret = process.env[names.secret]?.trim();
  if (!appId || !appSecret || !/^\d{5,20}$/.test(appId)) return null;
  const version = process.env.META_MARKETING_GRAPH_VERSION?.trim();
  return { appId, appSecret, version: version && /^v\d{2}\.\d$/.test(version) ? version : DEFAULT_GRAPH_VERSION };
}

/** Where Meta sends the browser back: this deployment's own HTTP address. */
export function metaRedirectUri(): string | null {
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site && /^https:\/\/[^\s/]+$/.test(site) ? `${site}/oauth/meta/callback` : null;
}

export function metaAuthUrl(app: MetaApp, input: { redirectUri: string; state: string }): string {
  const params = new URLSearchParams({ client_id: app.appId, redirect_uri: input.redirectUri, state: input.state, response_type: "code", scope: META_SCOPES.join(",") });
  return `https://www.facebook.com/${app.version}/dialog/oauth?${params}`;
}

const GRAPH = (app: MetaApp) => `https://graph.facebook.com/${app.version}`;

/** Meta recommends proving each call with the app secret, so a stolen token alone can't be used from elsewhere. */
async function proof(app: MetaApp, token: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(app.appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)));
  return [...signature].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function redact(text: string): string {
  return text.replace(/(access_token|client_secret|appsecret_proof|fb_exchange_token)=[^&\s"]+/g, "$1=[redacted]").replace(/EAA[\w-]{10,}/g, "[redacted]").slice(0, 300);
}

async function graphGet<T>(app: MetaApp, path: string, params: Record<string, string>, token: string | null, fetcher: Fetch = fetch): Promise<T> {
  const query = new URLSearchParams(params);
  if (token) {
    query.set("access_token", token);
    query.set("appsecret_proof", await proof(app, token));
  }
  let response: Response;
  try {
    response = await fetcher(`${GRAPH(app)}${path}?${query}`, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new MetaError("server", "Meta could not be reached.");
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string; code?: number; error_subcode?: number } } | null;
  if (!response.ok || body?.error) {
    const code = body?.error?.code;
    const message = redact(body?.error?.message ?? `HTTP ${response.status}`);
    if (code === 190 || response.status === 401) throw new MetaError("auth", `Meta no longer accepts this connection: ${message}`);
    if (code === 10 || code === 200 || (code !== undefined && code >= 200 && code < 300) || response.status === 403) throw new MetaError("forbidden", `Meta refused: ${message}`);
    if (code === 4 || code === 17 || code === 32 || code === 613 || response.status === 429) throw new MetaError("rate_limited", "Meta asked Selestial to slow down. It will try again later.");
    if (code === 100 && /does not exist|cannot be loaded/i.test(message)) throw new MetaError("not_found", message);
    if (response.status >= 500) throw new MetaError("server", `Meta had a problem: ${message}`);
    throw new MetaError("invalid", message);
  }
  return body as T;
}

/**
 * Selestial's own Meta app, read with the app's own token: whether the app id and secret are right and the Graph
 * version answers. It reads no person's or business's data.
 */
export async function checkApp(app: MetaApp, fetcher?: Fetch): Promise<{ id: string; name: string }> {
  const body = await graphGet<{ id?: string; name?: string }>(app, `/${app.appId}`, { fields: "id,name" }, `${app.appId}|${app.appSecret}`, fetcher);
  return { id: String(body.id ?? ""), name: (body.name ?? "").slice(0, 120) };
}

/** The code from the sign-in page for a long-lived user token (about 60 days). Changes nothing in an ad account. */
export async function exchangeCode(app: MetaApp, code: string, redirectUri: string, fetcher?: Fetch): Promise<{ token: string; expiresAt: number | null }> {
  const short = await graphGet<{ access_token?: string }>(app, "/oauth/access_token", { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code }, null, fetcher);
  if (!short.access_token) throw new MetaError("auth", "Meta didn't return access.");
  const long = await graphGet<{ access_token?: string; expires_in?: number }>(app, "/oauth/access_token", { grant_type: "fb_exchange_token", client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: short.access_token }, null, fetcher);
  const token = long.access_token ?? short.access_token;
  return { token, expiresAt: long.expires_in ? Date.now() + long.expires_in * 1000 : null };
}

/** Who signed in, and which permissions they actually granted. */
export async function whoAndScopes(app: MetaApp, token: string, fetcher?: Fetch): Promise<{ id: string; name: string; granted: string[] }> {
  const me = await graphGet<{ id?: string; name?: string }>(app, "/me", { fields: "id,name" }, token, fetcher);
  const permissions = await graphGet<{ data?: { permission?: string; status?: string }[] }>(app, "/me/permissions", {}, token, fetcher);
  return { id: String(me.id ?? ""), name: (me.name ?? "").slice(0, 120), granted: (permissions.data ?? []).filter((p) => p.status === "granted" && p.permission).map((p) => p.permission!) };
}

/** The ad accounts this person can read. */
export async function adAccounts(app: MetaApp, token: string, fetcher?: Fetch): Promise<{ id: string; name: string; currency?: string }[]> {
  const body = await graphGet<{ data?: { id?: string; account_id?: string; name?: string; currency?: string }[] }>(app, "/me/adaccounts", { fields: "account_id,name,currency", limit: "50" }, token, fetcher);
  return (body.data ?? [])
    .filter((row) => row.account_id && /^\d{3,20}$/.test(row.account_id))
    .map((row) => ({ id: row.account_id!, name: (row.name ?? "").slice(0, 120), ...(row.currency ? { currency: row.currency.slice(0, 3) } : {}) }))
    .slice(0, 50);
}

export const metaCampaignIds = (ids: readonly string[]) => [...new Set(ids.map((id) => id.replace(/\D/g, "")).filter((id) => id.length >= 5 && id.length <= 25))].slice(0, 50);

/** What Meta counts as a lead, across instant forms and site leads. Never added to what Selestial matched. */
const LEAD_ACTIONS = new Set(["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead", "leadgen_grouped"]);

export type MetaDaily = { externalCampaignId: string; day: string; spendCents: number; impressions: number; clicks: number; platformLeads: number };

/** Daily Insights for each campaign from `since` to `until` (YYYY-MM-DD, the ad account's time zone). */
export async function campaignInsights(app: MetaApp, token: string, ids: readonly string[], since: string, until: string, fetcher?: Fetch): Promise<MetaDaily[]> {
  const out: MetaDaily[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new MetaError("invalid", "The dates to read are not valid.");
  for (const id of metaCampaignIds(ids)) {
    const body = await graphGet<{ data?: { campaign_id?: string; date_start?: string; spend?: string; impressions?: string; clicks?: string; inline_link_clicks?: string; actions?: { action_type?: string; value?: string }[] }[] }>(
      app,
      `/${id}/insights`,
      { fields: "campaign_id,spend,impressions,clicks,inline_link_clicks,actions", time_increment: "1", time_range: JSON.stringify({ since, until }), limit: "100" },
      token,
      fetcher,
    );
    for (const row of body.data ?? []) {
      if (!row.date_start || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start)) continue;
      const leads = (row.actions ?? []).filter((a) => a.action_type && LEAD_ACTIONS.has(a.action_type)).reduce((max, a) => Math.max(max, Number(a.value ?? 0)), 0);
      out.push({
        externalCampaignId: id,
        day: row.date_start,
        spendCents: Math.max(0, Math.round(Number(row.spend ?? 0) * 100)),
        impressions: Math.max(0, Math.round(Number(row.impressions ?? 0))),
        clicks: Math.max(0, Math.round(Number(row.inline_link_clicks ?? row.clicks ?? 0))),
        platformLeads: Math.max(0, Math.round(leads)),
      });
    }
  }
  return out;
}

const META_STATUS: Record<string, PlatformStatus> = { ACTIVE: "active", PAUSED: "paused", CAMPAIGN_PAUSED: "paused", ADSET_PAUSED: "paused", DELETED: "ended", ARCHIVED: "ended", IN_PROCESS: "active", WITH_ISSUES: "active", PENDING_REVIEW: "unknown", DISAPPROVED: "unknown" };

/** Each campaign's delivery status as Meta reports it. A campaign Meta doesn't return is "not found". */
export async function campaignStatuses(app: MetaApp, token: string, ids: readonly string[], fetcher?: Fetch): Promise<Map<string, { status: PlatformStatus; detail: string }>> {
  const wanted = metaCampaignIds(ids);
  const out = new Map<string, { status: PlatformStatus; detail: string }>();
  if (!wanted.length) return out;
  let body: Record<string, { id?: string; name?: string; effective_status?: string; status?: string; stop_time?: string }> = {};
  try {
    body = await graphGet(app, "/", { ids: wanted.join(","), fields: "name,effective_status,status,stop_time" }, token, fetcher);
  } catch (error) {
    if (!(error instanceof MetaError) || error.kind !== "not_found") throw error;
  }
  for (const id of wanted) {
    const row = body[id];
    if (!row) {
      out.set(id, { status: "not_found", detail: "Meta didn't return this campaign id for the connected person." });
      continue;
    }
    const ended = row.stop_time && Date.parse(row.stop_time) < Date.now();
    const status: PlatformStatus = ended ? "ended" : (META_STATUS[row.effective_status ?? ""] ?? "unknown");
    out.set(id, { status, detail: [row.name, row.effective_status && `delivery ${row.effective_status}`].filter(Boolean).join(" · ").slice(0, 200) });
  }
  return out;
}
