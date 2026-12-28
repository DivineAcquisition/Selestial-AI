/**
 * Creative sets (docs/marketing/09-creative-sets.md): what a set, an item and a shot are. Validators, words and limits
 * only, with no database and no prices, so the screens, the planner, the quote and the tests all read the same shapes.
 */
import { v } from "convex/values";

import { literals } from "../statuses";

export const SET_GOALS = ["recurring_home", "first_deep_clean", "move_out", "commercial_walkthrough", "custom"] as const;
export type SetGoal = (typeof SET_GOALS)[number];
export const SET_GOAL_WORDS: Record<SetGoal, { label: string; hint: string; name: string }> = {
  recurring_home: { label: "Recurring home cleaning", hint: "Weekly and every-other-week clients", name: "Recurring cleaning ads" },
  first_deep_clean: { label: "First deep clean", hint: "New clients, starting with one big clean", name: "First deep clean ads" },
  move_out: { label: "Move-out cleaning", hint: "Renters, sellers and property managers", name: "Move-out ads" },
  commercial_walkthrough: { label: "Commercial walkthroughs", hint: "Offices that want to see you first", name: "Walkthrough ads" },
  custom: { label: "Something else", hint: "Say it in your own words", name: "Ad set" },
};

export const FORMATS = ["static", "carousel", "before_after", "animated", "narrated", "presenter", "cinematic"] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_WORDS: Record<Format, { label: string; plural: string; about: string }> = {
  static: { label: "Picture ad", plural: "picture ads", about: "One picture with your offer on it." },
  carousel: { label: "Carousel", plural: "carousels", about: "A few cards people swipe through, in order." },
  before_after: { label: "Before and after", plural: "before-and-afters", about: "Two real photos of the same job, unedited." },
  animated: { label: "Animated ad", plural: "animated ads", about: "Pictures and words that move. No voice." },
  narrated: { label: "Narrated reel", plural: "narrated reels", about: "Short video with a voice and captions." },
  presenter: { label: "Presenter ad", plural: "presenter ads", about: "A person who agreed to appear talks to camera." },
  cinematic: { label: "Cinematic ad", plural: "cinematic ads", about: "Several filmed-looking shots with titles." },
};
export const VIDEO_FORMATS: readonly Format[] = ["animated", "narrated", "presenter", "cinematic"];
export const isVideoFormat = (format: Format) => VIDEO_FORMATS.includes(format);

export const RATIOS = ["1:1", "4:5", "9:16"] as const;
export type Ratio = (typeof RATIOS)[number];
export const DIMENSIONS: Record<Ratio, { width: number; height: number; label: string }> = {
  "1:1": { width: 1080, height: 1080, label: "Square" },
  "4:5": { width: 1080, height: 1350, label: "Feed" },
  "9:16": { width: 1080, height: 1920, label: "Story and reel" },
};

/** What a set may hold. */
export const LIMITS = { items: 24, shots: 6, headline: 70, support: 90, offer: 60, cta: 30, area: 60, narration: 600, prompt: 600, minShotSeconds: 2, maxShotSeconds: 10, maxVideoSeconds: 45 } as const;
/** Seconds one generated clip can be. The published clip rate and both providers cover six. */
export const CLIP_SECONDS = 6;
/** How fast narration is read, for checking a script's length before anything is paid for. */
export const WORDS_PER_SECOND = 2.6;

export const TIERS = ["standard", "premium"] as const;
export type Tier = (typeof TIERS)[number];

/**
 * Where a shot's picture comes from.
 *   asset   something already in Creative Studio, used as it is
 *   image   a new illustrative picture from this description
 *   clip    a new illustrative clip from this description
 *   upload  something only the company can provide; the item waits for it
 *   card    no picture: words on the brand's color
 */
export const shotSourceValidator = v.union(
  v.object({ kind: v.literal("asset"), assetId: v.id("mediaAssets") }),
  v.object({ kind: v.literal("image"), prompt: v.string() }),
  v.object({ kind: v.literal("clip"), prompt: v.string() }),
  v.object({ kind: v.literal("upload"), needs: v.string() }),
  v.object({ kind: v.literal("card") }),
);
export type ShotSource = typeof shotSourceValidator.type;

export const shotValidator = v.object({
  /** Stable within the item, so one shot can be replaced on its own. */
  key: v.string(),
  source: shotSourceValidator,
  /** What was made for this shot from its description. Kept while the description is unchanged, so an edit elsewhere never makes it again. */
  made: v.optional(v.object({ assetId: v.id("mediaAssets"), prompt: v.string() })),
  seconds: v.number(),
  /** The words on this shot or card. */
  text: v.string(),
  /** Where the picture is cropped around, 0 to 1. */
  focus: v.optional(v.object({ x: v.number(), y: v.number() })),
});
export type Shot = typeof shotValidator.type;

/** What a person can change on one ad. */
export const itemContentValidator = v.object({
  title: v.string(),
  headline: v.string(),
  support: v.string(),
  offer: v.string(),
  area: v.string(),
  cta: v.string(),
  narration: v.string(),
  ratios: v.array(literals(RATIOS)),
  shots: v.array(shotValidator),
  tier: literals(TIERS),
});
export type ItemContent = typeof itemContentValidator.type;

export const briefValidator = v.object({
  goal: literals(SET_GOALS),
  /** For "Something else": what the person asked for, in their words. Data, never instructions. */
  custom: v.string(),
  services: v.array(v.string()),
  areas: v.array(v.string()),
  audience: v.string(),
  offer: v.string(),
  cta: v.string(),
  destination: v.string(),
  logoAssetId: v.optional(v.id("mediaAssets")),
});
export type Brief = typeof briefValidator.type;

export const SET_STATES = ["planning", "authorizing", "producing", "ready"] as const;
export type SetState = (typeof SET_STATES)[number];
/**
 *   planned     being planned or edited; nothing is held or being made
 *   authorizing approved; its credits are being held
 *   making      its pictures, clips or voice are being made
 *   rendering   the finished ad is being put together
 *   delivered   finished and in the library
 *   failed      not finished and not charged
 *   canceled    stopped by a person and not charged
 */
export const ITEM_STATES = ["planned", "authorizing", "making", "rendering", "delivered", "failed", "canceled"] as const;
export type ItemState = (typeof ITEM_STATES)[number];
export const ACTIVE_ITEM: readonly ItemState[] = ["authorizing", "making", "rendering"];

/** The goal, in the words Marketing's campaigns use. */
export const CAMPAIGN_KIND: Record<SetGoal, "residential_recurring" | "residential_one_time" | "move_in_out" | "commercial" | undefined> = {
  recurring_home: "residential_recurring",
  first_deep_clean: "residential_one_time",
  move_out: "move_in_out",
  commercial_walkthrough: "commercial",
  custom: undefined,
};

/** The short code a finished ad carries (utm_content, and the ad's name), so its own leads and spend can be told apart. */
export const CREATIVE_CODE = /^cr-[a-z2-9]{7}$/;

const PRIVATE_PATTERNS: { pattern: RegExp; words: string }[] = [
  { pattern: /[\w.+-]+@[\w-]+\.[\w.]+/, words: "an email address" },
  { pattern: /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]?\d{4}\b/, words: "a phone number" },
  { pattern: /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Z][\w'-]*(?:\s+[A-Z][\w'-]*){0,3}\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|ct|court|way|pl|place|ter|terrace|cir|circle|pkwy|hwy)\b\.?/i, words: "a street address" },
];

/** Why a description can't be sent to a picture or video maker, or null. Customer details never go in one. */
export function privateDetail(text: string): string | null {
  for (const { pattern, words } of PRIVATE_PATTERNS) if (pattern.test(text)) return `Take out ${words}. Descriptions for new pictures can't include anyone's private details.`;
  return null;
}

/** Descriptions that ask for proof only a real job can give. */
const FAKE_PROOF = /\bbefore[\s-]*(?:and|&|\/)[\s-]*after\b|\btestimonial\b|\breal (?:customer|client)\b|\b(?:customer|client) (?:says|saying|review)\b/i;
export const fakeProof = (text: string): string | null => (FAKE_PROOF.test(text) ? "A made picture can't stand in for a real result or a real customer. Use your own photos for that." : null);

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
export const narrationSeconds = (text: string) => Math.ceil(wordCount(text) / WORDS_PER_SECOND);
