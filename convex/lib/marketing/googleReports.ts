/**
 * Google Ads, read only, for Marketing (docs/marketing/00-architecture.md, "Present but unverified"): daily spend,
 * impressions, clicks and conversions for the campaigns an Owner said they launched, each campaign's status as
 * Google reports it, and keyword ideas for research. Every call here is a Google Ads query or the Keyword Planner
 * idea service; none of them changes an account. Google's `adwords` scope can't be narrowed to read-only, so
 * read-only is this code's promise, enforced by convex/marketingBoundaries.test.ts.
 *
 * NOT VERIFIED against the live API in this build: no developer token or live account was used. The request shapes
 * follow Google Ads API v26. Keyword ideas need a developer token with Basic or Standard access.
 */
import { adsVersion, customerId, search } from "../google/ads";
import { googleCall, GoogleError, type Fetch } from "../google/http";
import type { PlatformStatus } from "./spec";

export type DailyRow = { externalCampaignId: string; day: string; spendCents: number; impressions: number; clicks: number; platformLeads: number };

const digits = (value: string) => value.replace(/\D/g, "");
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

/** The campaign ids a person typed, as Google Ads ids. Anything else is dropped rather than put in a query. */
export function googleCampaignIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => digits(id.replace(/^customers\/\d+\/campaigns\//, ""))).filter((id) => id.length >= 4 && id.length <= 20))].slice(0, 50);
}

/** One row per campaign and day from `from` to `to` (YYYY-MM-DD, the account's time zone). Cost is micros, rounded to cents. */
export async function campaignDaily(token: string, developerToken: string, account: string, ids: readonly string[], from: string, to: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<DailyRow[]> {
  const campaigns = googleCampaignIds(ids);
  if (!campaigns.length) return [];
  if (!dayPattern.test(from) || !dayPattern.test(to)) throw new GoogleError("invalid", "The dates to read are not valid.");
  const rows = await search<{ campaign?: { id?: string }; segments?: { date?: string }; metrics?: { costMicros?: string; impressions?: string; clicks?: string; conversions?: number } }>(
    token,
    developerToken,
    account,
    `SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE campaign.id IN (${campaigns.join(", ")}) AND segments.date BETWEEN '${from}' AND '${to}'`,
    loginCustomerId,
    fetcher,
  );
  return rows
    .filter((row) => row.campaign?.id && row.segments?.date && dayPattern.test(row.segments.date))
    .map((row) => ({
      externalCampaignId: String(row.campaign!.id),
      day: row.segments!.date!,
      spendCents: Math.max(0, Math.round(Number(row.metrics?.costMicros ?? 0) / 10_000)),
      impressions: Math.max(0, Math.round(Number(row.metrics?.impressions ?? 0))),
      clicks: Math.max(0, Math.round(Number(row.metrics?.clicks ?? 0))),
      platformLeads: Math.max(0, Math.round(Number(row.metrics?.conversions ?? 0))),
    }));
}

const GOOGLE_STATUS: Record<string, PlatformStatus> = { ENABLED: "active", PAUSED: "paused", REMOVED: "ended" };

/** Each campaign's status as Google reports it. A campaign Google doesn't return is "not found", never guessed. */
export async function campaignStatuses(token: string, developerToken: string, account: string, ids: readonly string[], loginCustomerId?: string | null, fetcher?: Fetch): Promise<Map<string, { status: PlatformStatus; detail: string }>> {
  const campaigns = googleCampaignIds(ids);
  const out = new Map<string, { status: PlatformStatus; detail: string }>();
  if (!campaigns.length) return out;
  const rows = await search<{ campaign?: { id?: string; status?: string; servingStatus?: string; name?: string } }>(token, developerToken, account, `SELECT campaign.id, campaign.name, campaign.status, campaign.serving_status FROM campaign WHERE campaign.id IN (${campaigns.join(", ")})`, loginCustomerId, fetcher);
  for (const row of rows) {
    const id = row.campaign?.id ? String(row.campaign.id) : null;
    if (!id) continue;
    const raw = row.campaign?.status ?? "";
    const serving = row.campaign?.servingStatus ?? "";
    const status: PlatformStatus = serving === "ENDED" ? "ended" : (GOOGLE_STATUS[raw] ?? "unknown");
    out.set(id, { status, detail: [row.campaign?.name, raw && `status ${raw}`, serving && serving !== "SERVING" && `serving ${serving}`].filter(Boolean).join(" · ").slice(0, 200) });
  }
  for (const id of campaigns) if (!out.has(id)) out.set(id, { status: "not_found", detail: "Google Ads didn't return this campaign id for the ad account." });
  return out;
}

export type KeywordIdea = { text: string; monthlySearches: number | null; competition: string | null; lowBidCents: number | null; highBidCents: number | null };

/**
 * Keyword ideas from Google's Keyword Planner for some seed words, in a place (geo target constant ids, such as
 * 1026201 for Austin), in English. A read: it changes nothing in the account. Needs Basic or Standard API access.
 */
export async function keywordIdeas(token: string, developerToken: string, account: string, seeds: readonly string[], geoTargets: readonly string[], loginCustomerId?: string | null, fetcher?: Fetch): Promise<KeywordIdea[]> {
  const words = [...new Set(seeds.map((s) => s.replace(/\s+/g, " ").trim().toLowerCase()).filter((s) => s.length >= 2 && s.length <= 80))].slice(0, 10);
  if (!words.length) return [];
  const geo = geoTargets.map(digits).filter(Boolean).slice(0, 10);
  const login = loginCustomerId?.replace(/-/g, "").trim();
  const body = await googleCall<{ results?: { text?: string; keywordIdeaMetrics?: { avgMonthlySearches?: string; competition?: string; lowTopOfPageBidMicros?: string; highTopOfPageBidMicros?: string } }[] }>(
    `https://googleads.googleapis.com/${adsVersion()}/customers/${customerId(account)}:generateKeywordIdeas`,
    token,
    {
      method: "POST",
      body: { language: "languageConstants/1000", keywordPlanNetwork: "GOOGLE_SEARCH", ...(geo.length ? { geoTargetConstants: geo.map((id) => `geoTargetConstants/${id}`) } : {}), keywordSeed: { keywords: words }, pageSize: 50 },
      headers: { ...(developerToken ? { "developer-token": developerToken } : {}), ...(login && /^\d{10}$/.test(login) ? { "login-customer-id": login } : {}) },
      fetcher,
    },
  );
  const micros = (value: string | undefined) => (value === undefined || value === null || value === "" ? null : Math.round(Number(value) / 10_000));
  return (body.results ?? [])
    .filter((row) => typeof row.text === "string" && row.text.length <= 80)
    .slice(0, 50)
    .map((row) => ({
      text: row.text!,
      monthlySearches: row.keywordIdeaMetrics?.avgMonthlySearches ? Number(row.keywordIdeaMetrics.avgMonthlySearches) : null,
      competition: row.keywordIdeaMetrics?.competition ?? null,
      lowBidCents: micros(row.keywordIdeaMetrics?.lowTopOfPageBidMicros),
      highBidCents: micros(row.keywordIdeaMetrics?.highTopOfPageBidMicros),
    }));
}
