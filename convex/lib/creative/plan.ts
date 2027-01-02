/**
 * The suggested set: which ads, in what shapes, with what words and shots, and why. Rules only. No model is called and
 * nothing is charged, so a plan is free and the same facts always give the same plan.
 *
 * It writes only what the company's records say. An offer, a rating, an area or a claim that isn't there is asked for or
 * left out, never made up. Pure: the caller reads the records.
 */
import type { Id } from "../../_generated/dataModel";
import { CLIP_SECONDS, type Brief, type Format, type ItemContent, type Ratio, type SetGoal, type Shot } from "./spec";

export type PlanPhoto = { assetId: Id<"mediaAssets">; label: string; kind: "image" | "video"; real: boolean; usable: boolean; evidence: "before" | "after" | null; jobId: string | null };
export type PlanFacts = { company: string; photos: readonly PlanPhoto[] };
export type PlannedItem = { format: Format; why: string; content: ItemContent };
export type PlanMode = "full" | "economical";

/** How many of each. The acceptance set: 4 pictures, 3 reels, 2 animations, 2 before-and-afters and 1 carousel. */
export const MIX: Record<PlanMode, Partial<Record<Format, number>>> = {
  full: { static: 4, narrated: 3, animated: 2, before_after: 2, carousel: 1 },
  economical: { static: 4, animated: 1, before_after: 2, carousel: 1 },
};

type Angle = { headline: string; support: string; why: string; scene: string };

/** Each goal's angles. A need and a next step, never a claim about the company. */
const ANGLES: Record<SetGoal, readonly Angle[]> = {
  recurring_home: [
    { headline: "Come home to clean", support: "Regular cleaning for your home", why: "Leads with how it feels to walk in, which suits people who already know they want help.", scene: "a bright, tidy living room in morning light, folded blankets on a sofa, no people" },
    { headline: "Get your Saturday back", support: "Let us take the cleaning", why: "Names the time a client gets back rather than the cleaning itself.", scene: "a sunlit kitchen table with coffee and a newspaper, spotless counters behind, no people" },
    { headline: "One less thing to do", support: "Ask about regular visits", why: "A short line for busy households that reads in a second.", scene: "a neat entryway with shoes lined up and a clean floor, soft daylight, no people" },
    { headline: "A clean kitchen, every week", support: "Ask about weekly visits", why: "Shows the one room people care about most.", scene: "a spotless white kitchen with fresh flowers on the counter, natural light, no people" },
  ],
  first_deep_clean: [
    { headline: "Start with a deep clean", support: "Top to bottom, room by room", why: "Sells one clear first step instead of a commitment.", scene: "a gleaming bathroom with white tile and a folded towel, daylight, no people" },
    { headline: "The clean you keep putting off", support: "We take the hard parts", why: "Says out loud what people already think about the job.", scene: "a clean oven and stovetop in a tidy kitchen, close view, no people" },
    { headline: "Fresh start, one visit", support: "Tell us about your home", why: "A single visit is easy to say yes to.", scene: "sunlight across a freshly cleaned wooden floor in an empty bright room" },
    { headline: "Behind, under and around", support: "The places a quick clean misses", why: "Explains what a deep clean is in five words.", scene: "a clean living room with furniture neatly in place, low angle on the floor, no people" },
  ],
  move_out: [
    { headline: "Moving out? Hand us the mop", support: "Empty homes, ready for the keys", why: "Meets people in the week they need it.", scene: "an empty, bright apartment living room with clean floors and moving boxes by the door, no people" },
    { headline: "Leave it clean", support: "Move-out cleaning for renters and sellers", why: "Three words that name the job.", scene: "an empty clean kitchen with open cabinets and shining counters, no people" },
    { headline: "Keys back, home clean", support: "Tell us your move date", why: "Ties the visit to the one date that matters.", scene: "a set of keys on a clean kitchen counter in an empty home, soft light" },
    { headline: "One less box to pack", support: "Cleaning for moving day", why: "Takes one job off a long list.", scene: "neatly stacked moving boxes in a clean empty bedroom, daylight, no people" },
  ],
  commercial_walkthrough: [
    { headline: "Walk your space with us", support: "Then get a price that fits it", why: "Asks for a visit, which is how commercial work starts.", scene: "a tidy modern open office at dawn with empty desks and clean floors, no people" },
    { headline: "Walk in to a clean office", support: "Tell us about your space", why: "Names the result a manager is judged on.", scene: "a clean glass meeting room in early morning light, empty chairs, no people" },
    { headline: "See it before you sign", support: "Book a walkthrough", why: "Lowers the risk of the first step.", scene: "a clean bright office lobby with a reception desk and plants, no people" },
    { headline: "Clean floors, calm mornings", support: "Ask for a walkthrough", why: "Speaks to managers who don't want to think about it.", scene: "a long polished office corridor at night with soft lights, no people" },
  ],
  custom: [
    { headline: "Cleaning, done", support: "Tell us what you need", why: "A plain line that fits any service.", scene: "a bright, tidy living room in morning light, no people" },
    { headline: "Leave it to us", support: "Pick a time that works", why: "Short, and ends on the next step.", scene: "a spotless kitchen with daylight across the counter, no people" },
    { headline: "Clean, when you need it", support: "Book when you're ready", why: "Leads with the person's time.", scene: "a neat bathroom with folded towels and plants, daylight, no people" },
    { headline: "Ready when you are", support: "Tell us what you need", why: "Friendly and easy to change.", scene: "a clean hallway with sunlight on the floor, no people" },
  ],
};

const LOOK = "photorealistic illustration, natural colors, no text, no logos, no faces";
const said = (scene: string) => `${scene.charAt(0).toUpperCase()}${scene.slice(1)}, ${LOOK}.`;

/** What the ad needs that only the company knows. Asked for, never filled in with a guess. */
export function missingFacts(brief: Brief): { key: keyof Brief; ask: string }[] {
  const out: { key: keyof Brief; ask: string }[] = [];
  if (brief.goal === "custom" && brief.custom.trim().length < 8) out.push({ key: "custom", ask: "Say what these ads should do." });
  if (!brief.areas.length) out.push({ key: "areas", ask: "Add the places you serve, so no ad names one you don't." });
  if (!brief.cta.trim()) out.push({ key: "cta", ask: "Say what people should do next." });
  return out;
}

const areaLine = (areas: readonly string[]) => (areas.length ? `Serving ${areas.slice(0, 3).join(", ")}` : "");

function shot(key: string, source: Shot["source"], text = "", seconds = 3): Shot {
  return { key, source, text, seconds };
}

/** Real photos paired as one job's before and after, newest first. A pair is only suggested: a person confirms the order. */
export function pairsOf(photos: readonly PlanPhoto[]): { before: PlanPhoto; after: PlanPhoto }[] {
  const byJob = new Map<string, { before?: PlanPhoto; after?: PlanPhoto }>();
  for (const photo of photos) {
    if (!photo.real || !photo.usable || photo.kind !== "image" || !photo.jobId || !photo.evidence) continue;
    const row = byJob.get(photo.jobId) ?? {};
    row[photo.evidence] ??= photo;
    byJob.set(photo.jobId, row);
  }
  return [...byJob.values()].filter((row): row is { before: PlanPhoto; after: PlanPhoto } => Boolean(row.before && row.after));
}

export function planSet(brief: Brief, facts: PlanFacts, mode: PlanMode = "full"): PlannedItem[] {
  const angles = ANGLES[brief.goal];
  const mix = MIX[mode];
  const area = areaLine(brief.areas);
  const cta = brief.cta.trim();
  const base = (angle: Angle, title: string, ratios: Ratio[], shots: Shot[], extra: Partial<ItemContent> = {}): ItemContent => ({ title, headline: angle.headline, support: angle.support, offer: brief.offer, area, cta, narration: "", ratios, shots, tier: "standard", ...extra });
  const usable = facts.photos.filter((photo) => photo.usable && photo.kind === "image");
  const paired = new Set(pairsOf(facts.photos).flatMap((pair) => [pair.before.assetId, pair.after.assetId]));
  // A picture ad uses a finished room, not a "before".
  const stills = usable.filter((photo) => photo.evidence !== "before" && !paired.has(photo.assetId));
  const reuse = mode === "economical" ? usable.filter((photo) => photo.evidence !== "before") : stills;
  const out: PlannedItem[] = [];
  const picture = (index: number, angle: Angle): Shot["source"] => (reuse.length && (mode === "economical" || index < reuse.length) ? { kind: "asset", assetId: reuse[index % reuse.length].assetId } : { kind: "image", prompt: said(angle.scene) });

  for (let i = 0; i < (mix.static ?? 0); i += 1) {
    const angle = angles[i % angles.length];
    const source = picture(i, angle);
    out.push({ format: "static", why: `${angle.why}${source.kind === "asset" ? " Uses a photo you already approved." : ""}`, content: base(angle, angle.headline, ["1:1", "4:5"], [shot("a", source)]) });
  }
  for (let i = 0; i < (mix.narrated ?? 0); i += 1) {
    const angle = angles[(i + 1) % angles.length];
    const other = angles[(i + 2) % angles.length];
    // Only what the brief says: the services and places the company entered, and its offer as written.
    const what = brief.services.length ? ` offers ${brief.services.slice(0, 2).join(" and ").toLowerCase()}` : " can help";
    const narration = [`${angle.headline}.`, `${angle.support}.`, `${facts.company}${what}${brief.areas[0] ? ` in ${brief.areas[0]}` : ""}.`, brief.offer && `${brief.offer}.`, cta && `${cta}.`].filter(Boolean).join(" ");
    out.push({
      format: "narrated",
      why: `${angle.why} A voice and captions work with the sound on or off.`,
      content: base(angle, `${angle.headline} reel`, ["9:16"], [shot("a", { kind: "clip", prompt: `${said(angle.scene)} Slow, steady camera push.` }, angle.headline, CLIP_SECONDS), shot("b", picture(i + 1, other), other.support, 4), shot("end", { kind: "card" }, "", 3)], { narration }),
    });
  }
  for (let i = 0; i < (mix.animated ?? 0); i += 1) {
    const angle = angles[i % angles.length];
    const next = angles[(i + 1) % angles.length];
    // Two animations that show the same picture share it: it is made once.
    out.push({ format: "animated", why: "Movement stops people scrolling, and still pictures cost far less than new footage.", content: base(angle, `${angle.headline}, moving`, ["9:16", "1:1"], [shot("a", picture(i, angle), angle.headline, 3), shot("b", picture(i + 1, next), next.support, 3), shot("end", { kind: "card" }, "", 3)]) });
  }
  const pairs = pairsOf(facts.photos);
  for (let i = 0; i < (mix.before_after ?? 0); i += 1) {
    const pair = pairs[i];
    const angle: Angle = { headline: "Before and after, by our team", support: "", why: "Real results from your own job. Nothing in these photos is changed.", scene: "" };
    out.push({
      format: "before_after",
      why: pair ? angle.why : "Real results persuade more than any picture we could make. Add a pair of photos from one job to use it.",
      content: base(angle, pair ? `Before and after ${i + 1}` : `Before and after ${i + 1} (needs photos)`, ["1:1", "4:5"], [shot("before", pair ? { kind: "asset", assetId: pair.before.assetId } : { kind: "upload", needs: "A real photo from before the clean" }, "Before"), shot("after", pair ? { kind: "asset", assetId: pair.after.assetId } : { kind: "upload", needs: "A real photo of the same place after the clean" }, "After")]),
    });
  }
  for (let i = 0; i < (mix.carousel ?? 0); i += 1) {
    const cards = angles.slice(0, 3);
    out.push({ format: "carousel", why: "Lets people see several reasons without leaving the feed.", content: base(angles[0], "Swipe-through", ["1:1"], [...cards.map((angle, n) => shot(`card${n + 1}`, picture(n, angle), angle.headline)), shot("end", { kind: "card" }, brief.offer || angles[0].headline)]) });
  }
  return out;
}

/** More first lines for each goal, kept for trying one change at a time. */
const MORE_HEADLINES: Record<SetGoal, readonly string[]> = {
  recurring_home: ["Walk in and relax", "Skip the Sunday clean", "Your home, looked after", "More evenings, less mopping"],
  first_deep_clean: ["A clean slate, room by room", "Reset the whole house", "Start fresh this month", "Let us do the first big one"],
  move_out: ["Hand over a clean home", "Skip the last clean", "Moving day, minus the mop", "Out the door, all clean"],
  commercial_walkthrough: ["Let's walk your building", "A price after we've seen it", "Show us your space", "Start with a walkthrough"],
  custom: ["Let's get it clean", "Hand it over", "Ask us to clean it", "Clean, start to finish"],
};

/** A headline from the same goal that hasn't been used yet, for trying one change. Null when every one has. */
export function otherHeadline(goal: SetGoal, used: readonly string[]): string | null {
  const said = new Set(used.map((text) => text.trim().toLowerCase()));
  return [...ANGLES[goal].map((angle) => angle.headline), ...MORE_HEADLINES[goal]].find((headline) => !said.has(headline.toLowerCase())) ?? null;
}

/** The presenter ad as a narrated reel instead: the same words, with pictures in place of the person. */
export function asNarrated(content: ItemContent, goal: SetGoal): ItemContent {
  const angle = ANGLES[goal][1 % ANGLES[goal].length];
  return { ...content, title: `${content.title} (narrated)`, shots: [shot("a", { kind: "clip", prompt: `${said(angle.scene)} Slow, steady camera push.` }, content.headline, CLIP_SECONDS), shot("end", { kind: "card" }, "", 4)] };
}

/** A new, empty ad of a format, to fill in by hand. */
export function blankItem(format: Format, brief: Brief): PlannedItem {
  const angle = ANGLES[brief.goal][0];
  const shared = { title: angle.headline, headline: angle.headline, support: angle.support, offer: brief.offer, area: areaLine(brief.areas), cta: brief.cta, narration: "", tier: "standard" as const };
  const image: Shot["source"] = { kind: "image", prompt: said(angle.scene) };
  const clip: Shot["source"] = { kind: "clip", prompt: `${said(angle.scene)} Slow, steady camera push.` };
  const why = "You added this one.";
  switch (format) {
    case "static":
      return { format, why, content: { ...shared, ratios: ["1:1"], shots: [shot("a", image)] } };
    case "carousel":
      return { format, why, content: { ...shared, ratios: ["1:1"], shots: [shot("card1", image, angle.headline), shot("card2", { kind: "card" }, angle.support), shot("end", { kind: "card" }, brief.offer || angle.headline)] } };
    case "before_after":
      return { format, why, content: { ...shared, headline: "Before and after, by our team", ratios: ["1:1"], shots: [shot("before", { kind: "upload", needs: "A real photo from before the clean" }, "Before"), shot("after", { kind: "upload", needs: "A real photo of the same place after the clean" }, "After")] } };
    case "animated":
      return { format, why, content: { ...shared, ratios: ["9:16"], shots: [shot("a", image, angle.headline, 3), shot("end", { kind: "card" }, "", 3)] } };
    case "narrated":
      return { format, why, content: { ...shared, ratios: ["9:16"], narration: `${angle.headline}. ${angle.support}. ${brief.cta}.`, shots: [shot("a", clip, angle.headline, CLIP_SECONDS), shot("end", { kind: "card" }, "", 3)] } };
    case "presenter":
      return { format, why, content: { ...shared, ratios: ["9:16"], shots: [shot("presenter", { kind: "upload", needs: "A video of someone who agreed in writing to appear in your ads" }, "", 10), shot("end", { kind: "card" }, "", 3)] } };
    case "cinematic":
      return { format, why, content: { ...shared, ratios: ["9:16"], shots: [...ANGLES[brief.goal].slice(0, 3).map((row, n) => shot(`shot${n + 1}`, { kind: "clip", prompt: `${said(row.scene)} Slow, steady camera push.` }, n === 0 ? row.headline : "", CLIP_SECONDS)), shot("end", { kind: "card" }, "", 3)] } };
  }
}
