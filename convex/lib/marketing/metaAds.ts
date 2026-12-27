/**
 * Paid ads on Facebook and Instagram, for Marketing: the only file that asks Meta for ads_management, and the only one
 * that makes, turns on or pauses a Meta campaign (docs/marketing/04-launch.md). Separate from the reader (meta.ts:
 * ads_read, GET only) and from publishing posts (metaPages.ts): neither of those grants anything here.
 *
 * Nothing here decides whether it may act. convex/marketingMetaAds.ts checks the step again before every call that
 * changes something, and every object is made paused.
 *
 * NOT VERIFIED against the live API in this build: no Meta app with ads_management was available. Written to the
 * Marketing API v27.0 reference as read on December 27, 2026 and tested against a fake. Running ads for other
 * businesses needs Meta App Review (Advanced Access) for each permission below, and Business Verification.
 */
import { blocksExternal } from "../presenter/identity";
import { environment } from "../environment";
import { STATE_NAMES } from "../google/ads";
import type { MetaInstructions } from "./instructions";
import { MetaError, type Fetch, type MetaApp } from "./meta";
import type { MetaPlaces } from "./readback";

/** Asked for on Meta's own screen. The last two are for instant forms, and an ad to a page works without them. */
export const PAID_SCOPES = ["ads_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "pages_manage_metadata", "leads_retrieval"] as const;
export const REQUIRED_PAID_SCOPES = ["ads_management", "pages_show_list", "pages_read_engagement"] as const;
export const LEAD_SCOPES = ["leads_retrieval", "pages_manage_metadata"] as const;

export type PaidRelease = "off" | "paused_only" | "on";
/**
 * Selestial's own switch for paid Meta ads (META_PAID_ADS). off: nothing is connected or made. paused_only: campaigns
 * may be made and checked, never turned on. on: the Owner may also authorize one to spend. Anything else is off.
 */
export function metaPaidRelease(env: Record<string, string | undefined> = process.env): PaidRelease {
  const value = env.META_PAID_ADS?.trim().toLowerCase();
  return value === "on" || value === "paused_only" ? value : "off";
}

export function adsRedirectUri(): string | null {
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site && /^https:\/\/[^\s/]+$/.test(site) ? `${site}/oauth/meta/ads/callback` : null;
}
export function adsAuthUrl(app: MetaApp, input: { redirectUri: string; state: string }): string {
  const params = new URLSearchParams({ client_id: app.appId, redirect_uri: input.redirectUri, state: input.state, response_type: "code", scope: PAID_SCOPES.join(","), auth_type: "rerequest" });
  return `https://www.facebook.com/${app.version}/dialog/oauth?${params}`;
}

const GRAPH = (app: MetaApp) => `https://graph.facebook.com/${app.version}`;
export const NOT_RUN_ON_TEST = "Not run: this is a test copy of Selestial, which never changes a Meta account.";

async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const redact = (text: string) => text.replace(/(access_token|client_secret|appsecret_proof)=[^&\s"]+/g, "$1=[redacted]").replace(/EAA[\w-]{10,}/g, "[redacted]").slice(0, 300);

async function graph<T>(app: MetaApp, method: "GET" | "POST", path: string, params: Record<string, string>, token: string, fetcher: Fetch = fetch): Promise<T> {
  // A copy that isn't production holds real companies' access. It may read; it never changes an ad account.
  if (method === "POST" && (blocksExternal() || environment() === "non_production")) throw new MetaError("not_configured", NOT_RUN_ON_TEST);
  const query = new URLSearchParams(params);
  query.set("access_token", token);
  query.set("appsecret_proof", await hmac(app.appSecret, token));
  let response: Response;
  try {
    response = await fetcher(method === "GET" ? `${GRAPH(app)}${path}?${query}` : `${GRAPH(app)}${path}`, { method, headers: { Accept: "application/json", ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(method === "POST" ? { body: query.toString() } : {}), signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new MetaError("server", "Meta could not be reached.");
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string; error_user_msg?: string; code?: number } } | null;
  if (!response.ok || body?.error) {
    const code = body?.error?.code;
    const message = redact(body?.error?.error_user_msg ?? body?.error?.message ?? `HTTP ${response.status}`);
    if (code === 190 || response.status === 401) throw new MetaError("auth", `Meta no longer accepts this connection: ${message}`);
    if (code === 10 || (code !== undefined && code >= 200 && code < 300) || response.status === 403) throw new MetaError("forbidden", `Meta refused: ${message}`);
    if (code === 4 || code === 17 || code === 32 || code === 613 || (code !== undefined && code >= 80000 && code < 80100) || response.status === 429) throw new MetaError("rate_limited", "Meta asked Selestial to slow down. It will try again.");
    if (code === 1 || code === 2 || response.status >= 500) throw new MetaError("server", `Meta had a problem: ${message}`);
    if (code === 100 && /does not exist|cannot be loaded/i.test(message)) throw new MetaError("not_found", message);
    throw new MetaError("invalid", message);
  }
  if (!body) throw new MetaError("server", "Meta's answer couldn't be read.");
  return body as T;
}

const digits = (id: string, what: string) => {
  const value = id.replace(/^act_/, "");
  if (!/^\d{3,25}$/.test(value)) throw new MetaError("invalid", `That is not a Meta ${what}.`);
  return value;
};
const madeId = (body: { id?: string }, what: string) => {
  if (!body.id) throw new MetaError("server", `Meta didn't confirm the ${what}.`);
  return String(body.id);
};

// ── Reading: accounts, Pages, forms, places ────────────────────────────────────────────────────

export async function paidAccounts(app: MetaApp, token: string, fetcher?: Fetch): Promise<{ id: string; name: string }[]> {
  const body = await graph<{ data?: { account_id?: string; name?: string }[] }>(app, "GET", "/me/adaccounts", { fields: "account_id,name", limit: "50" }, token, fetcher);
  return (body.data ?? []).filter((a) => a.account_id).map((a) => ({ id: String(a.account_id), name: (a.name ?? "").slice(0, 120) }));
}

const STANDING: Record<number, string> = { 2: "Meta has disabled this ad account.", 3: "This ad account has an unpaid balance.", 7: "Meta is reviewing this ad account.", 8: "This ad account has a payment to settle.", 100: "This ad account is being closed.", 101: "This ad account is closed." };
export type MetaAccount = { name: string; currency: string | null; timezone: string | null; standing: "active" | "blocked" | "unknown"; billing: "ready" | "missing" | "unknown"; detail: string | null; minDailyCents: number | null };
/** What the ad account says about itself. A payment method Meta doesn't show is unknown, never assumed. */
export async function paidAccount(app: MetaApp, token: string, accountId: string, fetcher?: Fetch): Promise<MetaAccount> {
  const row = await graph<{ name?: string; currency?: string; timezone_name?: string; account_status?: number; funding_source?: string | number; min_daily_budget?: number }>(app, "GET", `/act_${digits(accountId, "ad account")}`, { fields: "name,currency,timezone_name,account_status,funding_source,min_daily_budget" }, token, fetcher);
  const status = row.account_status;
  return {
    name: (row.name ?? "").slice(0, 120),
    currency: row.currency ?? null,
    timezone: row.timezone_name ?? null,
    // 1 is active; 9 is a grace period in which ads still run.
    standing: status === 1 || status === 9 ? "active" : status === undefined ? "unknown" : "blocked",
    billing: row.funding_source && String(row.funding_source) !== "0" ? "ready" : "unknown",
    detail: status !== undefined && status !== 1 ? (STANDING[status] ?? `Meta reports account status ${status}.`) : null,
    minDailyCents: typeof row.min_daily_budget === "number" ? row.min_daily_budget : null,
  };
}

export async function publishedForms(app: MetaApp, page: string, pageId: string, fetcher?: Fetch): Promise<{ id: string; name: string }[]> {
  const body = await graph<{ data?: { id?: string; name?: string; status?: string }[] }>(app, "GET", `/${digits(pageId, "Page")}/leadgen_forms`, { fields: "id,name,status", limit: "50" }, page, fetcher);
  return (body.data ?? []).filter((f) => f.id && (f.status === undefined || f.status === "ACTIVE")).map((f) => ({ id: String(f.id), name: (f.name ?? "").slice(0, 120) }));
}

/** Meta's own key for each place: "US:21204" for a ZIP, a city's id for a city. Never a wider area in its place. */
export async function exactPlaces(app: MetaApp, token: string, input: { postalCodes: readonly string[]; cities: readonly string[] }, fetcher?: Fetch): Promise<{ places: MetaPlaces; missing: { term: string; why: string }[] }> {
  const places: MetaPlaces = { zips: [], cities: [] };
  const missing: { term: string; why: string }[] = [];
  type Place = { key?: string; name?: string; type?: string; region?: string; country_code?: string };
  const look = (term: string, type: string) => graph<{ data?: Place[] }>(app, "GET", "/search", { type: "adgeolocation", q: term, location_types: JSON.stringify([type]), country_code: "US", limit: "25" }, token, fetcher);
  for (const zip of input.postalCodes.slice(0, 200)) {
    const hit = ((await look(zip, "zip")).data ?? []).find((p) => p.type === "zip" && p.name === zip && p.country_code === "US" && p.key);
    if (hit) places.zips.push(hit.key!);
    else missing.push({ term: zip, why: `Meta has no exact ZIP code ${zip}.` });
  }
  for (const term of input.cities.slice(0, 50)) {
    const [, name, state] = /^(.*?)(?:,\s*([A-Za-z]{2}))?$/.exec(term.trim())!;
    const same = ((await look(name, "city")).data ?? []).filter((p) => p.type === "city" && p.country_code === "US" && p.key && p.name?.toLowerCase() === name.trim().toLowerCase() && (!state || p.region?.toLowerCase() === (STATE_NAMES[state.toUpperCase()] ?? state).toLowerCase()));
    if (same.length === 1) places.cities.push({ key: same[0].key!, name: `${same[0].name}, ${same[0].region ?? ""}` });
    else missing.push({ term, why: same.length > 1 ? `Meta knows more than one ${name}. Add its state, like "${name}, MD".` : `Meta has no exact city called ${term}.` });
  }
  return { places, missing };
}

// ── Making it, paused ────────────────────────────────────────────────────────────────────────────

/** The name every object of one operation carries. It is how an object whose answer was lost is found again. */
export const objectName = (plan: MetaInstructions, operationKey: string) => `${plan.name} · Selestial ${operationKey}`.slice(0, 390);

/** Meta keeps 100 characters of a creative's name: the part it is found by comes first. */
export const creativeName = (plan: MetaInstructions, operationKey: string) => `Selestial ${operationKey} · ${plan.name}`.slice(0, 100);

export type MetaTimes = { startAt: number | null; endAt: number | null };

/** The campaign: paused, one ad set's own budget, no special category. Pure, for tests. */
export function campaignParams(plan: MetaInstructions, operationKey: string): Record<string, string> {
  return { name: objectName(plan, operationKey), objective: plan.destination.kind === "instant_form" ? "OUTCOME_LEADS" : "OUTCOME_TRAFFIC", buying_type: "AUCTION", special_ad_categories: "[]", status: "PAUSED", is_adset_budget_sharing_enabled: "false" };
}

/** The ad set: the budget, the days, the exact places, and what Meta looks for. Paused. Pure, for tests. */
export function adSetParams(plan: MetaInstructions, operationKey: string, input: { campaignId: string; places: MetaPlaces } & MetaTimes): Record<string, string> {
  const form = plan.destination.kind === "instant_form";
  return {
    name: objectName(plan, operationKey),
    campaign_id: input.campaignId,
    status: "PAUSED",
    // A lifetime budget is the one Meta says it won't charge past. It needs an end.
    ...(plan.budget.kind === "total" ? { lifetime_budget: String(plan.budget.totalCents) } : { daily_budget: String(plan.budget.dailyCents) }),
    billing_event: "IMPRESSIONS",
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    // Without a Meta pixel Selestial can check on the page, Meta can only look for people who click.
    optimization_goal: form ? "LEAD_GENERATION" : "LINK_CLICKS",
    destination_type: form ? "ON_AD" : "WEBSITE",
    ...(form ? { promoted_object: JSON.stringify({ page_id: plan.pageId }) } : {}),
    ...(input.startAt !== null ? { start_time: new Date(input.startAt).toISOString() } : {}),
    ...(input.endAt !== null ? { end_time: new Date(input.endAt).toISOString() } : {}),
    targeting: JSON.stringify({
      geo_locations: {
        ...(input.places.zips.length ? { zips: input.places.zips.map((key) => ({ key })) } : {}),
        ...(input.places.cities.length ? { cities: input.places.cities.map((c) => ({ key: c.key, ...(plan.radiusMiles ? { radius: Math.min(50, Math.max(10, plan.radiusMiles)), distance_unit: "mile" } : {}) })) } : {}),
        location_types: ["home", "recent"],
      },
      publisher_platforms: plan.instagramId ? ["facebook", "instagram"] : ["facebook"],
      targeting_automation: { advantage_audience: 0 },
    }),
  };
}

export function creativeParams(plan: MetaInstructions, operationKey: string, imageHash: string): Record<string, string> {
  const form = plan.destination.kind === "instant_form";
  // Meta's lead ads guide: the link of an instant-form ad is always this one, and the form id is on the button.
  const link = plan.destination.kind === "website" ? plan.destination.url : "https://fb.me/";
  return {
    name: creativeName(plan, operationKey),
    object_story_spec: JSON.stringify({
      page_id: plan.pageId,
      ...(plan.instagramId ? { instagram_user_id: plan.instagramId } : {}),
      link_data: { image_hash: imageHash, link, message: plan.primaryText, name: plan.headline, ...(plan.description ? { description: plan.description } : {}), call_to_action: { type: plan.cta, value: form && plan.destination.kind === "instant_form" ? { lead_gen_form_id: plan.destination.formId } : { link } } },
    }),
  };
}

/** An object this operation already made, by its exact name, so a lost answer never makes a second one. */
export async function findMade(app: MetaApp, token: string, accountId: string, edge: "campaigns" | "adsets" | "adcreatives" | "ads", name: string, fetcher?: Fetch): Promise<string | null> {
  const body = await graph<{ data?: { id?: string; name?: string }[] }>(app, "GET", `/act_${digits(accountId, "ad account")}/${edge}`, { fields: "id,name", limit: "100", ...(edge === "adcreatives" ? {} : { filtering: JSON.stringify([{ field: "name", operator: "CONTAIN", value: name.split(" · Selestial ").at(-1)! }]) }) }, token, fetcher);
  return (body.data ?? []).find((row) => row.name === name)?.id ?? null;
}

export async function uploadImage(app: MetaApp, token: string, accountId: string, bytes: string, fetcher?: Fetch): Promise<string> {
  const body = await graph<{ images?: Record<string, { hash?: string }> }>(app, "POST", `/act_${digits(accountId, "ad account")}/adimages`, { bytes }, token, fetcher);
  const hash = Object.values(body.images ?? {})[0]?.hash;
  if (!hash) throw new MetaError("server", "Meta didn't confirm the photo.");
  return hash;
}
export async function makeCampaign(app: MetaApp, token: string, accountId: string, params: Record<string, string>, fetcher?: Fetch): Promise<string> {
  return madeId(await graph(app, "POST", `/act_${digits(accountId, "ad account")}/campaigns`, params, token, fetcher), "campaign");
}
export async function makeAdSet(app: MetaApp, token: string, accountId: string, params: Record<string, string>, fetcher?: Fetch): Promise<string> {
  return madeId(await graph(app, "POST", `/act_${digits(accountId, "ad account")}/adsets`, params, token, fetcher), "ad set");
}
export async function makeCreative(app: MetaApp, token: string, accountId: string, params: Record<string, string>, fetcher?: Fetch): Promise<string> {
  return madeId(await graph(app, "POST", `/act_${digits(accountId, "ad account")}/adcreatives`, params, token, fetcher), "creative");
}
export async function makeAd(app: MetaApp, token: string, accountId: string, input: { name: string; adSetId: string; creativeId: string }, fetcher?: Fetch): Promise<string> {
  return madeId(await graph(app, "POST", `/act_${digits(accountId, "ad account")}/ads`, { name: input.name, adset_id: input.adSetId, creative: JSON.stringify({ creative_id: input.creativeId }), status: "PAUSED" }, token, fetcher), "ad");
}

/** Turns one object on or off, or archives one that never ran. The same state twice changes nothing. */
export async function setStatus(app: MetaApp, token: string, objectId: string, status: "ACTIVE" | "PAUSED" | "ARCHIVED", fetcher?: Fetch): Promise<void> {
  await graph(app, "POST", `/${digits(objectId, "object")}`, { status }, token, fetcher);
}
export async function setDaily(app: MetaApp, token: string, adSetId: string, cents: number, fetcher?: Fetch): Promise<void> {
  await graph(app, "POST", `/${digits(adSetId, "ad set")}`, { daily_budget: String(cents) }, token, fetcher);
}

// ── Reading it back ──────────────────────────────────────────────────────────────────────────────

export type MetaLive = {
  at: number;
  campaign: { id: string; status: string; objective: string; dailyCents: number | null; lifetimeCents: number | null };
  adSet: { id: string; campaignId: string; status: string; dailyCents: number | null; lifetimeCents: number | null; startAt: number | null; endAt: number | null; zips: string[]; cities: string[]; otherPlaces: boolean; platforms: string[] };
  ad: { id: string; adSetId: string; creativeId: string; status: string; effective: string; feedback: string | null; issues: string | null };
  creative: { id: string; pageId: string; instagramId: string | null; message: string; headline: string; description: string | null; link: string; formId: string | null; cta: string; imageHash: string };
};
const cents = (value: unknown) => (Number(value) > 0 ? Number(value) : null);
const time = (value?: string) => (value && Number.isFinite(Date.parse(value)) && Date.parse(value) > 0 ? Date.parse(value) : null);

export async function readMade(app: MetaApp, token: string, ids: { campaignId: string; adSetId: string; adId: string; creativeId: string }, now: number, fetcher?: Fetch): Promise<MetaLive> {
  type Geo = Record<string, { key?: string | number }[] | unknown>;
  const [campaign, adSet, ad, creative] = await Promise.all([
    graph<{ id?: string; status?: string; objective?: string; daily_budget?: string; lifetime_budget?: string }>(app, "GET", `/${digits(ids.campaignId, "campaign")}`, { fields: "id,status,objective,daily_budget,lifetime_budget" }, token, fetcher),
    graph<{ id?: string; campaign_id?: string; status?: string; daily_budget?: string; lifetime_budget?: string; start_time?: string; end_time?: string; targeting?: { geo_locations?: Geo; publisher_platforms?: string[] } }>(app, "GET", `/${digits(ids.adSetId, "ad set")}`, { fields: "id,campaign_id,status,daily_budget,lifetime_budget,start_time,end_time,targeting" }, token, fetcher),
    graph<{ id?: string; adset_id?: string; status?: string; effective_status?: string; creative?: { id?: string }; ad_review_feedback?: { global?: Record<string, string> }; issues_info?: { error_summary?: string; error_message?: string }[] }>(app, "GET", `/${digits(ids.adId, "ad")}`, { fields: "id,adset_id,status,effective_status,creative{id},ad_review_feedback,issues_info" }, token, fetcher),
    graph<{ id?: string; object_story_spec?: { page_id?: string; instagram_user_id?: string; link_data?: { message?: string; name?: string; description?: string; link?: string; image_hash?: string; call_to_action?: { type?: string; value?: { lead_gen_form_id?: string } } } } }>(app, "GET", `/${digits(ids.creativeId, "creative")}`, { fields: "id,object_story_spec" }, token, fetcher),
  ]);
  const geo = adSet.targeting?.geo_locations ?? {};
  const keys = (name: string) => (Array.isArray(geo[name]) ? (geo[name] as { key?: string | number }[]).map((p) => String(p.key ?? "")).filter(Boolean) : []);
  const link = creative.object_story_spec?.link_data;
  return {
    at: now,
    campaign: { id: String(campaign.id ?? ""), status: campaign.status ?? "UNKNOWN", objective: campaign.objective ?? "", dailyCents: cents(campaign.daily_budget), lifetimeCents: cents(campaign.lifetime_budget) },
    adSet: { id: String(adSet.id ?? ""), campaignId: String(adSet.campaign_id ?? ""), status: adSet.status ?? "UNKNOWN", dailyCents: cents(adSet.daily_budget), lifetimeCents: cents(adSet.lifetime_budget), startAt: time(adSet.start_time), endAt: time(adSet.end_time), zips: keys("zips"), cities: keys("cities"), otherPlaces: Object.entries(geo).some(([name, value]) => !["zips", "cities", "location_types"].includes(name) && (!Array.isArray(value) || value.length > 0)), platforms: adSet.targeting?.publisher_platforms ?? [] },
    ad: { id: String(ad.id ?? ""), adSetId: String(ad.adset_id ?? ""), creativeId: String(ad.creative?.id ?? ""), status: ad.status ?? "UNKNOWN", effective: ad.effective_status ?? "UNKNOWN", feedback: Object.values(ad.ad_review_feedback?.global ?? {})[0]?.slice(0, 240) ?? null, issues: (ad.issues_info?.[0]?.error_summary ?? ad.issues_info?.[0]?.error_message)?.slice(0, 240) ?? null },
    creative: { id: String(creative.id ?? ""), pageId: String(creative.object_story_spec?.page_id ?? ""), instagramId: creative.object_story_spec?.instagram_user_id ?? null, message: link?.message ?? "", headline: link?.name ?? "", description: link?.description ?? null, link: link?.link ?? "", formId: link?.call_to_action?.value?.lead_gen_form_id ?? null, cta: link?.call_to_action?.type ?? "", imageHash: link?.image_hash ?? "" },
  };
}

/** Whether nothing can show: any one of the three paused is enough, and all three are made paused. */
export const cannotDeliver = (live: MetaLive) => live.campaign.status === "PAUSED" && !["ACTIVE", "PENDING_REVIEW", "IN_PROCESS"].includes(live.ad.effective);

// ── Leads from instant forms ─────────────────────────────────────────────────────────────────────

/** Asks Meta to tell this app about the Page's new leads, and reads back whether it will. */
export async function subscribeLeads(app: MetaApp, page: string, pageId: string, fetcher?: Fetch): Promise<void> {
  await graph(app, "POST", `/${digits(pageId, "Page")}/subscribed_apps`, { subscribed_fields: "leadgen" }, page, fetcher);
}
export async function leadsSubscribed(app: MetaApp, page: string, pageId: string, fetcher?: Fetch): Promise<boolean> {
  const body = await graph<{ data?: { id?: string; subscribed_fields?: string[] }[] }>(app, "GET", `/${digits(pageId, "Page")}/subscribed_apps`, { fields: "id,subscribed_fields" }, page, fetcher);
  return (body.data ?? []).some((row) => String(row.id) === app.appId && (row.subscribed_fields ?? []).includes("leadgen"));
}
/** Meta's own test lead for a form. It comes back through the webhook like a real one, marked here as a test. */
export async function sendTestLead(app: MetaApp, page: string, formId: string, fetcher?: Fetch): Promise<string> {
  return madeId(await graph(app, "POST", `/${digits(formId, "form")}/test_leads`, {}, page, fetcher), "test lead");
}

export type MetaLead = { id: string; createdAt: number | null; adId: string | null; formId: string | null; fields: { name: string; values: string[] }[] };
type RawLead = { id?: string; created_time?: string; ad_id?: string; form_id?: string; field_data?: { name?: string; values?: string[] }[] };
const leadOf = (row: RawLead): MetaLead => ({ id: String(row.id ?? ""), createdAt: time(row.created_time), adId: row.ad_id ? String(row.ad_id) : null, formId: row.form_id ? String(row.form_id) : null, fields: (row.field_data ?? []).map((f) => ({ name: String(f.name ?? "").slice(0, 120), values: (f.values ?? []).map((v) => String(v).slice(0, 500)) })).slice(0, 40) });
export async function readLead(app: MetaApp, page: string, leadId: string, fetcher?: Fetch): Promise<MetaLead> {
  return leadOf(await graph<RawLead>(app, "GET", `/${digits(leadId, "lead")}`, { fields: "id,created_time,ad_id,form_id,field_data" }, page, fetcher));
}
/** An ad's leads since a moment: catches one whose notice never came. */
export async function leadsOfAd(app: MetaApp, page: string, adId: string, since: number, fetcher?: Fetch): Promise<MetaLead[]> {
  const body = await graph<{ data?: RawLead[] }>(app, "GET", `/${digits(adId, "ad")}/leads`, { fields: "id,created_time,ad_id,form_id,field_data", limit: "100", filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: Math.floor(since / 1000) }]) }, page, fetcher);
  return (body.data ?? []).filter((row) => row.id).map(leadOf);
}

/** The signature Meta puts on each webhook: X-Hub-Signature-256, an HMAC of the exact body with the app's secret. */
export async function signedByMeta(app: MetaApp, body: string, header: string | null): Promise<boolean> {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1].toLowerCase();
  if (!given) return false;
  const wanted = await hmac(app.appSecret, body);
  let different = 0;
  for (let i = 0; i < wanted.length; i += 1) different |= wanted.charCodeAt(i) ^ given.charCodeAt(i);
  return different === 0;
}
export type LeadNotice = { leadId: string; pageId: string; formId?: string; adId?: string };
export function leadNotices(body: string): LeadNotice[] | null {
  let parsed: { object?: string; entry?: { id?: string | number; changes?: { field?: string; value?: { leadgen_id?: string | number; page_id?: string | number; form_id?: string | number; ad_id?: string | number } }[] }[] };
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (parsed?.object !== "page" || !Array.isArray(parsed.entry)) return null;
  const id = (value: unknown) => (/^\d{3,25}$/.test(String(value ?? "")) ? String(value) : undefined);
  return parsed.entry.flatMap((entry) => (entry.changes ?? []).flatMap((change) => {
    const leadId = id(change.value?.leadgen_id);
    const pageId = id(change.value?.page_id ?? entry.id);
    return change.field === "leadgen" && leadId && pageId ? [{ leadId, pageId, ...(id(change.value?.form_id) ? { formId: id(change.value?.form_id) } : {}), ...(id(change.value?.ad_id) ? { adId: id(change.value?.ad_id) } : {}) }] : [];
  })).slice(0, 100);
}
