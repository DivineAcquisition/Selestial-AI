/**
 * The one translation from an approved campaign version to what an ad platform is told (docs/marketing/04-launch.md).
 * Pure. The preview, the checks, the manual launch package, the work queue and the request to the platform all start
 * here, so what the Owner approved, what is sent and what is compared afterwards are the same thing.
 *
 * `fingerprintOf` turns instructions into the text an approval is bound to: a changed word, area, date, account or
 * amount makes a different one, and the approval no longer covers it.
 */
import { META_CTA_WORDS, platformOf, type Channel, type Stages } from "./spec";
import type { AdTarget } from "./schema";

/** A destination with the tracking parameters added, keeping anything already in its address. Null for a bad address. */
export function taggedUrl(url: string, utm: { source: string; medium: string; campaign: string; content?: string }): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  parsed.searchParams.set("utm_source", utm.source || "unknown");
  parsed.searchParams.set("utm_medium", utm.medium || "unknown");
  parsed.searchParams.set("utm_campaign", utm.campaign);
  if (utm.content) parsed.searchParams.set("utm_content", utm.content);
  return parsed.toString();
}

/** The link an ad uses, with this campaign's tracking code in it. The same link everywhere. */
export function trackedLink(stages: Stages, trackingCode: string, destination = stages.channel.destinationUrl): string | null {
  if (!destination) return null;
  const channel = stages.channel.channel;
  const content = channel === "google_search" ? "rsa1" : channel?.startsWith("meta") ? "ad1" : undefined;
  return taggedUrl(destination, { source: stages.tracking.source, medium: stages.tracking.medium, campaign: trackingCode, ...(content ? { content } : {}) });
}

/**
 * daily: an average the platform may pass on a given day. total: an amount the platform itself doesn't charge past
 * over the campaign's dates (Google's campaign total budget, Meta's lifetime budget).
 */
export type Budget = { kind: "daily"; dailyCents: number } | { kind: "total"; dailyCents: number; totalCents: number };

export type GoogleInstructions = {
  platform: "google";
  accountId: string;
  name: string;
  trackingCode: string;
  budget: Budget;
  startOn: string | null;
  endOn: string | null;
  keywords: string[];
  keywordMatch: "phrase" | "exact";
  negativeKeywords: string[];
  postalCodes: string[];
  cities: string[];
  headlines: string[];
  descriptions: string[];
  finalUrl: string;
};

export type MetaInstructions = {
  platform: "meta";
  accountId: string;
  name: string;
  trackingCode: string;
  budget: Budget;
  startOn: string | null;
  endOn: string | null;
  pageId: string;
  instagramId: string | null;
  /** Leads through a published instant form, or visits to a tracked page. Never one turned into the other. */
  destination: { kind: "instant_form"; formId: string } | { kind: "website"; url: string };
  postalCodes: string[];
  cities: string[];
  radiusMiles: number | null;
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
  assetId: string;
};
export type Instructions = GoogleInstructions | MetaInstructions;

export type InstructionInput = {
  campaign: { name: string; trackingCode: string };
  stages: Stages;
  target: AdTarget;
  /** Where people land when the version names no page: the company's published booking page. */
  bookingPage?: string | null;
  /** The owner asked for a maximum the platform enforces, and how many days it runs. */
  hardLimitDays?: number | null;
};

/** What the platform will be told, or every reason it can't be yet. */
export function instructionsFor(input: InstructionInput): { ok: true; instructions: Instructions } | { ok: false; problems: string[] } {
  const { stages: s, target, campaign } = input;
  const channel = s.channel.channel;
  const problems: string[] = [];
  const need = (value: string | undefined | null, words: string) => {
    if (!value) problems.push(words);
    return value ?? "";
  };
  if (channel !== "google_search" && channel !== "meta_to_booking" && channel !== "meta_lead_form") return { ok: false, problems: ["Selestial runs Google Search, and ads on Facebook and Instagram. Launch this one from its package."] };
  const google = channel === "google_search";
  const accountId = need(target.accountId?.replace(/^act_/, "").replace(/-/g, ""), google ? "Choose the Google Ads account it runs in." : "Choose the Meta ad account it runs in.");
  const dailyCents = s.channel.dailyBudgetCents ?? 0;
  if (!Number.isInteger(dailyCents) || dailyCents < 100) problems.push("Set a daily budget of at least $1.");
  if (input.hardLimitDays && !(s.channel.startOn && s.channel.endOn)) problems.push("A maximum the ad platform enforces needs a first and last day.");
  const budget: Budget = input.hardLimitDays ? { kind: "total", dailyCents, totalCents: dailyCents * input.hardLimitDays } : { kind: "daily", dailyCents };
  const common = { accountId, name: `${campaign.name} · ${campaign.trackingCode}`, trackingCode: campaign.trackingCode, budget, startOn: s.channel.startOn ?? null, endOn: s.channel.endOn ?? null, postalCodes: [...s.audience.postalCodes], cities: [...s.audience.cities] };
  if (!common.postalCodes.length && !common.cities.length) problems.push("Add the ZIP codes or cities it may show in.");
  if (google) {
    const finalUrl = need(trackedLink(s, campaign.trackingCode, s.channel.destinationUrl || input.bookingPage || ""), "Add an https page people land on.");
    if (!s.creative.keywords.length) problems.push("Add the searches it should show for.");
    if (problems.length) return { ok: false, problems };
    return { ok: true, instructions: { platform: "google", ...common, keywords: [...s.creative.keywords], keywordMatch: s.creative.keywordMatch ?? "phrase", negativeKeywords: [...s.creative.negativeKeywords], headlines: [...s.creative.headlines], descriptions: [...s.creative.descriptions], finalUrl } };
  }
  const pageId = need(target.pageId, "Choose the Facebook Page the ad runs as.");
  const form = channel === "meta_lead_form";
  const url = form ? "" : need(trackedLink(s, campaign.trackingCode, s.channel.destinationUrl || input.bookingPage || ""), "Add an https page people land on.");
  const formId = form ? need(target.formId, "Choose one of your published Meta instant forms.") : "";
  const assetId = need(s.creative.assetIds[0], "Choose a photo for the ad.");
  const primaryText = need(s.creative.primaryTexts[0], "Write the ad's text.");
  const headline = need(s.creative.headlines[0], "Write the ad's headline.");
  const cta = need(s.creative.cta, "Choose the ad's button.");
  if (budget.kind === "daily" && common.startOn && common.startOn === common.endOn) problems.push("Meta needs more than one day for a daily budget. Add a day.");
  if (form && cta && !LEAD_FORM_CTAS.includes(cta)) problems.push(`Meta doesn't offer "${META_CTA_WORDS[s.creative.cta!]}" on an instant form. Use Get quote, Learn more or Sign up.`);
  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    instructions: {
      platform: "meta",
      ...common,
      pageId,
      instagramId: target.instagramId ?? null,
      destination: form ? { kind: "instant_form", formId } : { kind: "website", url },
      radiusMiles: s.audience.radiusMiles ?? null,
      primaryText,
      headline,
      description: s.creative.descriptions[0] ?? "",
      cta,
      assetId,
    },
  };
}

/** The buttons Meta documents for lead ads (Lead Ads guide, read December 27, 2026). */
export const LEAD_FORM_CTAS: readonly string[] = ["APPLY_NOW", "DOWNLOAD", "GET_QUOTE", "LEARN_MORE", "SIGN_UP", "SUBSCRIBE"];

/** One text for the same instructions however their keys were ordered. */
export function fingerprintOf(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprintOf).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${fingerprintOf(v)}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

/** Parts of the plan the platform is not told, said out loud so nobody reads them as working. */
export function notSent(stages: Stages): string[] {
  const channel = stages.channel.channel;
  const out: string[] = [];
  if (stages.audience.exclusions.length) out.push(`"${stages.audience.exclusions.join('", "')}": a note for the wording. The ad platform isn't told to exclude it.`);
  if (channel === "google_search") {
    if (stages.creative.callouts.length) out.push("Callouts: not sent. Add them in Google Ads if you want them.");
    if (stages.audience.radiusMiles) out.push("The distance around a city: not sent to Google. The named places are.");
  }
  if (channel?.startsWith("meta")) {
    const extra = Math.max(0, stages.creative.primaryTexts.length - 1) + Math.max(0, stages.creative.headlines.length - 1) + Math.max(0, stages.creative.assetIds.length - 1);
    if (extra) out.push("Only the first text, headline and photo are used. The others stay in Selestial.");
  }
  return out;
}

export const PLATFORM_NAME = { google: "Google Ads", meta: "Meta" } as const;
export const CHANNEL_NAME: Partial<Record<Channel, string>> = { google_search: "Google Search", meta_to_booking: "Facebook and Instagram", meta_lead_form: "Facebook and Instagram, instant form" };
export const channelName = (channel: Channel) => CHANNEL_NAME[channel] ?? channel;
/** Selestial can create and run these. Every other channel keeps its launch package. */
export const RUNNABLE: readonly Channel[] = ["google_search", "meta_to_booking", "meta_lead_form"];
export const adPlatformOf = (channel: Channel): "google" | "meta" | null => {
  const platform = RUNNABLE.includes(channel) ? platformOf(channel) : null;
  return platform === "organic" ? null : platform;
};
/** Where the Owner opens one account themselves: only when Selestial can't confirm something. */
export function providerLink(platform: "google" | "meta", accountId?: string | null, externalId?: string | null): string {
  if (platform === "google") return "https://ads.google.com/aw/campaigns";
  const id = accountId?.replace(/\D/g, "");
  return `https://adsmanager.facebook.com/adsmanager/manage/campaigns${id ? `?act=${id}${externalId ? `&selected_campaign_ids=${externalId.replace(/\D/g, "")}` : ""}` : ""}`;
}
/** The last four digits only, for a screen anyone who manages Marketing can read. */
export const maskedId = (id: string | null | undefined) => (id ? `ending ${id.replace(/\D/g, "").slice(-4)}` : "");
