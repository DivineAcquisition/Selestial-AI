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
  return dialogUrl(app, { ...input, scopes: META_SCOPES, configId: process.env.META_MARKETING_LOGIN_CONFIG_REPORTING });
}

/**
 * Meta's sign-in page for a set of permissions. When the operator made a Facebook Login for Business configuration for
 * them, its id is sent instead of the list: Meta then asks for exactly what the configuration names.
 */
export function dialogUrl(app: MetaApp, input: { redirectUri: string; state: string; scopes: readonly string[]; configId?: string; rerequest?: boolean }): string {
  const config = input.configId?.trim();
  const params = new URLSearchParams({ client_id: app.appId, redirect_uri: input.redirectUri, state: input.state, response_type: "code", ...(config && /^\d{5,25}$/.test(config) ? { config_id: config } : { scope: input.scopes.join(","), ...(input.rerequest ? { auth_type: "rerequest" } : {}) }) });
  return `https://www.facebook.com/${app.version}/dialog/oauth?${params}`;
}

const GRAPH = (app: MetaApp) => `https://graph.facebook.com/${app.version}`;

/** Meta recommends proving each call with the app secret, so a stolen token alone can't be used from elsewhere. */
export async function proof(app: MetaApp, token: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(app.appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)));
  return [...signature].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function redact(text: string): string {
  return text.replace(/(access_token|client_secret|appsecret_proof|fb_exchange_token)=[^&\s"]+/g, "$1=[redacted]").replace(/EAA[\w-]{10,}/g, "[redacted]").slice(0, 300);
}

export type GraphFailure = { error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean } } | null;

/** One Graph API failure, as what Selestial does about it. The words never carry a token. */
export function metaFailure(status: number, body: GraphFailure): MetaError {
  const code = body?.error?.code;
  const message = redact(body?.error?.message ?? `HTTP ${status}`);
  if (code === 190 || status === 401) return new MetaError("auth", `Meta no longer accepts this connection: ${message}`);
  if (code === 10 || code === 200 || (code !== undefined && code >= 200 && code < 300) || status === 403) return new MetaError("forbidden", `Meta refused: ${message}`);
  // 80000 to 80014 are Meta's per-business-use-case limits (ads insights, ads management, Pages, lead retrieval).
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code !== undefined && code >= 80000 && code <= 80014) || status === 429) return new MetaError("rate_limited", "Meta asked Selestial to slow down. It will try again later.");
  if (code === 100 && /does not exist|cannot be loaded/i.test(message)) return new MetaError("not_found", message);
  if (status >= 500 || body?.error?.is_transient === true) return new MetaError("server", `Meta had a problem: ${message}`);
  return new MetaError("invalid", message);
}

export async function graphGet<T>(app: MetaApp, path: string, params: Record<string, string>, token: string | null, fetcher: Fetch = fetch): Promise<T> {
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
  const body = (await response.json().catch(() => null)) as GraphFailure;
  if (!response.ok || body?.error) throw metaFailure(response.status, body);
  return body as T;
}

type Paged<T> = { data?: T[]; paging?: { cursors?: { after?: string }; next?: string } };

/** Every page of a list, by cursor, up to a bound. `complete` is false when the bound stopped it: nothing is assumed about the rest. */
export async function graphPages<T>(app: MetaApp, path: string, params: Record<string, string>, token: string, options: { maxPages: number; fetcher?: Fetch }): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  let after: string | undefined;
  for (let page = 0; page < options.maxPages; page += 1) {
    const body: Paged<T> = await graphGet<Paged<T>>(app, path, { ...params, ...(after ? { after } : {}) }, token, options.fetcher);
    rows.push(...(body.data ?? []));
    after = body.paging?.next ? body.paging.cursors?.after : undefined;
    if (!after) return { rows, complete: true };
  }
  return { rows, complete: false };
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

/** Meta's account_status numbers that mean ads can't run now. 1 is active, 9 in a grace period. */
const ACCOUNT_STATUS: Record<number, string> = { 1: "active", 2: "disabled", 3: "unsettled", 7: "in review", 8: "settlement pending", 9: "in a grace period", 100: "closing", 101: "closed" };

export type AdAccount = { id: string; name: string; currency?: string; timezone?: string; business?: string; status?: string };

/** Every ad account this person can read, page by page, with what tells one from another. */
export async function adAccounts(app: MetaApp, token: string, fetcher?: Fetch): Promise<AdAccount[]> {
  const { rows } = await graphPages<{ account_id?: string; name?: string; currency?: string; timezone_name?: string; account_status?: number; business_name?: string }>(app, "/me/adaccounts", { fields: "account_id,name,currency,timezone_name,account_status,business_name", limit: "50" }, token, { maxPages: 4, fetcher });
  return rows
    .filter((row) => row.account_id && /^\d{3,20}$/.test(row.account_id))
    .map((row) => ({
      id: row.account_id!,
      name: (row.name ?? "").slice(0, 120),
      ...(row.currency ? { currency: row.currency.slice(0, 3) } : {}),
      ...(row.timezone_name ? { timezone: row.timezone_name.slice(0, 60) } : {}),
      ...(row.business_name ? { business: row.business_name.slice(0, 120) } : {}),
      ...(typeof row.account_status === "number" ? { status: ACCOUNT_STATUS[row.account_status] ?? "unknown" } : {}),
    }))
    .slice(0, 200);
}

export const metaCampaignIds = (ids: readonly string[]) => [...new Set(ids.map((id) => id.replace(/\D/g, "")).filter((id) => id.length >= 5 && id.length <= 25))].slice(0, 50);

/** What Meta counts as a lead, across instant forms and site leads. Never added to what Selestial matched. */
const LEAD_ACTIONS = new Set(["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead", "leadgen_grouped"]);
/** Meta reports the same leads under several overlapping action types, so the largest one is taken and they are never summed. */
const leadsIn = (actions: { action_type?: string; value?: string }[] | undefined): number => (actions ?? []).filter((a) => a.action_type && LEAD_ACTIONS.has(a.action_type)).reduce((max, a) => Math.max(max, Number(a.value ?? 0) || 0), 0);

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
      const leads = leadsIn(row.actions);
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

// ── The whole ad account: which campaigns exist, and what they reported (convex/marketingAdCampaigns.ts) ────

const ACCOUNT = /^\d{3,20}$/;
const accountPath = (accountId: string) => {
  if (!ACCOUNT.test(accountId)) throw new MetaError("invalid", "That is not an ad account.");
  return `/act_${accountId}`;
};

export type MetaCampaign = { id: string; name: string; objective: string; status: PlatformStatus; delivery: string; startedAt: number | null; stopsAt: number | null };

/** Every campaign in one ad account, archived ones included. Read only. */
export async function accountCampaigns(app: MetaApp, token: string, accountId: string, fetcher?: Fetch): Promise<{ campaigns: MetaCampaign[]; complete: boolean }> {
  const states = ["ACTIVE", "PAUSED", "ARCHIVED", "IN_PROCESS", "WITH_ISSUES"];
  const { rows, complete } = await graphPages<{ id?: string; name?: string; objective?: string; effective_status?: string; start_time?: string; stop_time?: string }>(app, `${accountPath(accountId)}/campaigns`, { fields: "id,name,objective,effective_status,start_time,stop_time", effective_status: JSON.stringify(states), limit: "100" }, token, { maxPages: 5, fetcher });
  const time = (value: string | undefined) => (value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
  return {
    campaigns: rows
      .filter((row) => row.id && /^\d{5,25}$/.test(row.id))
      .map((row) => {
        const stopsAt = time(row.stop_time);
        const ended = stopsAt !== null && stopsAt < Date.now();
        return { id: row.id!, name: (row.name ?? "").slice(0, 200), objective: (row.objective ?? "").slice(0, 60), status: ended ? "ended" : (META_STATUS[row.effective_status ?? ""] ?? "unknown"), delivery: (row.effective_status ?? "").slice(0, 40), startedAt: time(row.start_time), stopsAt };
      }),
    complete,
  };
}

export const INSIGHT_LEVELS = ["account", "campaign", "adset", "ad"] as const;
export type InsightLevel = (typeof INSIGHT_LEVELS)[number];
export type InsightRow = { level: InsightLevel; externalId: string; campaignId?: string; adSetId?: string; name: string; day: string; currency: string; attribution: string; spendCents: number; impressions: number; linkClicks: number; clicks: number; platformLeads: number };

/** What Meta says about the account's numbers, by day, at one level. Days are the ad account's own. Read only. */
export async function accountInsights(app: MetaApp, token: string, accountId: string, level: InsightLevel, since: string, until: string, fetcher?: Fetch): Promise<{ rows: InsightRow[]; complete: boolean }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new MetaError("invalid", "The dates to read are not valid.");
  const ids = level === "account" ? "account_id,account_name" : level === "campaign" ? "campaign_id,campaign_name" : level === "adset" ? "campaign_id,adset_id,adset_name" : "campaign_id,adset_id,ad_id,ad_name";
  type Raw = { account_id?: string; account_name?: string; campaign_id?: string; campaign_name?: string; adset_id?: string; adset_name?: string; ad_id?: string; ad_name?: string; date_start?: string; account_currency?: string; attribution_setting?: string; spend?: string; impressions?: string; clicks?: string; inline_link_clicks?: string; actions?: { action_type?: string; value?: string }[] };
  const { rows, complete } = await graphPages<Raw>(app, `${accountPath(accountId)}/insights`, { level, fields: `${ids},account_currency,attribution_setting,spend,impressions,clicks,inline_link_clicks,actions`, time_increment: "1", time_range: JSON.stringify({ since, until }), limit: "200" }, token, { maxPages: 25, fetcher });
  const whole = (value: string | undefined, scale = 1) => Math.max(0, Math.round(Number(value ?? 0) * scale) || 0);
  return {
    rows: rows.flatMap((row): InsightRow[] => {
      const externalId = level === "account" ? row.account_id : level === "campaign" ? row.campaign_id : level === "adset" ? row.adset_id : row.ad_id;
      if (!externalId || !row.date_start || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start)) return [];
      return [
        {
          level,
          externalId,
          ...(level === "adset" || level === "ad" ? { campaignId: row.campaign_id } : {}),
          ...(level === "ad" ? { adSetId: row.adset_id } : {}),
          name: (row.ad_name ?? row.adset_name ?? row.campaign_name ?? row.account_name ?? "").slice(0, 200),
          day: row.date_start,
          currency: (row.account_currency ?? "").slice(0, 3),
          attribution: (row.attribution_setting ?? "").slice(0, 60),
          spendCents: whole(row.spend, 100),
          impressions: whole(row.impressions),
          linkClicks: whole(row.inline_link_clicks),
          clicks: whole(row.clicks),
          platformLeads: Math.round(leadsIn(row.actions)),
        },
      ];
    }),
    complete,
  };
}

/** Which campaign and ad set an ad belongs to, for a lead that named only its ad. Read only, with the reporting access. */
export async function adLineage(app: MetaApp, token: string, adId: string, fetcher?: Fetch): Promise<{ campaignId: string | null; adSetId: string | null; accountId: string | null }> {
  if (!/^\d{5,25}$/.test(adId)) return { campaignId: null, adSetId: null, accountId: null };
  const body = await graphGet<{ campaign_id?: string; adset_id?: string; account_id?: string }>(app, `/${adId}`, { fields: "campaign_id,adset_id,account_id" }, token, fetcher);
  return { campaignId: body.campaign_id ?? null, adSetId: body.adset_id ?? null, accountId: body.account_id ?? null };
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
