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
};

/** Why an approved version can't be built here, or null. Anything else keeps its launch package, and a person launches it. */
export function planProblem(stages: Stages, input: { formId: string | undefined; formPublished: boolean; pictureReady: boolean; currency: string | null; link: string | null; notSpecial: boolean; today: string }): string | null {
  const { channel, audience, creative, goal } = stages;
  const manual = "Launch this one yourself from its launch package.";
  if (channel.channel !== "meta_lead_form" && channel.channel !== "meta_to_booking") return `Only Meta campaigns are made here. ${manual}`;
  if (!goal.serviceKind) return "The approved version doesn't say which service it is for.";
  if (input.currency !== "USD") return `This ad account is in ${input.currency ?? "an unknown currency"}. Selestial makes campaigns only in US dollar accounts for now. ${manual}`;
  if (!channel.dailyBudgetCents || channel.dailyBudgetCents < 100) return "The approved version has no daily budget.";
  if (channel.endOn && channel.endOn <= input.today) return "The approved version's end date has passed.";
  if (!audience.postalCodes.length || audience.postalCodes.some((zip) => !/^\d{5}$/.test(zip))) return `Selestial aims ads by US ZIP code only for now. ${manual}`;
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

/** What Meta is asked to make, exactly. The same input always gives the same words, so a repeated request matches its key. */
export function objectBody(kind: ObjectKind, plan: MetaPlan, made: MadeIds): { path: string; params: Record<string, string> } {
  const account = `/act_${known(plan.accountId)}`;
  const lead = plan.formId !== undefined;
  if (kind === "campaign")
    return { path: `${account}/campaigns`, params: { name: plan.name, objective: plan.objective, buying_type: "AUCTION", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false", status: "PAUSED" } };
  if (kind === "creative") {
    const data = { message: plan.message, name: plan.headline, ...(plan.description ? { description: plan.description } : {}), link: lead ? "http://fb.me/" : plan.link!, picture: plan.pictureUrl, call_to_action: lead ? { type: plan.button, value: { lead_gen_form_id: known(plan.formId!) } } : { type: plan.button, value: { link: plan.link! } } };
    return { path: `${account}/adcreatives`, params: { name: `${plan.name} creative`, object_story_spec: JSON.stringify({ page_id: known(plan.pageId), link_data: data }) } };
  }
  if (kind === "adset")
    return {
      path: `${account}/adsets`,
      params: {
        name: `${plan.name} ad set`,
        campaign_id: known(made.campaign ?? ""),
        daily_budget: String(plan.dailyCents),
        billing_event: "IMPRESSIONS",
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        optimization_goal: lead ? "LEAD_GENERATION" : "LINK_CLICKS",
        destination_type: lead ? "ON_AD" : "WEBSITE",
        ...(lead ? { promoted_object: JSON.stringify({ page_id: known(plan.pageId) }) } : {}),
        targeting: JSON.stringify({ geo_locations: { zips: plan.zips.map((zip) => ({ key: `US:${zip}` })), location_types: ["home", "recent"] }, targeting_automation: { advantage_audience: 0 } }),
        ...(plan.startsAt ? { start_time: new Date(plan.startsAt).toISOString() } : {}),
        status: "PAUSED",
      },
    };
  return { path: `${account}/ads`, params: { name: `${plan.name} ad`, adset_id: known(made.adset ?? ""), creative: JSON.stringify({ creative_id: known(made.creative ?? "") }), status: "PAUSED" } };
}
export const BUILD_ORDER: readonly ObjectKind[] = ["campaign", "creative", "adset", "ad"];

export async function createObject(app: MetaApp, token: string, kind: ObjectKind, plan: MetaPlan, made: MadeIds, key: string, fetcher?: Fetch): Promise<string> {
  const { path, params } = objectBody(kind, plan, made);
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

/** Where the Owner can always see and stop it themselves. */
export const adsManagerUrl = (accountId: string, campaignId?: string): string => `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountId)}${campaignId ? `&selected_campaign_ids=${encodeURIComponent(campaignId)}` : ""}`;
