/**
 * What a platform has, compared with what the Owner approved (docs/marketing/04-launch.md). Pure. Read after a campaign
 * is made and again right before it is turned on: any difference stops it, and the difference is said in words.
 * `applied` lists what was seen in the account, so a screen says "excluded" or "tracked" only when it is.
 */
import type { LiveCampaign } from "../google/ads";
import { dayWords, usd } from "./launchPlan";
import type { GoogleInstructions, MetaInstructions } from "./instructions";
import type { MetaLive } from "./metaAds";
import type { Delivery } from "./schema";

export type Readback = { matches: boolean; differences: string[]; applied: string[] };
const low = (values: readonly string[]) => [...new Set(values.map((v) => v.trim().toLowerCase()))].sort();
const same = (a: readonly string[], b: readonly string[]) => low(a).join("\n") === low(b).join("\n");
const missing = (want: readonly string[], have: readonly string[]) => low(want).filter((v) => !low(have).includes(v));
const some = (values: readonly string[]) => `${values.slice(0, 4).join(", ")}${values.length > 4 ? ` and ${values.length - 4} more` : ""}`;
const done = (differences: string[], applied: string[]): Readback => ({ matches: differences.length === 0, differences, applied });

export type GooglePlan = Pick<GoogleInstructions, "budget" | "startOn" | "endOn" | "keywords" | "keywordMatch" | "negativeKeywords" | "headlines" | "descriptions" | "finalUrl"> & { geoTargets: string[] };

export function compareGoogle(plan: GooglePlan, live: LiveCampaign, today: string): Readback {
  const out: string[] = [];
  const ok: string[] = [];
  const amount = plan.budget.kind === "total" ? plan.budget.totalCents : plan.budget.dailyCents;
  const has = plan.budget.kind === "total" ? live.totalMicros : live.dailyMicros;
  const per = plan.budget.kind === "total" ? "in total" : "a day";
  if (has !== amount * 10_000) out.push(`Budget: you approved ${usd(amount)} ${per}, Google Ads has ${has === null ? "none" : `${usd(Math.round(has / 10_000))} ${per}`}.`);
  else ok.push(`Budget ${usd(amount)} ${per}`);
  if (live.shared) out.push("Budget: it is shared with other campaigns in the account.");
  if (plan.endOn && live.endOn !== plan.endOn) out.push(`Last day: you approved ${plan.endOn}, Google Ads has ${live.endOn ?? "none"}.`);
  else if (plan.endOn) ok.push(`Ends ${dayWords(plan.endOn)}`);
  // A first day that has come no longer changes when it can run.
  if (plan.startOn && plan.startOn > today && live.startOn !== plan.startOn) out.push(`First day: you approved ${plan.startOn}, Google Ads has ${live.startOn ?? "none"}.`);
  if (!same(plan.geoTargets, live.geoTargets)) out.push("Places: the areas in Google Ads aren't the ones you approved.");
  else ok.push(`${plan.geoTargets.length} place${plan.geoTargets.length === 1 ? "" : "s"}, people in them only`);
  if (!live.presenceOnly) out.push("Places: Google Ads would also show it to people outside them.");
  if (live.searchPartners || live.display) out.push("Networks: Google Ads has more than Google Search turned on.");
  else ok.push("Google Search only");
  const lost = missing(plan.negativeKeywords, live.negatives);
  if (lost.length) out.push(`Excluded searches not in Google Ads: ${some(lost)}.`);
  else if (plan.negativeKeywords.length) ok.push(`${low(plan.negativeKeywords).length} excluded searches`);
  if (!same(plan.keywords, live.keywords.map((k) => k.text))) out.push("Searches: the keywords in Google Ads aren't the ones you approved.");
  else if (live.keywords.some((k) => k.match !== (plan.keywordMatch === "exact" ? "EXACT" : "PHRASE"))) out.push(`Searches: Google Ads isn't matching them as ${plan.keywordMatch}.`);
  else ok.push(`${plan.keywords.length} searches, ${plan.keywordMatch} match`);
  const ad = live.ads[0];
  if (live.ads.length !== 1 || !ad) out.push(live.ads.length ? "Ads: there is more than the one you approved." : "Ads: there is none in the account.");
  else {
    if (ad.finalUrls.length !== 1 || ad.finalUrls[0] !== plan.finalUrl) out.push("Link: the ad doesn't go to the tracked page you approved.");
    else ok.push("Tracked link");
    if (!same(plan.headlines, ad.headlines) || !same(plan.descriptions, ad.descriptions)) out.push("Words: the ad's text isn't what you approved.");
    else ok.push("Your words");
  }
  return done(out, ok);
}

/** What Google Ads was last seen doing. Eligible isn't delivering: that needs impressions, which the caller adds. */
export function googleDelivery(live: LiveCampaign | null, impressions: number): { delivery: Delivery; words: string } {
  if (!live) return { delivery: "unknown", words: "Google Ads didn't return this campaign." };
  const ad = live.ads[0];
  if (live.status === "REMOVED") return { delivery: "ended", words: "Removed in Google Ads." };
  if (live.primaryStatus === "ENDED") return { delivery: "ended", words: "Google Ads says it has ended." };
  if (ad?.approval === "DISAPPROVED") return { delivery: "rejected", words: "Google didn't approve the ad." };
  if (live.status === "PAUSED") return { delivery: "paused", words: "Paused in Google Ads." };
  if (live.status !== "ENABLED") return { delivery: "unknown", words: `Google Ads answered "${live.status}".` };
  if (ad?.review === "REVIEW_IN_PROGRESS" && ad.approval !== "APPROVED" && ad.approval !== "APPROVED_LIMITED") return { delivery: "in_review", words: "Google is reviewing the ad. It isn't showing yet." };
  if (live.primaryStatus === "NOT_ELIGIBLE" || live.primaryStatus === "MISCONFIGURED") return { delivery: "blocked", words: `Google Ads says it can't show${live.reasons.length ? `: ${live.reasons.slice(0, 3).join(", ").toLowerCase().replace(/_/g, " ")}` : ""}.` };
  if (live.primaryStatus === "PENDING") return { delivery: "eligible", words: "Turned on. Its first day hasn't started." };
  if (["ELIGIBLE", "LEARNING", "LIMITED"].includes(live.primaryStatus)) return impressions > 0 ? { delivery: "delivering", words: `Showing. ${impressions.toLocaleString("en-US")} times seen so far, as Google reported.` } : { delivery: "eligible", words: "Turned on and allowed to show. Google hasn't reported anyone seeing it yet." };
  return { delivery: "unknown", words: "Google Ads didn't say whether it can show." };
}

export function compareMeta(plan: MetaInstructions, live: MetaLive, expect: { startAt: number | null; endAt: number | null; imageHash: string; places: MetaPlaces; now: number }): Readback {
  const out: string[] = [];
  const ok: string[] = [];
  const total = plan.budget.kind === "total";
  const amount = total ? (plan.budget as { totalCents: number }).totalCents : plan.budget.dailyCents;
  const has = total ? live.adSet.lifetimeCents : live.adSet.dailyCents;
  const per = total ? "in total" : "a day";
  if (has !== amount) out.push(`Budget: you approved ${usd(amount)} ${per}, Meta has ${has === null ? "none" : `${usd(has)} ${per}`}.`);
  else ok.push(`Budget ${usd(amount)} ${per}`);
  if (live.campaign.dailyCents !== null || live.campaign.lifetimeCents !== null) out.push("Budget: Meta has one on the campaign as well as the ad set.");
  if (live.campaign.objective !== (plan.destination.kind === "instant_form" ? "OUTCOME_LEADS" : "OUTCOME_TRAFFIC")) out.push("Goal: Meta has a different objective.");
  if (live.adSet.campaignId !== live.campaign.id || live.ad.adSetId !== live.adSet.id) out.push("The ad isn't inside the campaign you approved.");
  if (expect.endAt !== null && live.adSet.endAt !== expect.endAt) out.push(`Last day: Meta has ${live.adSet.endAt === null ? "none" : "a different one"}.`);
  else if (plan.endOn) ok.push(`Ends ${dayWords(plan.endOn)}`);
  if (expect.startAt !== null && expect.startAt > expect.now && live.adSet.startAt !== expect.startAt) out.push("First day: Meta has a different one.");
  if (!same(expect.places.zips, live.adSet.zips) || !same(expect.places.cities.map((c) => c.key), live.adSet.cities) || live.adSet.otherPlaces) out.push("Places: the areas in Meta aren't the ones you approved.");
  else ok.push(`${live.adSet.zips.length + live.adSet.cities.length} place${live.adSet.zips.length + live.adSet.cities.length === 1 ? "" : "s"}`);
  if (live.ad.creativeId !== live.creative.id) out.push("The ad uses a different creative.");
  const c = live.creative;
  if (c.pageId !== plan.pageId) out.push("Page: the ad runs as a different Facebook Page.");
  if (c.message !== plan.primaryText || c.headline !== plan.headline || (c.description ?? "") !== plan.description || c.cta !== plan.cta) out.push("Words: the ad's text or button isn't what you approved.");
  else ok.push("Your words");
  if (c.imageHash !== expect.imageHash) out.push("Photo: the ad uses a different one.");
  else ok.push("Your photo");
  if (plan.destination.kind === "website" ? c.link !== plan.destination.url : c.formId !== plan.destination.formId) out.push(plan.destination.kind === "website" ? "Link: the ad doesn't go to the tracked page you approved." : "Form: the ad opens a different instant form.");
  else ok.push(plan.destination.kind === "website" ? "Tracked link" : "Your instant form");
  if (plan.instagramId && c.instagramId !== plan.instagramId) out.push("Instagram: the ad runs as a different account.");
  if (!same(plan.instagramId ? ["facebook", "instagram"] : ["facebook"], live.adSet.platforms)) out.push("Where it shows: Meta has different places turned on.");
  return done(out, ok);
}
export type MetaPlaces = { zips: string[]; cities: { key: string; name: string }[] };

export function metaDelivery(live: MetaLive | null, impressions: number): { delivery: Delivery; words: string } {
  if (!live) return { delivery: "unknown", words: "Meta didn't return this campaign." };
  const s = live.ad.effective;
  if (["DELETED", "ARCHIVED"].includes(s) || ["DELETED", "ARCHIVED"].includes(live.campaign.status)) return { delivery: "ended", words: "Archived or deleted in Meta." };
  if (s === "DISAPPROVED") return { delivery: "rejected", words: `Meta didn't approve the ad${live.ad.feedback ? `: ${live.ad.feedback}` : "."}` };
  if (live.adSet.endAt !== null && live.adSet.endAt <= live.at) return { delivery: "ended", words: "Its last day has passed in Meta." };
  if (["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"].includes(s) || live.campaign.status === "PAUSED") return { delivery: "paused", words: "Paused in Meta." };
  if (s === "PENDING_REVIEW" || s === "IN_PROCESS" || s === "PREAPPROVED") return { delivery: "in_review", words: "Meta is reviewing the ad. It isn't showing yet." };
  if (s === "PENDING_BILLING_INFO") return { delivery: "blocked", words: "Meta needs billing information in the ad account before it can show." };
  if (s === "WITH_ISSUES") return { delivery: "blocked", words: `Meta says the ad has a problem${live.ad.issues ? `: ${live.ad.issues}` : "."}` };
  if (s === "ACTIVE") return impressions > 0 ? { delivery: "delivering", words: `Showing. ${impressions.toLocaleString("en-US")} times seen so far, as Meta reported.` } : { delivery: "eligible", words: "Turned on and allowed to show. Meta hasn't reported anyone seeing it yet." };
  return { delivery: "unknown", words: `Meta answered "${s}".` };
}
