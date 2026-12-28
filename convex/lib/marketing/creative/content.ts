/**
 * What one ad says and shows, as data: its words, its cards or timed scenes, and which of the company's files it uses
 * (docs/marketing/11-ad-creative-sets.md). Pure. The first draft is put together here from the company's own published
 * service, prices and confirmed claims; the rules that stop an ad from saying more than that are here too, and run on
 * every read, before a file is made, and again at approval.
 */
import { v } from "convex/values";

import { literals } from "../../statuses";
import { claimProblems } from "../claims";
import { usd } from "../launchPlan";
import { BASES, GOALS, META_CTAS, SERVICE_KINDS, type Claim, type ServiceKind } from "../spec";
import { treatmentOf, type Need, type Style, type Treatment } from "./catalog";

export const setBriefValidator = v.object({
  goal: literals(GOALS),
  serviceKind: v.union(literals(SERVICE_KINDS), v.null()),
  /** A published service, by key. Null: none chosen, and nothing about one is claimed. */
  serviceKey: v.union(v.string(), v.null()),
  place: v.string(),
  audience: v.string(),
  /** Exactly what is offered, in the company's words. Empty: no offer, and no ad may hint at one. */
  offer: v.object({ text: v.string(), terms: v.string(), endsOn: v.optional(v.string()) }),
  startOn: v.optional(v.string()),
  endOn: v.optional(v.string()),
  tone: v.string(),
  message: v.string(),
  destination: v.object({ kind: v.union(v.literal("booking_page"), v.literal("website"), v.literal("instant_form"), v.literal("none")), url: v.string(), label: v.string() }),
});
export type SetBrief = typeof setBriefValidator.type;

export const SCENE_KINDS = ["person", "work", "photo", "line", "points", "steps", "calendar", "quote", "wipe", "end"] as const;
export type SceneKind = (typeof SCENE_KINDS)[number];
export const sceneValidator = v.object({
  id: v.string(),
  kind: literals(SCENE_KINDS),
  seconds: v.number(),
  /** Spoken, and captioned word for word. Empty when nobody speaks. */
  say: v.string(),
  /** On screen instead of a caption. */
  show: v.string(),
  /** What to film, for a person with a phone. */
  film: v.string(),
  assetId: v.optional(v.string()),
  /** The part of the clip used, in its own seconds, and how fast it plays. */
  from: v.optional(v.number()),
  to: v.optional(v.number()),
  speed: v.optional(v.number()),
});
export type Scene = typeof sceneValidator.type;

export const TEXT_PLACES = ["top", "middle", "bottom"] as const;
export const contentValidator = v.object({
  /** The opening: the biggest words on a picture, the first words of a video, a carousel's cover. */
  hook: v.string(),
  line: v.string(),
  primaryText: v.string(),
  headline: v.string(),
  description: v.string(),
  cta: literals(META_CTAS),
  points: v.array(v.string()),
  cards: v.array(v.object({ id: v.string(), title: v.string(), body: v.string(), assetId: v.optional(v.string()) })),
  scenes: v.array(sceneValidator),
  photoId: v.optional(v.string()),
  /** Before and after: `photoId` is the before. `pair` is a person saying they are the same space, in that order. */
  afterId: v.optional(v.string()),
  pair: v.optional(v.object({ space: v.string(), beforeId: v.string(), afterId: v.string(), by: v.id("members"), at: v.number() })),
  logoId: v.optional(v.string()),
  quoteId: v.optional(v.string()),
  person: v.optional(v.object({ name: v.string(), role: v.string(), trust: v.string() })),
  /** A whole ad made elsewhere: used as it is, with nothing drawn on it. */
  finished: v.optional(v.object({ assetId: v.string(), width: v.number(), height: v.number(), seconds: v.optional(v.number()) })),
  /** Where the picture is centred (0 to 1), how close, and where the words sit. */
  look: v.object({ x: v.number(), y: v.number(), zoom: v.number(), text: literals(TEXT_PLACES) }),
  captions: v.boolean(),
  /** Keep the clip's own sound. Off: silent, with captions. There is never any added music. */
  sound: v.boolean(),
  visual: v.string(),
  /** What each statement rests on. */
  sources: v.array(v.object({ what: v.string(), basis: literals(BASES) })),
});
export type Content = typeof contentValidator.type;
/** An ad as a screen sends it back: who said two photos are the same room, and when, is never the screen's to say. */
export const editedValidator = v.object({ ...contentValidator.fields, pair: v.optional(v.object({ space: v.string() })) });
export type Edited = typeof editedValidator.type;
export const asEdited = ({ pair, ...rest }: Content): Edited => ({ ...rest, ...(pair ? { pair: { space: pair.space } } : {}) });

export type Quote = { id: string; text: string; author: string; source: string; rating: number | null };
/** Everything a draft may say something from. */
export type SetFacts = {
  company: string;
  service: { name: string; summary: string; fromCents: number | null; included: string[]; sections: { name: string; items: string[] }[]; category: string } | null;
  kind: ServiceKind | null;
  claims: readonly Claim[];
  quotes: readonly Quote[];
  hasClips: boolean;
};

/** The most characters of each part. Longer is refused and said so, never cut. */
export const LIMITS = { hook: 90, line: 120, primaryText: 2200, headline: 255, description: 255, point: 60, points: 8, cardTitle: 48, cardBody: 140, cards: 5, say: 220, show: 120, film: 240, scenes: 10, visual: 600 } as const;
export const VIDEO_SECONDS = { min: 3, max: 60 } as const;

const line = (value: string) => value.replace(/\s+/g, " ").trim();
const para = (value: string) => value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
const between = (value: number, low: number, high: number, fallback: number) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);

export const sceneSeconds = (s: Pick<Scene, "seconds" | "assetId" | "from" | "to" | "speed" | "kind">): number =>
  s.assetId && (s.kind === "person" || s.kind === "work") && s.from !== undefined && s.to !== undefined && s.to > s.from ? (s.to - s.from) / (s.speed ?? 1) : s.seconds;
export const videoSeconds = (scenes: readonly Scene[]) => scenes.reduce((sum, s) => sum + sceneSeconds(s), 0);

/** Tidied, never shortened: the first part that is too long comes back as words for the person. */
export function cleanContent(input: Content): { ok: true; content: Content } | { ok: false; why: string } {
  const c: Content = {
    ...input,
    hook: line(input.hook),
    line: line(input.line),
    primaryText: para(input.primaryText),
    headline: line(input.headline),
    description: line(input.description),
    points: input.points.map(line).filter(Boolean),
    cards: input.cards.map((card) => ({ ...card, title: line(card.title), body: line(card.body) })),
    scenes: input.scenes.map((s) => ({ ...s, say: line(s.say), show: line(s.show), film: line(s.film), seconds: between(s.seconds, 0.5, 30, 3), ...(s.speed !== undefined ? { speed: between(s.speed, 0.25, 8, 1) } : {}), ...(s.from !== undefined ? { from: Math.max(0, s.from) } : {}) })),
    look: { x: between(input.look.x, 0, 1, 0.5), y: between(input.look.y, 0, 1, 0.5), zoom: between(input.look.zoom, 1, 3, 1), text: input.look.text },
    visual: line(input.visual),
    sources: input.sources.slice(0, 20),
    ...(input.person ? { person: { name: line(input.person.name).slice(0, 60), role: line(input.person.role).slice(0, 60), trust: line(input.person.trust).slice(0, 160) } } : {}),
  };
  const long = (name: string, value: string, most: number) => (value.length > most ? `${name} is ${value.length} characters. Keep it to ${most}.` : null);
  const why =
    long("The opening", c.hook, LIMITS.hook) ??
    long("The second line", c.line, LIMITS.line) ??
    long("The text", c.primaryText, LIMITS.primaryText) ??
    long("The headline", c.headline, LIMITS.headline) ??
    long("The description", c.description, LIMITS.description) ??
    long("The picture note", c.visual, LIMITS.visual) ??
    (c.points.length > LIMITS.points ? `Keep the list to ${LIMITS.points} things.` : null) ??
    c.points.map((p) => long("One thing on the list", p, LIMITS.point)).find(Boolean) ??
    (c.cards.length > LIMITS.cards ? `A carousel has up to ${LIMITS.cards} cards.` : null) ??
    c.cards.map((x) => long("A card's title", x.title, LIMITS.cardTitle) ?? long("A card's words", x.body, LIMITS.cardBody)).find(Boolean) ??
    (c.scenes.length > LIMITS.scenes ? `A video has up to ${LIMITS.scenes} scenes.` : null) ??
    c.scenes.map((s) => long("A spoken line", s.say, LIMITS.say) ?? long("Words on screen", s.show, LIMITS.show) ?? long("A filming note", s.film, LIMITS.film)).find(Boolean) ??
    null;
  return why ? { ok: false, why } : { ok: true, content: c };
}

// ── The first draft, from approved facts ─────────────────────────────────────────────────────────

const HOOKS: Record<ServiceKind | "any", readonly string[]> = {
  residential_recurring: ["What would you do with a Saturday morning off?", "How much of your weekend goes to cleaning?", "Want help keeping up with the house?", "Which room do you put off the longest?", "Who's cleaning the kitchen this week?", "Cleaning, off your list."],
  residential_one_time: ["What's included in a deep clean?", "When did anyone last clean behind the stove?", "One thorough clean. Then it's done.", "Which corner are you avoiding?", "Guests coming? Start with the kitchen.", "The clean you've been meaning to get to."],
  move_in_out: ["One less job before you hand over the keys.", "The boxes are out. What about the oven?", "Moving day has enough on it.", "What does an empty home still need?", "New keys. Clean start.", "Who's cleaning the old place?"],
  commercial: ["What gets cleaned after your building closes?", "Who checks that the cleaning got done?", "A cleaning plan for your building.", "What should your cleaner cover each week?", "Need a cleaning quote for your space?", "See what a walkthrough covers."],
  office: ["What gets cleaned after your office closes?", "What does your team walk into on Monday?", "An office cleaning plan, written down.", "Who's cleaning the break room?", "Need a cleaning quote for your office?", "See what a walkthrough covers."],
  short_term_rental: ["Between checkout and check-in.", "Who's turning over your rental on Sunday?", "One less thing between guests.", "What gets done at every turnover?", "Hosting? Hand off the cleaning.", "The next guest arrives today."],
  any: ["Here's what we clean.", "Need a hand with the cleaning?", "See what's included.", "Tell us what you need cleaned.", "Cleaning, near you.", "How does booking a clean work?"],
};
/** Another opening for the same ad: the next one no ad in the set uses yet, or null when they are all taken. */
export function anotherHook(kind: ServiceKind | null, used: readonly string[]): string | null {
  const taken = new Set(used.map((h) => h.toLowerCase()));
  return [...HOOKS[kind ?? "any"], ...(kind ? HOOKS.any : [])].find((h) => !taken.has(h.toLowerCase())) ?? null;
}

const visit = (kind: ServiceKind | null) => kind === "commercial" || kind === "office";
export const ctaFor = (brief: SetBrief): Content["cta"] => (brief.destination.kind === "instant_form" ? "GET_QUOTE" : visit(brief.serviceKind) ? "CONTACT_US" : brief.destination.kind === "booking_page" ? "BOOK_NOW" : "GET_QUOTE");
const askFor = (brief: SetBrief) => (visit(brief.serviceKind) ? "Request a walkthrough" : brief.destination.kind === "booking_page" ? "See your price online" : "Get a quote");

function stepsFor(brief: SetBrief): string[] {
  if (visit(brief.serviceKind)) return ["Tell us about your space", "Request a walkthrough", "We follow up to set a time"];
  if (brief.destination.kind === "booking_page") return ["Tell us about your home", "See your price", "Choose a day"];
  return ["Tell us what you need cleaned", "Ask for a quote", "We reply with the next step"];
}

let counter = 0;
const sid = () => `s${(counter = (counter + 1) % 1e6).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const scene = (kind: SceneKind, seconds: number, extra: Partial<Scene> = {}): Scene => ({ id: sid(), kind, seconds, say: "", show: "", film: "", ...extra });

/** One ad's first words and plan. Only facts it was given are in it; with none, it says less. */
export function draftContent(input: { style: Style; treatment: Treatment; brief: SetBrief; facts: SetFacts; used: readonly string[] }): Content {
  const { style, treatment, brief, facts } = input;
  const kind = brief.serviceKind;
  const service = facts.service;
  const place = brief.place.split(",")[0].trim();
  const name = service?.name ?? "Cleaning";
  const inPlace = place ? ` in ${place}` : "";
  const spec = treatmentOf(style, treatment);
  const wanted = brief.message && !input.used.some((u) => u.toLowerCase() === brief.message.toLowerCase()) ? brief.message : null;
  const quote = style === "review_card" ? facts.quotes[0] : undefined;
  const hook = style === "before_after" ? (place ? `The same room${inPlace}, before and after.` : "The same room, before and after.") : style === "meet_team" ? `Meet the person from ${facts.company}.` : quote ? "In a customer's words" : (wanted ?? anotherHook(kind, input.used) ?? `${name}${inPlace}.`);
  const ask = askFor(brief);
  const price = service?.fromCents ? `Prices start at ${usd(service.fromCents)}.` : "";
  const what = service ? `${facts.company} offers ${service.name.toLowerCase()}${inPlace}.` : `${facts.company} cleans${inPlace}.`;
  const offer = brief.offer.text ? `${brief.offer.text}${/[.!?]$/.test(brief.offer.text) ? "" : "."}${brief.offer.terms ? ` ${brief.offer.terms}` : ""}` : "";
  const listed = (service?.included ?? []).slice(0, 6).filter((p) => p.length <= LIMITS.point);
  const points = treatment === "booking_steps" ? stepsFor(brief) : listed;
  const sources: Content["sources"] = [
    ...(service ? [{ what: `Your published service "${service.name}"${listed.length && points === listed ? " and what it includes" : ""}`, basis: "record" as const }] : []),
    ...(price ? [{ what: `Its published starting price, ${usd(service!.fromCents!)}`, basis: "record" as const }] : []),
    ...(place ? [{ what: `Where you work: ${place}`, basis: "owner" as const }] : []),
    ...(offer ? [{ what: "The offer in this set's brief", basis: "owner" as const }] : []),
    ...(quote ? [{ what: `A review by ${quote.author}, from ${quote.source}`, basis: "customer_words" as const }] : []),
    { what: "The opening is an idea to test, not a result", basis: "selestial" },
  ];
  const end = scene("end", 3, { show: ask, say: "" });
  const scenes: Scene[] = (() => {
    switch (treatment) {
      case "record_script":
      case "creator_upload":
      case "ai_presenter": {
        const work = facts.hasClips && service;
        return [
          scene("person", 3, { say: hook, film: "Chest up, looking at the camera. Say it like you'd say it to a neighbor." }),
          scene("person", 5, { say: work ? `Here's a look at ${name.toLowerCase()} from ${facts.company}.` : what, film: "Same spot, same framing." }),
          ...(work ? [scene("work", 5, { show: name, film: "Close up: hands, a cloth, one surface getting clean. Hold still for five seconds." })] : listed.length ? [scene("points", 4, { show: "What's included" })] : []),
          { ...end, say: `${ask}.` },
        ];
      }
      case "team_video":
        return [scene("person", 6, { say: `Hi, I'm with ${facts.company}.`, film: "Chest up, at the door or in the van. Say your first name and what you do." }), scene("person", 4, { say: what, film: "Same spot." }), end];
      case "checklist":
        return [scene("line", 2.4, { show: hook }), scene("points", Math.max(3, 1.1 * points.length + 1.2), { show: name }), end];
      case "booking_steps":
        return [scene("line", 2.4, { show: hook }), scene("steps", 5.4, { show: "How it works" }), end];
      case "schedule":
        return [scene("line", 2.4, { show: hook }), scene("calendar", 5, { show: "Every two weeks, on the day you choose" }), end];
      case "reveal":
        return [scene("wipe", 6, { show: hook }), end];
      case "reel":
        return [scene("work", 8, { show: hook, film: "One surface, start to finish, without moving the phone. A sink, a stovetop, glass or a floor." }), end];
      case "quote_video":
        return [scene("quote", 6), end];
      default:
        return [];
    }
  })();
  const sections = service?.sections ?? [];
  const cards: Content["cards"] =
    treatment !== "cards"
      ? []
      : style === "before_after"
        ? [{ id: sid(), title: "Before", body: "" }, { id: sid(), title: "After", body: "" }]
        : [
            { id: sid(), title: name.length <= LIMITS.cardTitle ? name : "What we clean", body: hook },
            ...sections.slice(0, 3).map((s) => ({ id: sid(), title: s.name.slice(0, LIMITS.cardTitle), body: fitList(s.items, LIMITS.cardBody) })),
            ...(sections.length < 1 ? stepsFor(brief).slice(0, 1).map((s) => ({ id: sid(), title: "How it starts", body: `${s}.` })) : []),
            { id: sid(), title: ask, body: price || (place ? `Serving ${place}.` : `${facts.company}.`) },
          ];
  return {
    hook,
    line: offer && offer.length <= LIMITS.line ? offer : place ? `${name}${inPlace}` : name,
    primaryText: [spec.output === "video" ? `${hook} ${what}` : what, offer || price, visit(kind) ? "Request a walkthrough and we'll follow up to set a time." : brief.destination.kind === "booking_page" ? "Tell us about your home to see your price." : "Tell us what you need cleaned."].filter(Boolean).join("\n\n"),
    headline: place && `${name} in ${place}`.length <= 40 ? `${name} in ${place}` : name,
    description: ask,
    cta: ctaFor(brief),
    points,
    cards,
    scenes,
    ...(quote ? { quoteId: quote.id } : {}),
    ...(style === "meet_team" ? { person: { name: "", role: "", trust: "" } } : {}),
    look: { x: 0.5, y: 0.5, zoom: 1, text: "bottom" },
    captions: true,
    sound: treatment === "record_script" || treatment === "creator_upload" || treatment === "ai_presenter" || treatment === "team_video",
    visual: { picture: "One clean, uncluttered photo with calm space where the words sit.", type_only: "Brand colors, large type and simple shapes. No photo.", split: "Before on the left or top, after on the right or bottom, framed alike.", cards: "The same layout on every card, so it reads as one ad.", quote_card: "Their words large, with who said them and where." }[treatment as string] ?? "Calm cuts, one idea at a time, words inside the clear part of the screen.",
    sources,
  };
}
function fitList(items: readonly string[], most: number): string {
  let out = "";
  for (const item of items) {
    const next = out ? `${out}, ${item.toLowerCase()}` : item;
    if (next.length + 1 > most) break;
    out = next;
  }
  return out ? `${out}.` : "";
}

// ── The rules ────────────────────────────────────────────────────────────────────────────────────

/** Every word people will read or hear, by where it is. */
export function textsOf(c: Content): { label: string; text: string }[] {
  return [
    { label: "The opening", text: c.hook },
    { label: "The second line", text: c.line },
    { label: "The text", text: c.primaryText },
    { label: "The headline", text: `${c.headline}\n${c.description}` },
    { label: "The list", text: c.points.join("\n") },
    { label: "A card", text: c.cards.map((x) => `${x.title}\n${x.body}`).join("\n") },
    { label: "The script", text: c.scenes.map((s) => `${s.say}\n${s.show}`).join("\n") },
    ...(c.person ? [{ label: "The introduction", text: `${c.person.name}\n${c.person.role}\n${c.person.trust}` }] : []),
  ];
}

const MONEY = /\$\s?\d[\d,]*(?:\.\d{1,2})?/g;
const PERCENT = /\b\d+(?:\.\d+)?\s?(?:%|percent)/gi;
const FREE = /\bfree\b(?!\s+(?:up|time|day|weekend|morning|afternoon|hour))/gi;
const DEPOSIT = /\b(?:get|keep|recover|return|receive|secure|save)\b[^.!?\n]{0,30}\bdeposit\b|\bdeposit back\b|\bfull deposit\b/i;
const URGENT = /\b(?:only|just)\s+\w+\s+(?:spots?|openings?|slots?|dates?)\b|\blast (?:spots?|chance|openings?)\b|\blimited (?:spots?|openings?|availability|time)\b|\bopenings? (?:this|next) (?:week|month)\b|\b(?:today|tonight|this week) only\b|\bact (?:now|fast)\b|\b(?:selling|filling) (?:out|up|fast)\b/i;
/** What only someone who lived it could say. A made-up presenter lived nothing. */
const LIVED = /\b(?:my|our) (?:home|house|kitchen|apartment|bathroom|cleaner|office|place|family|kids)\b|\bI(?:'ve| have)? (?:hired|booked|used|use|love|tried|switched|got|work|clean)\b|\b(?:they|she|he) cleaned my\b|\bas a (?:customer|client|mom|dad|homeowner|cleaner|host)\b|\bI'?m (?:a|the|one of|with)\b|\bwe (?:hired|booked|love)\b/i;

export type Problem = { words: string; ask?: "offer" | "claim" | "quote" | "words" };
/** What this ad says that the company hasn't said is true. Each one names the way to fix it. */
export function wordProblems(input: { style: Style; treatment: Treatment; content: Content; brief: SetBrief; facts: SetFacts; quote: Quote | null; generated: boolean; /** Undefined while the two photos are still to come: that is said once, as what it needs. */ realPhotos: boolean | undefined; today: string }): Problem[] {
  const { content: c, brief, facts, quote } = input;
  const out: Problem[] = [];
  if (c.finished) return out;
  const texts = textsOf(c);
  const all = texts.map((t) => t.text).join("\n");
  const offer = `${brief.offer.text} ${brief.offer.terms}`.toLowerCase();
  const inOffer = (phrase: string) => offer.replace(/\s/g, "").includes(phrase.toLowerCase().replace(/\s/g, ""));
  if (!c.hook) out.push({ words: "Write the opening.", ask: "words" });
  if (!c.primaryText || !c.headline) out.push({ words: "Write the text and the headline.", ask: "words" });
  const claims: Claim[] = [...facts.claims, ...(quote ? [{ id: "quote", kind: "other" as const, text: quote.text, confirmedBy: "" as never, confirmedAt: 0 }, ...(quote.rating !== null ? [{ id: "rating", kind: "rating" as const, text: `${quote.rating} stars`, confirmedBy: "" as never, confirmedAt: 0 }] : [])] : [])];
  const said = new Set<string>();
  for (const { label, text } of texts)
    for (const p of claimProblems(text, claims, { generatedMedia: input.generated, realPhotos: input.style === "before_after" ? input.realPhotos : undefined })) {
      const key = `${p.kind}:${p.phrase.toLowerCase()}`;
      if (said.has(key)) continue;
      said.add(key);
      out.push({ words: `${label}: ${p.words}`, ask: "claim" });
    }
  const price = facts.service?.fromCents ? facts.service.fromCents / 100 : null;
  for (const [phrase] of all.matchAll(MONEY)) if (Number(phrase.replace(/[$,\s]/g, "")) !== price && !inOffer(phrase)) out.push({ words: `"${phrase}" isn't your published starting price or in this set's offer. Change it, or add the offer to the brief.`, ask: "offer" });
  for (const [phrase] of all.matchAll(PERCENT)) if (!inOffer(phrase) && !facts.claims.some((k) => k.text.toLowerCase().includes(phrase.toLowerCase()))) out.push({ words: `"${phrase}" isn't in this set's offer. Add it to the brief, or take it out.`, ask: "offer" });
  if (FREE.test(all) && !/\bfree\b/.test(offer)) out.push({ words: `Something is called free, and this set's offer doesn't say so. Add it to the brief, or take it out.`, ask: "offer" });
  FREE.lastIndex = 0;
  if (DEPOSIT.test(all)) out.push({ words: "It promises something about a deposit. Only a landlord decides that. Take it out.", ask: "words" });
  const urgent = URGENT.exec(all);
  if (urgent && !inOffer(urgent[0])) out.push({ words: `"${urgent[0]}" says time or openings are short, and nothing here shows that. Take it out.`, ask: "words" });
  if (brief.offer.text && brief.offer.endsOn && brief.offer.endsOn < input.today && brief.offer.text.length > 0 && (all.toLowerCase().includes(brief.offer.text.toLowerCase()) || all.match(MONEY)?.some(inOffer) || all.match(PERCENT)?.some(inOffer))) out.push({ words: `The offer ended on ${brief.offer.endsOn}. Change the brief or take the offer out.`, ask: "offer" });
  if (input.treatment === "ai_presenter") {
    const lived = c.scenes.filter((s) => s.kind === "person").map((s) => LIVED.exec(s.say)).find(Boolean);
    if (lived) out.push({ words: `"${lived[0]}": an AI presenter can't speak as a customer, a homeowner or someone on your team. Say it about the service instead.`, ask: "words" });
  }
  if (c.person?.trust && !facts.claims.some((k) => k.text.toLowerCase() === c.person!.trust.toLowerCase())) out.push({ words: "Choose the trust detail from the claims you confirmed in Marketing's Playbook.", ask: "claim" });
  if (input.style === "review_card" && quote && [c.hook, c.line].some((t) => /["“”]/.test(t))) out.push({ words: "The review's own words are placed for you. Keep quotation marks out of your lines.", ask: "words" });
  return [...new Map(out.map((p) => [p.words, p])).values()];
}

/** What it still needs before anything can be made, from what is chosen in it. */
export function missingOf(style: Style, treatment: Treatment, c: Content | null): Need {
  const need = treatmentOf(style, treatment).need;
  if (!c) return need;
  if (c.finished) return "none";
  if (treatmentOf(style, treatment).output === "video") {
    if (c.scenes.some((s) => s.kind === "person" && !s.assetId)) return treatment === "ai_presenter" ? "presenter" : "clip";
    if (c.scenes.some((s) => s.kind === "work" && !s.assetId)) return "clip";
    if (c.scenes.some((s) => s.kind === "photo" && !s.assetId)) return "photo";
  }
  if (need === "pair") return c.photoId && c.afterId && c.pair && c.pair.beforeId === c.photoId && c.pair.afterId === c.afterId ? "none" : "pair";
  if (need === "quote") return c.quoteId ? "none" : "quote";
  if (need === "photo" || need === "team") return c.photoId ? "none" : need;
  return "none";
}

/** How far a video is: words only, some of its footage in place, playable here, or a finished file. */
export type Stage = "script" | "storyboard" | "preview" | "final";
export function stageOf(output: "image" | "carousel" | "video", c: Content | null, missing: Need, madeAll: boolean): Stage {
  if (madeAll) return "final";
  if (!c) return "script";
  if (missing === "none") return "preview";
  return output === "video" && c.scenes.some((s) => s.assetId) ? "storyboard" : "script";
}

/** The files an ad uses, once each. */
export function assetsIn(c: Content): string[] {
  if (c.finished) return [c.finished.assetId];
  return [...new Set([c.photoId, c.afterId, c.logoId, ...c.cards.map((x) => x.assetId), ...c.scenes.map((s) => s.assetId)].filter((id): id is string => Boolean(id)))];
}

/** Spoken and shown words as a caption file, timed as the video is. */
export function captionsOf(scenes: readonly Scene[]): string {
  const clock = (s: number) => {
    const ms = Math.round(s * 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  const out: string[] = [];
  let at = 0;
  for (const s of scenes) {
    const length = sceneSeconds(s);
    const words = s.say || s.show;
    if (words) out.push(`${out.length + 1}\n${clock(at)} --> ${clock(at + length)}\n${words}`);
    at += length;
  }
  return out.length ? `${out.join("\n\n")}\n` : "";
}
