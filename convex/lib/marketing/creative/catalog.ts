/**
 * Ad creative sets (docs/marketing/11-ad-creative-sets.md): the styles an owner picks from, what each needs, the sizes, and
 * the starting mixes. Pure, so the screens, the server's rules and the tests read the same lists.
 *
 * Three things stay apart. A style is what kind of ad it is. A treatment is how that one ad is made: a before-and-after
 * can be a split picture, cards or a short reveal, and is one ad whichever it is. A size is a version of an ad, never
 * another ad. None of this is a Meta ad set, a budget or an audience.
 */
import { SERVICE_KIND_WORDS, type ServiceKind } from "../spec";

export const STYLES = ["static", "ugc_video", "animation", "before_after", "process_reel", "review_card", "service_carousel", "meet_team"] as const;
export type Style = (typeof STYLES)[number];
export const TREATMENTS = ["picture", "type_only", "creator_upload", "record_script", "ai_presenter", "checklist", "booking_steps", "schedule", "split", "cards", "reveal", "reel", "quote_card", "quote_video", "team_photo", "team_video"] as const;
export type Treatment = (typeof TREATMENTS)[number];
export type Output = "image" | "carousel" | "video";

/** What a choice needs from the company before it can be made for real. */
export type Need = "none" | "photo" | "pair" | "clip" | "presenter" | "quote" | "team";

export type StyleSpec = {
  id: Style;
  name: string;
  useCase: string;
  needsWords: string;
  treatments: readonly { id: Treatment; label: string; output: Output; need: Need; words: string }[];
};

export const STYLE_SPECS: Record<Style, StyleSpec> = {
  static: {
    id: "static",
    name: "Static",
    useCase: "One clear message over a clean picture",
    needsWords: "A photo you may use, or none: it can be all type.",
    treatments: [
      { id: "picture", label: "Over a photo", output: "image", need: "photo", words: "Your photo, framed, with a headline and a button." },
      { id: "type_only", label: "Type and shapes", output: "image", need: "none", words: "No photo. Your colors, a headline and what's included." },
    ],
  },
  ugc_video: {
    id: "ugc_video",
    name: "UGC-style video",
    useCase: "A person talking to the camera, like a friend would",
    needsWords: "A clip of someone speaking. Record it from the script, upload one, or bring in a labelled AI presenter.",
    treatments: [
      { id: "record_script", label: "Record from a script", output: "video", need: "clip", words: "You get a script, a shot list and a recording checklist." },
      { id: "creator_upload", label: "Upload a creator's clip", output: "video", need: "clip", words: "Trim it, caption it and add your end card." },
      { id: "ai_presenter", label: "AI presenter, labelled", output: "video", need: "presenter", words: "Made in another tool, brought in here and labelled on screen." },
    ],
  },
  animation: {
    id: "animation",
    name: "Animation",
    useCase: "What's included, moving",
    needsWords: "Made from your published service.",
    treatments: [
      { id: "checklist", label: "Service checklist", output: "video", need: "none", words: "Each thing you clean, ticked off." },
      { id: "booking_steps", label: "How booking works", output: "video", need: "none", words: "The steps on your own page." },
      { id: "schedule", label: "Recurring schedule", output: "video", need: "none", words: "A month of visits on a calendar." },
    ],
  },
  before_after: {
    id: "before_after",
    name: "Before & after",
    useCase: "The same room, from one real job",
    needsWords: "Two photos of the same space from the same job, with permission.",
    treatments: [
      { id: "split", label: "Split picture", output: "image", need: "pair", words: "Both halves in one picture." },
      { id: "cards", label: "Two cards", output: "carousel", need: "pair", words: "Swipe from before to after." },
      { id: "reveal", label: "Short reveal", output: "video", need: "pair", words: "The after wipes over the before." },
    ],
  },
  process_reel: {
    id: "process_reel",
    name: "Cleaning in action",
    useCase: "A satisfying close-up of real work",
    needsWords: "A real clip of a sink, stovetop, glass or floor.",
    treatments: [{ id: "reel", label: "Short reel", output: "video", need: "clip", words: "Choose where it starts, ends and how fast it plays." }],
  },
  review_card: {
    id: "review_card",
    name: "Review spotlight",
    useCase: "A real customer's words",
    needsWords: "A review you may reuse, copied word for word.",
    treatments: [
      { id: "quote_card", label: "Picture", output: "image", need: "quote", words: "Their words on your colors. No photo needed." },
      { id: "quote_video", label: "Moving card", output: "video", need: "quote", words: "The same words, a line at a time." },
    ],
  },
  service_carousel: {
    id: "service_carousel",
    name: "Service carousel",
    useCase: "Room by room, card by card",
    needsWords: "Made from your published service. Room photos are optional.",
    treatments: [{ id: "cards", label: "3 to 5 cards", output: "carousel", need: "none", words: "A cover, what's included, and how to book." }],
  },
  meet_team: {
    id: "meet_team",
    name: "Meet the team",
    useCase: "The person who comes to the door",
    needsWords: "A photo or clip of someone on your team who agreed to be in ads.",
    treatments: [
      { id: "team_photo", label: "Photo", output: "image", need: "team", words: "Their picture, name and a short hello." },
      { id: "team_video", label: "Video", output: "video", need: "clip", words: "They say hello themselves." },
    ],
  },
};

/** The three shown first. The rest open with "See all styles". */
export const STARTING_STYLES: readonly Style[] = ["static", "ugc_video", "animation"];

export function treatmentOf(style: Style, treatment: Treatment) {
  const spec = STYLE_SPECS[style].treatments.find((t) => t.id === treatment);
  return spec ?? STYLE_SPECS[style].treatments[0];
}
export const validTreatment = (style: Style, treatment: Treatment) => STYLE_SPECS[style].treatments.some((t) => t.id === treatment);

// ── Sizes ────────────────────────────────────────────────────────────────────────────────────────

export const SIZES = ["4x5", "1x1", "9x16"] as const;
export type Size = (typeof SIZES)[number];
/**
 * `safe` is the part of the picture an app's own buttons and captions don't cover, as shares of the height and width.
 * For 9:16 it is the widest margin usually given for Reels, the strictest of the vertical places: 14% at the top, 35% at
 * the bottom, 6% at each side. Meta's page with those figures couldn't be read for this work, so check them before relying on
 * them for anything but layout. Words are only ever drawn inside it.
 */
export const SIZE_SPECS: Record<Size, { label: string; where: string; width: number; height: number; safe: { top: number; bottom: number; side: number } }> = {
  "4x5": { label: "Feed", where: "Facebook and Instagram feeds", width: 1080, height: 1350, safe: { top: 0.055, bottom: 0.055, side: 0.07 } },
  "1x1": { label: "Square", where: "Feeds and carousels", width: 1080, height: 1080, safe: { top: 0.06, bottom: 0.06, side: 0.07 } },
  "9x16": { label: "Vertical", where: "Stories and Reels", width: 1080, height: 1920, safe: { top: 0.14, bottom: 0.35, side: 0.06 } },
};
/** Every card of a carousel has one shape, and vertical carousels aren't made here. */
export const sizesFor = (output: Output): readonly Size[] => (output === "carousel" ? ["4x5", "1x1"] : SIZES);
/** The chosen sizes this ad comes in: those its kind can take, or a square when none of them fit. */
export function sizesOf(output: Output, chosen: readonly Size[]): Size[] {
  const fits = sizesFor(output).filter((s) => chosen.includes(s));
  return fits.length ? [...fits] : ["1x1"];
}
/** The made size closest to a finished file's own shape. */
export function nearestSize(width: number, height: number): Size {
  const ratio = width / height;
  return [...SIZES].sort((a, b) => Math.abs(SIZE_SPECS[a].width / SIZE_SPECS[a].height - ratio) - Math.abs(SIZE_SPECS[b].width / SIZE_SPECS[b].height - ratio))[0];
}

// ── Starting mixes ───────────────────────────────────────────────────────────────────────────────

export const PRESETS = ["recurring", "deep_clean", "move_out", "office", "rentals", "no_footage"] as const;
export type PresetKey = (typeof PRESETS)[number];
export type MixRow = { style: Style; treatment: Treatment };
export type Preset = { key: PresetKey; name: string; mix: readonly MixRow[]; message: string; destination: string; why: string };
/** Ideas to test, from what each kind of customer usually wants to know. Never evidence that one works. */
export const PRESET_SPECS: Record<PresetKey, Preset> = {
  recurring: { key: "recurring", name: "Recurring homes", mix: [{ style: "static", treatment: "picture" }, { style: "ugc_video", treatment: "record_script" }, { style: "process_reel", treatment: "reel" }], message: "What would you do with a Saturday morning off?", destination: "Recurring quote or booking", why: "Regular customers are choosing a routine, so this mixes a clear offer, a person and the work itself." },
  deep_clean: { key: "deep_clean", name: "Deep clean", mix: [{ style: "before_after", treatment: "split" }, { style: "process_reel", treatment: "reel" }, { style: "animation", treatment: "checklist" }], message: "What's included in a deep clean?", destination: "Deep-clean estimate", why: "People booking one big clean want to see what it covers, so this shows a real result, the work and the list." },
  move_out: { key: "move_out", name: "Move-out", mix: [{ style: "animation", treatment: "checklist" }, { style: "static", treatment: "picture" }, { style: "service_carousel", treatment: "cards" }], message: "One less job before you hand over the keys.", destination: "Date-specific quote", why: "Someone moving has a date and a list, so this leads with what gets done, room by room." },
  office: { key: "office", name: "Office cleaning", mix: [{ style: "meet_team", treatment: "team_photo" }, { style: "service_carousel", treatment: "cards" }, { style: "review_card", treatment: "quote_card" }], message: "What gets cleaned after your office closes?", destination: "Request a walkthrough", why: "An office is letting people in after hours, so this shows who comes, what they do and what a client said." },
  rentals: { key: "rentals", name: "Short-term rentals", mix: [{ style: "process_reel", treatment: "reel" }, { style: "animation", treatment: "checklist" }, { style: "static", treatment: "picture" }], message: "Between checkout and check-in.", destination: "Host inquiry", why: "Hosts are buying a reliable turnover, so this shows the work, the list and one clear way to ask." },
  no_footage: { key: "no_footage", name: "No footage yet", mix: [{ style: "static", treatment: "type_only" }, { style: "animation", treatment: "checklist" }, { style: "service_carousel", treatment: "cards" }], message: "What you can book, in plain words.", destination: "Your best matching page", why: "Nothing here needs a photo or a clip. It is made from your published service." },
};

const PRESET_FOR: Record<ServiceKind, PresetKey> = { residential_recurring: "recurring", residential_one_time: "deep_clean", move_in_out: "move_out", commercial: "office", office: "office", short_term_rental: "rentals" };
/** The mix that fits one published service, or null when Selestial can't tell what kind of work it is. */
export function presetForService(service: { name: string; category: string } | null, kind: ServiceKind | null): PresetKey | null {
  if (service) {
    if (/move/i.test(service.name)) return "move_out";
    if (/deep|one[- ]time|spring/i.test(service.name)) return "deep_clean";
    if (service.category === "short_term_rental") return "rentals";
    if (service.category === "commercial") return "office";
    if (service.category === "residential") return /recurring|weekly|regular|maid|house|home|standard/i.test(service.name) ? "recurring" : null;
    return null;
  }
  return kind ? PRESET_FOR[kind] : null;
}
export const presetWords = (kind: ServiceKind | null) => (kind ? SERVICE_KIND_WORDS[kind] : null);

/** The most ads in one set, and the most of one style. */
export const MOST_ADS = 12;

/** What a missing proof is swapped for when the owner says so. Never swapped on its own. */
export const SUBSTITUTE: Partial<Record<Need, MixRow>> = {
  pair: { style: "service_carousel", treatment: "cards" },
  clip: { style: "animation", treatment: "checklist" },
  presenter: { style: "animation", treatment: "booking_steps" },
  quote: { style: "static", treatment: "type_only" },
  team: { style: "static", treatment: "type_only" },
  photo: { style: "static", treatment: "type_only" },
};

// ── Counting ─────────────────────────────────────────────────────────────────────────────────────

export type Counted = { output: Output; cards: number; sizes: number; missing: Need };
/** "4 ads · 8 files · 1 video needs footage", from what is really chosen. A carousel is one ad with a file for each card. */
export function countsOf(rows: readonly Counted[]): { ads: number; files: number; waiting: string[]; words: string } {
  const files = rows.reduce((sum, r) => sum + r.sizes * (r.output === "carousel" ? r.cards : 1), 0);
  const of = (test: (r: Counted) => boolean) => rows.filter(test).length;
  const say = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const waiting = [
    ...say(of((r) => r.missing === "clip" || r.missing === "presenter"), "video needs footage", "videos need footage"),
    ...say(of((r) => r.missing === "pair"), "before & after needs its photos", "before & afters need their photos"),
    ...say(of((r) => r.missing === "quote"), "review needs its words", "reviews need their words"),
    ...say(of((r) => r.missing === "photo" || r.missing === "team"), "picture needs a photo", "pictures need a photo"),
  ];
  return { ads: rows.length, files, waiting, words: [`${rows.length} ${rows.length === 1 ? "ad" : "ads"}`, `${files} ${files === 1 ? "file" : "files"}`, ...waiting].join(" · ") };
}

// ── AI presenter, made elsewhere ─────────────────────────────────────────────────────────────────

/** The lengths Selestial's own video helper takes (lib/ai/media.ts). A longer ad is made from several, never asked for in one. */
export const CLIP_SECONDS = [4, 6, 8, 10] as const;
/** The fewest supported clips that cover a length, longest first. */
export function planSegments(seconds: number): number[] {
  const out: number[] = [];
  let left = Math.max(1, Math.ceil(seconds));
  const most = CLIP_SECONDS[CLIP_SECONDS.length - 1];
  while (left > 0) {
    const clip = left >= most ? most : CLIP_SECONDS.find((s) => s >= left)!;
    out.push(clip);
    left -= clip;
  }
  return out;
}

/** Why Selestial doesn't buy presenter video itself (checked against the provider's own documentation, December 28, 2026). */
export const PRESENTER_GENERATION = {
  available: false as const,
  why: "Selestial doesn't make AI presenters itself yet. Make the clip in the tool you use, then bring it in here.",
};

/** What to paste into the other tool: only the presenter and the approved lines. No address, customer or job is ever in it. */
export function presenterBrief(input: { lines: { seconds: number; say: string }[]; tone: string }): string {
  const seconds = input.lines.reduce((sum, l) => sum + l.seconds, 0);
  const segments = planSegments(seconds);
  return [
    "Render only the presenter. No other people, no homes, no cleaning footage, no logos and no text on screen.",
    "",
    "Presenter: an adult in plain, everyday clothes, standing in front of a plain, softly lit wall. Not a customer, a cleaner, an employee or a homeowner, and never presented as one.",
    "Framing: vertical 9:16, chest up, looking at the camera, with space above the head and below the chest.",
    `Tone: ${input.tone || "plain, warm and direct"}.`,
    `Length: about ${Math.round(seconds)} seconds${segments.length > 1 ? `. If your tool makes shorter clips, make ${segments.length}: ${segments.map((s) => `${s} s`).join(", ")}. Selestial joins them` : ""}.`,
    "Captions: none. Selestial adds them.",
    "Voice: a stock voice you have the rights to. Never a copy of a real person's voice or face without their written agreement.",
    "",
    "Say exactly this, and nothing else:",
    ...input.lines.map((l) => `“${l.say}”`),
  ].join("\n");
}
export const RECORDING_CHECKLIST = ["Hold the phone upright and film at arm's length, chest up.", "Face a window, so the light is on your face.", "Turn off the fan, the vacuum and the TV.", "Say the first line within a second of starting.", "Film each line twice. You only need one good one.", "Keep faces, mail, photos and house numbers that aren't yours out of the shot.", "Ask anyone in the clip whether you may use it in ads, and write down that they agreed."] as const;

// ── Where a file may go ──────────────────────────────────────────────────────────────────────────

/**
 * Whether Selestial itself can run one ad on Facebook and Instagram. Its Meta path makes one creative with one picture
 * and one ad (lib/marketing/metaAds.ts), so only a single picture qualifies. It hands Meta the picture by its address and
 * no crop, and Meta then shows it whole only from 1.91:1 to square: "If the image is taller than the aspect ratio 1:1,
 * automatically crop it to 1:1" (Marketing API, Ad Creative Link Data, read December 28, 2026). These pictures have words
 * on them, so only the square one runs. A video or a carousel is never turned into a picture to fit.
 */
export function launchable(output: Output, size: Size): { ok: true } | { ok: false; why: string } {
  if (output === "video") return { ok: false, why: "Selestial can't launch video ads yet. Download it and add it in Ads Manager." };
  if (output === "carousel") return { ok: false, why: "Selestial can't launch carousels yet. Download the cards and add them in Ads Manager." };
  if (size !== "1x1") return { ok: false, why: "Meta would crop a tall picture launched from here, words and all. Launch the square size, and download this one." };
  return { ok: true };
}
