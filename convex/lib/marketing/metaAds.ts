/**
 * The only code in Selestial that can make, turn on, pause or re-budget a Meta campaign (docs/marketing/04-meta-ads.md,
 * "Paid campaigns"). It is off unless the deployment says META_ADS_MANAGEMENT=on and the Owner connected an ad account for it,
 * and it is reached from one place, convex/marketingMetaAds.ts, after the same checks every Marketing step passes:
 * Agent Controls, the approved version and, for anything that spends, the Owner's ad-spend authorization.
 *
 * Everything is made PAUSED and read back. A create carries a key that Meta remembers for seven days, so asking again
 * after a lost answer returns the first one instead of a second.
 *
 * Checked against Meta's documentation on December 27, 2026 (Marketing API v27.0): Lead ads › Create, Basic ad creation,
 * Idempotent requests, Ad campaign group reference. NOT VERIFIED against a live ad account in this build.
 */
import { STATE_NAMES } from "../google/ads";
import { graphGet, graphPages, MetaError, type Fetch, type MetaApp } from "./meta";
import { graphWrite } from "./metaWrite";
import type { Stages } from "./spec";

export const ADS_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_ads", "ads_management"] as const;

const ID = /^\d{5,25}$/;
const known = (id: string) => {
  if (!ID.test(id)) throw new MetaError("invalid", "That is not something in Meta.");
  return id;
};

// ── What this release can build ──────────────────────────────────────────────────────────────────

/** Buttons Meta takes on an Instant Form ad. Others work only on an ad that goes to a page. */
const FORM_BUTTONS = new Set(["GET_QUOTE", "LEARN_MORE", "SIGN_UP"]);
/** The most ZIP codes in one ad set here. */
const MAX_ZIPS = 200;

export type MetaPlan = {
  accountId: string;
  pageId: string;
  /** The Instant Form, for a lead campaign. */
  formId?: string;
  name: string;
  objective: "OUTCOME_LEADS" | "OUTCOME_TRAFFIC";
  dailyCents: number;
  zips: string[];
  startsAt: number | null;
  message: string;
  headline: string;
  description: string;
  button: string;
  /** Where a website ad goes, with its tracking. A lead ad opens its form instead. */
  link: string | null;
  pictureUrl: string;
  /** From Launch ads (docs/marketing/07-launch.md): what a launch adds to the ZIP codes, daily budget and automatic places above. */
  launch?: {
    /** A total Meta holds itself, in place of the daily budget. It needs an end. */
    totalCents: number | null;
    endsAt: number | null;
    /** Named cities, with Meta's own key once it was looked up. */
    cities: string[];
    /** The Page's Instagram account, when the Owner asked for it. Else Facebook only. */
    instagramId: string | null;
  };
};

/** Why an approved version can't be built here, or null. Anything else keeps its launch package, and a person launches it. */
export function planProblem(stages: Stages, input: { formId: string | undefined; formPublished: boolean; pictureReady: boolean; currency: string | null; link: string | null; notSpecial: boolean; today: string; launch?: boolean }): string | null {
  const { channel, audience, creative, goal } = stages;
  const manual = "Launch this one yourself from its launch package.";
  if (channel.channel !== "meta_lead_form" && channel.channel !== "meta_to_booking") return `Only Meta campaigns are made here. ${manual}`;
  if (!goal.serviceKind) return "The approved version doesn't say which service it is for.";
  if (input.currency !== "USD") return `This ad account is in ${input.currency ?? "an unknown currency"}. Selestial makes campaigns only in US dollar accounts for now. ${manual}`;
  if (!channel.dailyBudgetCents || channel.dailyBudgetCents < 100) return "The approved version has no daily budget.";
  if (channel.endOn && (input.launch ? channel.endOn < input.today : channel.endOn <= input.today)) return "The approved version's end date has passed.";
  if ((!audience.postalCodes.length && !(input.launch && audience.cities.length)) || audience.postalCodes.some((zip) => !/^\d{5}$/.test(zip))) return `Selestial aims ads by US ZIP code only for now. ${manual}`;
  if (audience.postalCodes.length > MAX_ZIPS) return `More than ${MAX_ZIPS} ZIP codes. ${manual}`;
  if (!creative.primaryTexts[0]?.trim() || !creative.headlines[0]?.trim()) return "The approved version needs ad text and a headline.";
  if (!creative.cta) return "The approved version has no button.";
  if (!input.pictureReady) return "The ad needs a picture approved for ads. A real job photo also needs the customer's permission.";
  if (channel.channel === "meta_lead_form") {
    if (!input.formId) return "Choose a published Instant Form.";
    if (!input.formPublished) return "That form isn't published on the connected Page, or nobody has said what it is for.";
    if (!FORM_BUTTONS.has(creative.cta)) return `An Instant Form ad can't use that button. Choose Get quote, Learn more or Sign up. ${manual}`;
  } else if (!input.link) return "The ad needs an https page to go to.";
  if (!input.notSpecial) return "Say that this isn't an ad for jobs, housing, credit or politics. Meta has separate rules for those, and Selestial doesn't make them.";
  return null;
}

export const objectiveFor = (lead: boolean): MetaPlan["objective"] => (lead ? "OUTCOME_LEADS" : "OUTCOME_TRAFFIC");

export type ObjectKind = "campaign" | "creative" | "adset" | "ad";
export type MadeIds = Partial<Record<ObjectKind, string>>;
export type MetaCity = { key: string; name: string };

/** What Meta is asked to make, exactly. The same input always gives the same words, so a repeated request matches its key. */
export function objectBody(kind: ObjectKind, plan: MetaPlan, made: MadeIds, cities: readonly MetaCity[] = []): { path: string; params: Record<string, string> } {
  const account = `/act_${known(plan.accountId)}`;
  const lead = plan.formId !== undefined;
  if (kind === "campaign")
    return { path: `${account}/campaigns`, params: { name: plan.name, objective: plan.objective, buying_type: "AUCTION", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false", status: "PAUSED" } };
  if (kind === "creative") {
    const data = { message: plan.message, name: plan.headline, ...(plan.description ? { description: plan.description } : {}), link: lead ? "http://fb.me/" : plan.link!, picture: plan.pictureUrl, call_to_action: lead ? { type: plan.button, value: { lead_gen_form_id: known(plan.formId!) } } : { type: plan.button, value: { link: plan.link! } } };
    return { path: `${account}/adcreatives`, params: { name: `${plan.name} creative`, object_story_spec: JSON.stringify({ page_id: known(plan.pageId), ...(plan.launch?.instagramId ? { instagram_user_id: known(plan.launch.instagramId) } : {}), link_data: data }) } };
  }
  if (kind === "adset")
    return {
      path: `${account}/adsets`,
      params: {
        name: `${plan.name} ad set`,
        campaign_id: known(made.campaign ?? ""),
        ...(plan.launch?.totalCents ? { lifetime_budget: String(plan.launch.totalCents) } : { daily_budget: String(plan.dailyCents) }),
        billing_event: "IMPRESSIONS",
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        optimization_goal: lead ? "LEAD_GENERATION" : "LINK_CLICKS",
        destination_type: lead ? "ON_AD" : "WEBSITE",
        ...(lead ? { promoted_object: JSON.stringify({ page_id: known(plan.pageId) }) } : {}),
        targeting: JSON.stringify({ geo_locations: { ...(plan.zips.length ? { zips: plan.zips.map((zip) => ({ key: `US:${zip}` })) } : {}), ...(cities.length ? { cities: cities.map((city) => ({ key: city.key })) } : {}), location_types: ["home", "recent"] }, ...(plan.launch ? { publisher_platforms: plan.launch.instagramId ? ["facebook", "instagram"] : ["facebook"] } : {}), targeting_automation: { advantage_audience: 0 } }),
        ...(plan.startsAt ? { start_time: new Date(plan.startsAt).toISOString() } : {}),
        ...(plan.launch?.endsAt ? { end_time: new Date(plan.launch.endsAt).toISOString() } : {}),
        status: "PAUSED",
      },
    };
  return { path: `${account}/ads`, params: { name: `${plan.name} ad`, adset_id: known(made.adset ?? ""), creative: JSON.stringify({ creative_id: known(made.creative ?? "") }), status: "PAUSED" } };
}
export const BUILD_ORDER: readonly ObjectKind[] = ["campaign", "creative", "adset", "ad"];

export async function createObject(app: MetaApp, token: string, kind: ObjectKind, plan: MetaPlan, made: MadeIds, key: string, fetcher?: Fetch, cities: readonly MetaCity[] = []): Promise<string> {
  const { path, params } = objectBody(kind, plan, made, cities);
  const answer = await graphWrite<{ id?: string }>(app, "POST", path, params, token, { fetcher, idempotencyKey: key });
  if (!answer.id || !ID.test(answer.id)) throw new MetaError("server", "Meta didn't say what it made.");
  return answer.id;
}

// ── Reading back ─────────────────────────────────────────────────────────────────────────────────

export type Live = { campaign: { status: string; delivery: string }; adSets: { id: string; status: string; delivery: string; dailyCents: number | null; endsAt: number | null }[]; ads: { id: string; status: string; delivery: string }[] };

/** The campaign and everything in it as Meta has it now: what someone may have changed in Ads Manager shows here. */
export async function readLive(app: MetaApp, token: string, campaignId: string, fetcher?: Fetch): Promise<Live> {
  const id = known(campaignId);
  const [campaign, sets, ads] = await Promise.all([
    graphGet<{ id?: string; status?: string; effective_status?: string }>(app, `/${id}`, { fields: "id,status,effective_status" }, token, fetcher),
    graphPages<{ id?: string; status?: string; effective_status?: string; daily_budget?: string; end_time?: string }>(app, `/${id}/adsets`, { fields: "id,status,effective_status,daily_budget,end_time", limit: "50" }, token, { maxPages: 1, fetcher }),
    graphPages<{ id?: string; status?: string; effective_status?: string }>(app, `/${id}/ads`, { fields: "id,status,effective_status", limit: "50" }, token, { maxPages: 1, fetcher }),
  ]);
  const at = (value: string | undefined) => (value && Number.isFinite(Date.parse(value)) && Date.parse(value) > 0 ? Date.parse(value) : null);
  return {
    campaign: { status: campaign.status ?? "", delivery: campaign.effective_status ?? "" },
    adSets: sets.rows.map((s) => ({ id: s.id ?? "", status: s.status ?? "", delivery: s.effective_status ?? "", dailyCents: s.daily_budget && Number.isFinite(Number(s.daily_budget)) ? Number(s.daily_budget) : null, endsAt: at(s.end_time) })),
    ads: ads.rows.map((a) => ({ id: a.id ?? "", status: a.status ?? "", delivery: a.effective_status ?? "" })),
  };
}

/** One object's own setting, right after it was made. */
export async function readStatus(app: MetaApp, token: string, id: string, fetcher?: Fetch): Promise<{ status: string; delivery: string }> {
  const row = await graphGet<{ status?: string; effective_status?: string }>(app, `/${known(id)}`, { fields: "status,effective_status" }, token, fetcher);
  return { status: row.status ?? "", delivery: row.effective_status ?? "" };
}

/** What someone changed in Meta that Selestial didn't, in words, or null. Nothing that spends goes ahead over it. */
export function changedOutside(live: Live, expected: { adSetId: string; adId: string; dailyCents: number }): string | null {
  if (live.adSets.length !== 1 || live.adSets[0].id !== expected.adSetId) return "The ad sets in this campaign were changed in Ads Manager.";
  if (live.ads.length !== 1 || live.ads[0].id !== expected.adId) return "The ads in this campaign were changed in Ads Manager.";
  if (live.adSets[0].dailyCents !== expected.dailyCents) return "The daily budget was changed in Ads Manager.";
  return null;
}

/** Whether anything in it can spend: every level has to be on. */
export const canSpend = (live: Live): boolean => live.campaign.status === "ACTIVE" && live.adSets.some((s) => s.status === "ACTIVE") && live.ads.some((a) => a.status === "ACTIVE");

// ── Changing ─────────────────────────────────────────────────────────────────────────────────────

export async function setStatus(app: MetaApp, token: string, id: string, status: "ACTIVE" | "PAUSED", fetcher?: Fetch): Promise<void> {
  await graphWrite(app, "POST", `/${known(id)}`, { status }, token, { fetcher });
}
export async function setDailyBudget(app: MetaApp, token: string, adSetId: string, cents: number, fetcher?: Fetch): Promise<void> {
  if (!Number.isInteger(cents) || cents < 100) throw new MetaError("invalid", "That is not a daily budget.");
  await graphWrite(app, "POST", `/${known(adSetId)}`, { daily_budget: String(cents) }, token, { fetcher });
}
/** Meta's own end for the ad set, set to when the Owner's authorization ends: it stops there even if Selestial can't be reached. */
export async function setEnd(app: MetaApp, token: string, adSetId: string, endsAt: number, fetcher?: Fetch): Promise<void> {
  await graphWrite(app, "POST", `/${known(adSetId)}`, { end_time: new Date(endsAt).toISOString() }, token, { fetcher });
}

/** Puts away a paused campaign that never ran, once the one approved in its place exists. */
export async function putAway(app: MetaApp, token: string, id: string, fetcher?: Fetch): Promise<void> {
  await graphWrite(app, "POST", `/${known(id)}`, { status: "ARCHIVED" }, token, { fetcher });
}

// ── For Launch ads: the account, exact cities, and everything read back ──────────────────────────

const STANDING: Record<number, string> = { 2: "Meta has disabled this ad account.", 3: "This ad account has an unpaid balance.", 7: "Meta is reviewing this ad account.", 8: "This ad account has a payment to settle.", 100: "This ad account is being closed.", 101: "This ad account is closed." };
export type MetaAccount = { name: string; currency: string | null; timezone: string | null; standing: "active" | "blocked" | "unknown"; billing: "ready" | "missing" | "unknown"; detail: string | null; minDailyCents: number | null };
/** What the ad account says about itself. A payment method Meta doesn't show is unknown, never assumed. */
export async function paidAccount(app: MetaApp, token: string, accountId: string, fetcher?: Fetch): Promise<MetaAccount> {
  const row = await graphGet<{ name?: string; currency?: string; timezone_name?: string; account_status?: number; funding_source?: string | number; min_daily_budget?: number }>(app, `/act_${known(accountId)}`, { fields: "name,currency,timezone_name,account_status,funding_source,min_daily_budget" }, token, fetcher);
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


/** Meta's own key for each named city. Never a wider area in its place: one that isn't exactly one city is said. */
export async function exactCities(app: MetaApp, token: string, cities: readonly string[], fetcher?: Fetch): Promise<{ cities: MetaCity[]; missing: string[] }> {
  const out: MetaCity[] = [];
  const missing: string[] = [];
  type Place = { key?: string; name?: string; type?: string; region?: string; country_code?: string };
  for (const term of cities.slice(0, 50)) {
    const [, name, state] = /^(.*?)(?:,\s*([A-Za-z]{2}))?$/.exec(term.trim())!;
    const found = (await graphGet<{ data?: Place[] }>(app, "/search", { type: "adgeolocation", q: name, location_types: JSON.stringify(["city"]), country_code: "US", limit: "25" }, token, fetcher)).data ?? [];
    const same = found.filter((p) => p.type === "city" && p.country_code === "US" && p.key && p.name?.toLowerCase() === name.trim().toLowerCase() && (!state || p.region?.toLowerCase() === (STATE_NAMES[state.toUpperCase()] ?? state).toLowerCase()));
    if (same.length === 1) out.push({ key: same[0].key!, name: `${same[0].name}, ${same[0].region ?? ""}` });
    else missing.push(same.length > 1 ? `Meta knows more than one ${name}. Add its state, like "${name}, MD".` : `Meta has no exact city called ${term}.`);
  }
  return { cities: out, missing };
}

export type MetaLive = {
  at: number;
  campaign: { id: string; status: string; objective: string; dailyCents: number | null; lifetimeCents: number | null };
  adSet: { id: string; campaignId: string; status: string; dailyCents: number | null; lifetimeCents: number | null; startAt: number | null; endAt: number | null; zips: string[]; cities: string[]; otherPlaces: boolean; platforms: string[] };
  ad: { id: string; adSetId: string; creativeId: string; status: string; effective: string; feedback: string | null; issues: string | null };
  creative: { id: string; pageId: string; instagramId: string | null; message: string; headline: string; description: string | null; link: string; formId: string | null; cta: string };
};
const cents = (value: unknown) => (Number(value) > 0 ? Number(value) : null);
const time = (value?: string) => (value && Number.isFinite(Date.parse(value)) && Date.parse(value) > 0 ? Date.parse(value) : null);

export async function readMade(app: MetaApp, token: string, ids: { campaignId: string; adSetId: string; adId: string; creativeId: string }, now: number, fetcher?: Fetch): Promise<MetaLive> {
  type Geo = Record<string, { key?: string | number }[] | unknown>;
  const [campaign, adSet, ad, creative] = await Promise.all([
    graphGet<{ id?: string; status?: string; objective?: string; daily_budget?: string; lifetime_budget?: string }>(app, `/${known(ids.campaignId)}`, { fields: "id,status,objective,daily_budget,lifetime_budget" }, token, fetcher),
    graphGet<{ id?: string; campaign_id?: string; status?: string; daily_budget?: string; lifetime_budget?: string; start_time?: string; end_time?: string; targeting?: { geo_locations?: Geo; publisher_platforms?: string[] } }>(app, `/${known(ids.adSetId)}`, { fields: "id,campaign_id,status,daily_budget,lifetime_budget,start_time,end_time,targeting" }, token, fetcher),
    graphGet<{ id?: string; adset_id?: string; status?: string; effective_status?: string; creative?: { id?: string }; ad_review_feedback?: { global?: Record<string, string> }; issues_info?: { error_summary?: string; error_message?: string }[] }>(app, `/${known(ids.adId)}`, { fields: "id,adset_id,status,effective_status,creative{id},ad_review_feedback,issues_info" }, token, fetcher),
    graphGet<{ id?: string; object_story_spec?: { page_id?: string; instagram_user_id?: string; link_data?: { message?: string; name?: string; description?: string; link?: string; call_to_action?: { type?: string; value?: { lead_gen_form_id?: string } } } } }>(app, `/${known(ids.creativeId)}`, { fields: "id,object_story_spec" }, token, fetcher),
  ]);
  const geo = adSet.targeting?.geo_locations ?? {};
  const keys = (name: string) => (Array.isArray(geo[name]) ? (geo[name] as { key?: string | number }[]).map((p) => String(p.key ?? "")).filter(Boolean) : []);
  const link = creative.object_story_spec?.link_data;
  return {
    at: now,
    campaign: { id: String(campaign.id ?? ""), status: campaign.status ?? "UNKNOWN", objective: campaign.objective ?? "", dailyCents: cents(campaign.daily_budget), lifetimeCents: cents(campaign.lifetime_budget) },
    adSet: { id: String(adSet.id ?? ""), campaignId: String(adSet.campaign_id ?? ""), status: adSet.status ?? "UNKNOWN", dailyCents: cents(adSet.daily_budget), lifetimeCents: cents(adSet.lifetime_budget), startAt: time(adSet.start_time), endAt: time(adSet.end_time), zips: keys("zips"), cities: keys("cities"), otherPlaces: Object.entries(geo).some(([name, value]) => !["zips", "cities", "location_types"].includes(name) && (!Array.isArray(value) || value.length > 0)), platforms: adSet.targeting?.publisher_platforms ?? [] },
    ad: { id: String(ad.id ?? ""), adSetId: String(ad.adset_id ?? ""), creativeId: String(ad.creative?.id ?? ""), status: ad.status ?? "UNKNOWN", effective: ad.effective_status ?? "UNKNOWN", feedback: Object.values(ad.ad_review_feedback?.global ?? {})[0]?.slice(0, 240) ?? null, issues: (ad.issues_info?.[0]?.error_summary ?? ad.issues_info?.[0]?.error_message)?.slice(0, 240) ?? null },
    creative: { id: String(creative.id ?? ""), pageId: String(creative.object_story_spec?.page_id ?? ""), instagramId: creative.object_story_spec?.instagram_user_id ?? null, message: link?.message ?? "", headline: link?.name ?? "", description: link?.description ?? null, link: link?.link ?? "", formId: link?.call_to_action?.value?.lead_gen_form_id ?? null, cta: link?.call_to_action?.type ?? "" },
  };
}

/** Where the Owner can always see and stop it themselves. */
export const adsManagerUrl = (accountId: string, campaignId?: string): string => `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountId)}${campaignId ? `&selected_campaign_ids=${encodeURIComponent(campaignId)}` : ""}`;
