/**
 * What a Marketing campaign is made of, as data: its kinds, its seven stages and their contents. Pure, so the
 * schema, the drafting step, the screens' rules and the tests read the same lists.
 *
 * One campaign has one channel. A company that wants the same offer on Meta and on Google duplicates the
 * campaign, so each has its own launch package, tracking code and results, and nothing is counted twice.
 */
import { v } from "convex/values";

import { literals } from "../statuses";

/** The kinds of work a campaign can be for (the Owner's list, December 5, 2026). */
export const SERVICE_KINDS = ["residential_recurring", "residential_one_time", "move_in_out", "commercial", "office", "short_term_rental"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const SERVICE_KIND_WORDS: Record<ServiceKind, string> = {
  residential_recurring: "Recurring home cleaning",
  residential_one_time: "One-time or deep home cleaning",
  move_in_out: "Move-in and move-out cleaning",
  commercial: "Commercial cleaning",
  office: "Office cleaning",
  short_term_rental: "Short-term rental turnovers",
};

/** What the company wants the campaign to do. The company chooses; Marketing never picks a goal on its own. */
export const GOALS = ["more_bookings", "more_recurring", "fill_open_dates", "new_area", "commercial_accounts", "rental_hosts", "promote_service"] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_WORDS: Record<Goal, string> = {
  more_bookings: "More booked cleanings",
  more_recurring: "More recurring customers",
  fill_open_dates: "Fill open dates on the schedule",
  new_area: "Grow in a new area",
  commercial_accounts: "Win commercial or office accounts",
  rental_hosts: "Win short-term rental hosts",
  promote_service: "Promote one service",
};

/**
 * Where the ads run and where people go. Local Services Ads have no ad copy to write: Google builds them from the
 * business's profile, so its package is a setup guide and a checklist.
 */
export const CHANNELS = ["meta_lead_form", "meta_to_booking", "google_search", "google_lsa", "organic"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_WORDS: Record<Channel, string> = {
  meta_lead_form: "Meta ads with an instant lead form",
  meta_to_booking: "Meta ads to your quote or booking page",
  google_search: "Google Search ads",
  google_lsa: "Google Local Services Ads",
  organic: "Organic posts (no ad spend)",
};
export const PAID_CHANNELS: readonly Channel[] = ["meta_lead_form", "meta_to_booking", "google_search", "google_lsa"];
export const platformOf = (channel: Channel): "meta" | "google" | "organic" => (channel.startsWith("meta") ? "meta" : channel.startsWith("google") ? "google" : "organic");

export const OFFER_KINDS = ["dollar_off_first", "percent_off_recurring", "free_add_on", "fast_quote", "none"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
export const OFFER_WORDS: Record<OfferKind, string> = {
  dollar_off_first: "A dollar amount off the first clean",
  percent_off_recurring: "A recurring-plan discount",
  free_add_on: "A free add-on",
  fast_quote: "No discount: a fast quote or a published price",
  none: "No offer",
};

/** Meta's call-to-action buttons that fit a cleaning business. */
export const META_CTAS = ["BOOK_NOW", "GET_QUOTE", "LEARN_MORE", "SIGN_UP", "CONTACT_US", "GET_OFFER"] as const;
export const META_CTA_WORDS: Record<(typeof META_CTAS)[number], string> = { BOOK_NOW: "Book now", GET_QUOTE: "Get quote", LEARN_MORE: "Learn more", SIGN_UP: "Sign up", CONTACT_US: "Contact us", GET_OFFER: "Get offer" };

export const STAGES = ["goal", "audience", "offer", "channel", "creative", "tracking", "review"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_WORDS: Record<Stage, { label: string; question: string }> = {
  goal: { label: "Goal and service", question: "What should this campaign do, and for which service?" },
  audience: { label: "Audience and area", question: "Who should see it, and where?" },
  offer: { label: "Offer and message", question: "What are you offering, and why should they choose you?" },
  channel: { label: "Channel and budget", question: "Where will it run, where do people go, and what will you spend?" },
  creative: { label: "Creative and destination", question: "What will people see and read?" },
  tracking: { label: "Tracking and Sales handoff", question: "How will we know it worked, and how will Sales follow up?" },
  review: { label: "Review and manual launch", question: "Is everything ready for you to launch it yourself?" },
};

export const STAGE_STATES = ["empty", "drafted", "edited", "complete"] as const;
export type StageState = (typeof STAGE_STATES)[number];

// ── Stage contents ─────────────────────────────────────────────────────────────────────────────────

export const goalStageValidator = v.object({
  goal: v.optional(literals(GOALS)),
  serviceKind: v.optional(literals(SERVICE_KINDS)),
  /** Published services (by key) the campaign sells. */
  serviceKeys: v.array(v.string()),
  why: v.string(),
});

export const audienceStageValidator = v.object({
  postalCodes: v.array(v.string()),
  cities: v.array(v.string()),
  radiusMiles: v.optional(v.number()),
  /** Who they are, in words: homeowners with busy weeks, property managers, Airbnb hosts. Never a protected trait. */
  who: v.string(),
  exclusions: v.array(v.string()),
});

export const offerStageValidator = v.object({
  kind: v.optional(literals(OFFER_KINDS)),
  amountCents: v.optional(v.number()),
  percent: v.optional(v.number()),
  addOn: v.optional(v.string()),
  /** The offer in a line, as the ad says it. */
  headline: v.string(),
  terms: v.string(),
  expiresOn: v.optional(v.string()),
  /** The message: the problem, the promise, the proof (verified facts only) and the ask. */
  problem: v.string(),
  promise: v.string(),
  proof: v.array(v.string()),
  callToAction: v.string(),
});

export const channelStageValidator = v.object({
  channel: v.optional(literals(CHANNELS)),
  /** Where people go: the company's booking page, another https page, or Meta's lead form. */
  destinationUrl: v.string(),
  dailyBudgetCents: v.optional(v.number()),
  startOn: v.optional(v.string()),
  endOn: v.optional(v.string()),
  notes: v.string(),
});

export const leadFormValidator = v.object({ intro: v.string(), questions: v.array(v.string()), privacyUrl: v.string(), thankYou: v.string() });

export const creativeStageValidator = v.object({
  /** Meta: primary text (up to 3 variations), headlines (up to 5), descriptions (up to 5), a button. */
  primaryTexts: v.array(v.string()),
  headlines: v.array(v.string()),
  descriptions: v.array(v.string()),
  cta: v.optional(literals(META_CTAS)),
  /** Creative Studio assets chosen for the ads. */
  assetIds: v.array(v.string()),
  leadForm: v.optional(leadFormValidator),
  /** Google Search: keywords, negative keywords, match type and callouts. */
  keywords: v.array(v.string()),
  negativeKeywords: v.array(v.string()),
  keywordMatch: v.optional(v.union(v.literal("phrase"), v.literal("exact"))),
  callouts: v.array(v.string()),
});

export const trackingStageValidator = v.object({
  /** utm_source and utm_medium. utm_campaign is always the campaign's tracking code. */
  source: v.string(),
  medium: v.string(),
  /** utm_content: the code of the one creative the link belongs to, so its leads can be told from another's. */
  content: v.optional(v.string()),
  /** How Sales should treat these leads: what they were promised, and how fast to answer. */
  salesNote: v.string(),
  speedToLeadMinutes: v.optional(v.number()),
  /** Whether the Owner confirmed Google auto-tagging or the Meta pixel on the destination. */
  autoTagging: v.boolean(),
  pixel: v.boolean(),
});

export const reviewStageValidator = v.object({ notes: v.string(), checked: v.array(v.string()) });

export const stagesValidator = v.object({
  goal: goalStageValidator,
  audience: audienceStageValidator,
  offer: offerStageValidator,
  channel: channelStageValidator,
  creative: creativeStageValidator,
  tracking: trackingStageValidator,
  review: reviewStageValidator,
});
export type Stages = typeof stagesValidator.type;

export const stageMarkValidator = v.object({ state: literals(STAGE_STATES), by: v.union(v.literal("agent"), v.literal("person")), at: v.number() });
export const stageMarksValidator = v.object({ goal: stageMarkValidator, audience: stageMarkValidator, offer: stageMarkValidator, channel: stageMarkValidator, creative: stageMarkValidator, tracking: stageMarkValidator, review: stageMarkValidator });
export type StageMarks = typeof stageMarksValidator.type;

/** A campaign's empty stages: nothing is filled in until the company or a draft says so. */
export function emptyStages(input: { goal?: Goal; serviceKind?: ServiceKind; channel?: Channel } = {}): Stages {
  return {
    goal: { goal: input.goal, serviceKind: input.serviceKind, serviceKeys: [], why: "" },
    audience: { postalCodes: [], cities: [], who: "", exclusions: [] },
    offer: { headline: "", terms: "", problem: "", promise: "", proof: [], callToAction: "" },
    channel: { channel: input.channel, destinationUrl: "", notes: "" },
    creative: { primaryTexts: [], headlines: [], descriptions: [], assetIds: [], keywords: [], negativeKeywords: [], callouts: [] },
    tracking: { source: "", medium: "", salesNote: "", autoTagging: false, pixel: false },
    review: { notes: "", checked: [] },
  };
}

export function emptyMarks(at: number): StageMarks {
  const mark = { state: "empty" as const, by: "person" as const, at };
  return { goal: mark, audience: mark, offer: mark, channel: mark, creative: mark, tracking: mark, review: mark };
}

/** The UTM source and medium a channel uses, unless the company changes them. */
export function defaultTracking(channel: Channel | undefined): { source: string; medium: string } {
  switch (channel) {
    case "meta_lead_form":
    case "meta_to_booking":
      return { source: "facebook", medium: "paid_social" };
    case "google_search":
      return { source: "google", medium: "cpc" };
    case "google_lsa":
      return { source: "google", medium: "local_services" };
    case "organic":
      return { source: "social", medium: "organic_social" };
    default:
      return { source: "", medium: "" };
  }
}

// ── Lifecycle ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Selestial's own status for a campaign. Separate from what a platform reports (PLATFORM_STATUSES): "launched"
 * means a person told Selestial they launched it, nothing more.
 */
export const CAMPAIGN_STATES = ["draft", "in_review", "approved", "launched", "ended", "archived"] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];
export const CAMPAIGN_STATE_WORDS: Record<CampaignState, string> = {
  draft: "Draft",
  in_review: "Waiting for approval",
  approved: "Approved, ready for you to launch",
  launched: "Launched by you",
  ended: "Ended",
  archived: "Archived",
};

/** What Meta or Google last reported about the campaign, with when. Never set by Selestial on its own. */
export const PLATFORM_STATUSES = ["not_connected", "not_launched", "not_found", "active", "paused", "ended", "unknown"] as const;
export type PlatformStatus = (typeof PLATFORM_STATUSES)[number];
export const PLATFORM_STATUS_WORDS: Record<PlatformStatus, string> = {
  not_connected: "No connection to read it from",
  not_launched: "Not launched",
  not_found: "Not found in the ad account",
  active: "Active",
  paused: "Paused",
  ended: "Ended or removed",
  unknown: "Unknown",
};

export const VERSION_STATES = ["draft", "in_review", "approved", "superseded"] as const;
export type VersionState = (typeof VERSION_STATES)[number];

// ── Organic content ────────────────────────────────────────────────────────────────────────────────

export const CONTENT_CHANNELS = ["facebook", "instagram", "google_business", "nextdoor", "tiktok", "linkedin"] as const;
export type ContentChannel = (typeof CONTENT_CHANNELS)[number];
export const CONTENT_CHANNEL_WORDS: Record<ContentChannel, string> = { facebook: "Facebook", instagram: "Instagram", google_business: "Google Business Profile", nextdoor: "Nextdoor", tiktok: "TikTok", linkedin: "LinkedIn" };
export const CONTENT_FORMATS = ["photo", "carousel", "video", "text"] as const;
export const CONTENT_STATES = ["draft", "approved", "posted", "skipped", "archived"] as const;
export type ContentState = (typeof CONTENT_STATES)[number];
/** The kinds of post a month mixes, so a plan is not twelve offers in a row. */
export const CONTENT_PILLARS = ["proof", "tips", "behind_the_scenes", "offer", "local", "team", "faq"] as const;
export const CONTENT_PILLAR_WORDS: Record<(typeof CONTENT_PILLARS)[number], string> = { proof: "Real results", tips: "Cleaning tips", behind_the_scenes: "Behind the scenes", offer: "Offer", local: "Local", team: "Meet the team", faq: "Questions customers ask" };

// ── Setup ──────────────────────────────────────────────────────────────────────────────────────────

/** Claims a draft may make only once the company confirmed them, each in its own words. */
export const CLAIM_KINDS = ["insured", "bonded", "licensed", "background_checked", "guarantee", "years", "rating", "eco", "other"] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export const CLAIM_WORDS: Record<ClaimKind, string> = {
  insured: "Insured",
  bonded: "Bonded",
  licensed: "Licensed",
  background_checked: "Background-checked team",
  guarantee: "A guarantee",
  years: "Years in business",
  rating: "A review rating",
  eco: "Eco-friendly or non-toxic products",
  other: "Something else",
};

export const claimValidator = v.object({ id: v.string(), kind: literals(CLAIM_KINDS), text: v.string(), confirmedBy: v.id("members"), confirmedAt: v.number() });
export type Claim = typeof claimValidator.type;

/** Agents Marketing hands work to. Marketing never writes their records; it opens a task they see. */
export const HANDOFF_AGENTS = ["sales", "dispatch", "retention", "quality", "customer-care", "recruiter"] as const;
export type HandoffAgent = (typeof HANDOFF_AGENTS)[number];

export const RESEARCH_KINDS = ["own_records", "research_brief", "ad_library", "keyword_ideas", "google_reviews", "site_check", "upload"] as const;
export type ResearchKind = (typeof RESEARCH_KINDS)[number];
export const RESEARCH_WORDS: Record<ResearchKind, string> = {
  own_records: "Your records",
  research_brief: "Research brief",
  ad_library: "Meta Ad Library observation",
  keyword_ideas: "Google keyword ideas",
  google_reviews: "Your Google reviews",
  site_check: "Website and booking page check",
  upload: "Something you added",
};
/**
 * What a finding rests on. record: the company's own data. reported: what Meta or Google reported. observed: seen on a page or in the Ad Library on a
 * date. estimate: a platform's estimate (keyword volumes). customer_words: what customers wrote. owner: the
 * company said so. selestial: Selestial's experience across companies, not this company's evidence.
 */
export const BASES = ["record", "reported", "observed", "estimate", "customer_words", "owner", "web", "selestial"] as const;
export type Basis = (typeof BASES)[number];
export const BASIS_WORDS: Record<Basis, string> = {
  record: "From your records",
  reported: "Reported by the ad platform",
  observed: "Observed",
  estimate: "A platform's estimate",
  customer_words: "Customers' own words",
  owner: "You told us",
  web: "Found on the web",
  selestial: "Selestial's experience, not your evidence",
};
export const findingValidator = v.object({ statement: v.string(), basis: literals(BASES), detail: v.optional(v.string()), url: v.optional(v.string()) });
export type Finding = typeof findingValidator.type;
