/**
 * The ten marketing drafts: eight images and two vertical videos, each its own idea (docs/setup/launch.md). Pure.
 *
 * Every word comes from what the company confirmed: its services and their written scope, where it works, its real
 * booking links and its own quality standards. Nothing here can hold a price, a discount, a customer's words, a rating or
 * a certification, because none of those are inputs. A company that serves one market gets ten ideas for that market.
 */
export type Line = "residential" | "commercial";
export type Goal = "recurring" | "commercial" | "premium" | "capacity" | "margin";
export const GOALS = ["recurring", "commercial", "premium", "capacity", "margin"] as const satisfies readonly Goal[];

export type AdService = { name: string; line: Line; scope: string[]; recurring: boolean; kind: "standard" | "deep" | "move" | "office" | "retail" | "common" | "other" };
export type AdFacts = {
  company: string;
  /** "Baltimore" or "Baltimore, MD"; null when nobody confirmed it. */
  market: string | null;
  lines: Line[];
  services: AdService[];
  /** What the company checks after a visit, in its published standard's own words. */
  checks: string[];
  goal: Goal | null;
  cadence: "weekly" | "biweekly" | "monthly" | null;
  /** Where each line's ads send people, as printed. Null while there is no live page: the ad names the company instead. */
  destination: Record<Line, string | null>;
  /** Whether that line's page books a time or asks for a quote. */
  booksOnline: Record<Line, boolean>;
};

export const IMAGE_SLOTS = ["image-1", "image-2", "image-3", "image-4", "image-5", "image-6", "image-7", "image-8"] as const;
export const VIDEO_SLOTS = ["video-1", "video-2"] as const;
export type Slot = (typeof IMAGE_SLOTS)[number] | (typeof VIDEO_SLOTS)[number];
export const SLOTS: readonly Slot[] = [...IMAGE_SLOTS, ...VIDEO_SLOTS];
export const isVideo = (slot: Slot) => slot.startsWith("video");

export type Layout = "calendar" | "scope" | "boxes" | "map" | "window" | "floors" | "inspection" | "phone";
export type Scene = { id: string; caption: string; detail?: string; points?: string[]; art: "clock" | "home" | "building" | "steps" | "checks" | "end" };
export type Concept = {
  slot: Slot;
  /** What the owner sees it called in Creative Studio. */
  name: string;
  line: Line;
  hook: string;
  support: string;
  points: string[];
  cta: string;
  /** The address printed on it, or null. */
  destination: string | null;
  layout: Layout | null;
  scenes: Scene[];
};

const EVERY: Record<NonNullable<AdFacts["cadence"]>, string> = { weekly: "every week", biweekly: "every two weeks", monthly: "every month" };
const short = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max).replace(/[\s,;:]+\S*$/, "")}`);

const HOME_CTA = (f: AdFacts) => (f.booksOnline.residential ? "Book your clean" : "Get an estimate");
const WORK_CTA = "Book a walkthrough";

function serviceOf(f: AdFacts, line: Line, kinds: AdService["kind"][]): AdService | null {
  for (const kind of kinds) {
    const found = f.services.find((s) => s.line === line && s.kind === kind);
    if (found) return found;
  }
  return null;
}

/** Scope lines short enough to read on an ad, one per area first so the list shows the range of the work. */
function scopeOf(service: AdService | null, count: number): string[] {
  return (service?.scope ?? []).filter((row) => row.length <= 46).slice(0, count);
}

type Draft = Omit<Concept, "slot" | "destination" | "scenes" | "layout"> & { layout: Layout };

function homeIdeas(f: AdFacts): Draft[] {
  const near = f.market ? ` in ${f.market}` : "";
  const every = f.cadence ? EVERY[f.cadence] : "on your schedule";
  const standard = serviceOf(f, "residential", ["standard", "other"]);
  const deep = serviceOf(f, "residential", ["deep"]);
  const move = serviceOf(f, "residential", ["move"]);
  return [
    { name: "Recurring home cleaning: time back", line: "residential", layout: "calendar", hook: "Get your Saturdays back", support: `Home cleaning ${every}, so it stops being your weekend job.`, points: [], cta: HOME_CTA(f) },
    ...(deep ? [{ name: "Deep clean: exactly what's included", line: "residential" as const, layout: "scope" as const, hook: "What a deep clean covers", support: "Written down before we start, checked off before we leave.", points: scopeOf(deep, 6), cta: HOME_CTA(f) }] : []),
    ...(move ? [{ name: "Move-in and move-out cleaning", line: "residential" as const, layout: "boxes" as const, hook: "You pack. We'll clean the empty rooms.", support: "Move-in and move-out cleaning, before the keys change hands.", points: [], cta: HOME_CTA(f) }] : []),
    { name: `Local home cleaning${near}`, line: "residential", layout: "map", hook: f.market ? `Home cleaning in ${f.market}` : "Home cleaning, close to home", support: `${f.company} cleans homes${near}. Check your address and pick what you need.`, points: [], cta: HOME_CTA(f) },
    { name: "Home cleaning: a closer look", line: "residential", layout: "window", hook: "Come home to it already done", support: "Kitchen, bathrooms, bedrooms and floors, in one visit.", points: [], cta: HOME_CTA(f) },
    { name: "Room by room", line: "residential", layout: "floors", hook: "Every room, not just the ones guests see", support: "Tell us how many rooms you have and what matters most to you.", points: scopeOf(standard, 4), cta: HOME_CTA(f) },
  ];
}

function workIdeas(f: AdFacts): Draft[] {
  const near = f.market ? ` in ${f.market}` : "";
  const office = serviceOf(f, "commercial", ["office"]);
  const common = serviceOf(f, "commercial", ["common"]);
  const retail = serviceOf(f, "commercial", ["retail"]);
  const second = common ?? retail ?? serviceOf(f, "commercial", ["other"]);
  return [
    { name: "Office cleaning: walkthrough invitation", line: "commercial", layout: "window", hook: "An office people are glad to walk into", support: "We see your space first, then put the scope in writing.", points: scopeOf(office, 3), cta: WORK_CTA },
    {
      name: second === retail && retail ? "Retail cleaning" : "Common areas: lobbies, halls and stairs", line: "commercial", layout: "floors",
      hook: second === retail && retail ? "Open the doors to clean floors" : "The lobby is the first thing they see",
      support: second === retail && retail ? "Sales floor, fitting rooms and restrooms, outside your trading hours." : "Lobbies, hallways, stairs and shared restrooms, on a set schedule.",
      points: scopeOf(second, 4), cta: WORK_CTA,
    },
    { name: `Commercial cleaning${near}`, line: "commercial", layout: "map", hook: f.market ? `Commercial cleaning in ${f.market}` : "Commercial cleaning, close to you", support: `${f.company} cleans workplaces${near}. Tell us about your site.`, points: [], cta: WORK_CTA },
    { name: "A schedule you can plan around", line: "commercial", layout: "calendar", hook: "Cleaning that keeps its schedule", support: "The days you choose, set out in your agreement.", points: [], cta: WORK_CTA },
    { name: "Commercial scope, in writing", line: "commercial", layout: "scope", hook: "Know what's cleaned, every visit", support: "A written task list for your site, not a vague promise.", points: scopeOf(office ?? second, 6), cta: WORK_CTA },
    { name: "Changing cleaners", line: "commercial", layout: "boxes", hook: "Moving in, or moving on from your last cleaner?", support: "Start with a walkthrough of your space and a written scope.", points: [], cta: WORK_CTA },
  ];
}

const checksIdea = (f: AdFacts, line: Line): Draft => ({ name: "What we check after a clean", line, layout: "inspection", hook: "What we check before we call it done", support: "From our own quality standard.", points: f.checks.filter((row) => row.length <= 88).slice(0, 4), cta: line === "residential" ? HOME_CTA(f) : WORK_CTA });

function intentIdea(f: AdFacts, line: Line): Draft {
  const at = f.market ? ` in ${f.market}` : "";
  const home = line === "residential";
  const hook: Record<Goal, string> = {
    recurring: home ? "Ready for a regular cleaner?" : "Ready for a regular cleaning crew?",
    commercial: "Looking for a commercial cleaner?",
    premium: "Looking for a cleaner who's careful?",
    capacity: home ? "Need your home cleaned soon?" : "Need your site cleaned soon?",
    margin: home ? "Need a cleaner you can count on?" : "Need a crew you can count on?",
  };
  return { name: "Ready to book: local estimate", line, layout: "phone", hook: hook[f.goal ?? (home ? "recurring" : "commercial")], support: home ? `Answer a few questions about your place${at} and choose what you need.` : `Tell us about your site${at} and ask for a walkthrough.`, points: home ? ["Your ZIP code", "Your home", "What you need"] : ["Your ZIP code", "Your site", "A good time to visit"], cta: home ? HOME_CTA(f) : WORK_CTA };
}

/** Which line the last image is for: the owner's goal decides when they serve both. */
function mainLine(f: AdFacts): Line {
  if (f.lines.length === 1) return f.lines[0];
  return f.goal === "commercial" ? "commercial" : "residential";
}

/** Eight different ideas in eight different compositions, always. */
export function imageConcepts(f: AdFacts): Concept[] {
  const home = f.lines.includes("residential");
  const work = f.lines.includes("commercial");
  const homes = home ? homeIdeas(f) : [];
  const works = work ? workIdeas(f) : [];
  const checks = f.checks.length >= 2 ? [checksIdea(f, mainLine(f))] : [];
  const picked: Draft[] = [];
  const free = (idea: Draft) => !picked.some((row) => row.layout === idea.layout);
  const enough = (idea: Draft) => (idea.layout === "scope" ? idea.points.length >= 3 : true);
  const wanted = home && work ? [...homes.slice(0, 4), ...works.slice(0, 2), ...checks, intentIdea(f, mainLine(f))] : [...homes, ...works, ...checks, intentIdea(f, mainLine(f))];
  for (const idea of [...wanted, ...homes, ...works]) if (picked.length < 8 && free(idea) && enough(idea)) picked.push(idea);
  // A layout still unused, when a service or a standard was missing: the same line, told another way.
  const line = mainLine(f);
  const spare: Draft[] = [
    { name: "How it works", line, layout: "scope", hook: "Three steps to a clean place", support: "No phone tag and nothing to prepare for the first step.", points: line === "residential" ? ["Tell us about your home", "Choose what you need", "Pick a time that suits you"] : ["Tell us about your site", "Meet us for a walkthrough", "Get the scope in writing"], cta: line === "residential" ? HOME_CTA(f) : WORK_CTA },
    { name: "How we finish a visit", line, layout: "inspection", hook: "Before we leave, we check the list", support: "Each visit follows the scope you agreed.", points: ["The agreed scope, item by item", "Anything we couldn't finish, and why", "Anything you should know about"], cta: line === "residential" ? HOME_CTA(f) : WORK_CTA },
    { name: "Fresh start", line, layout: "boxes", hook: "New place? Start with it clean", support: "Ask about cleaning before you move your things in.", points: [], cta: line === "residential" ? HOME_CTA(f) : WORK_CTA },
  ];
  for (const idea of spare) if (picked.length < 8 && free(idea)) picked.push(idea);
  return picked.slice(0, 8).map((idea, index) => ({ ...idea, slot: IMAGE_SLOTS[index], destination: f.destination[idea.line], scenes: [] }));
}

function homeVideo(f: AdFacts, slot: Slot, second = false): Concept {
  const every = f.cadence ? EVERY[f.cadence] : "on your schedule";
  const scope = scopeOf(serviceOf(f, "residential", ["standard", "deep", "other"]), 4);
  const cta = HOME_CTA(f);
  return {
    slot, name: second ? "Video: before you move" : "Video: the weekend you get back", line: "residential", layout: null,
    hook: second ? "One less thing on moving day" : "Saturday again. The same chores again.", support: `Home cleaning ${every}.`, points: scope, cta, destination: f.destination.residential,
    scenes: [
      { id: "problem", art: "clock", caption: second ? "Moving day is long enough" : "Saturday again. The same chores again.", detail: second ? "Cleaning the old place doesn't have to be yours too." : "There's a better way to spend it." },
      { id: "service", art: "home", caption: "We take the cleaning off your list", points: scope.length >= 2 ? scope : ["Kitchen", "Bathrooms", "Bedrooms", "Floors"] },
      { id: "how", art: "steps", caption: f.booksOnline.residential ? "Book it in a few minutes" : "Ask in a few minutes", points: ["Enter your ZIP code", "Tell us about your home", f.booksOnline.residential ? "Choose a time" : "Get your estimate"] },
      { id: "end", art: "end", caption: cta, detail: f.market ? `Home cleaning in ${f.market}` : `Home cleaning ${every}` },
    ],
  };
}

function workVideo(f: AdFacts, slot: Slot, second = false): Concept {
  const checks = f.checks.filter((row) => row.length <= 60).slice(0, 3);
  return {
    slot, name: second ? "Video: a scope in writing" : "Video: what your tenants notice", line: "commercial", layout: null,
    hook: second ? "What did the cleaners do last night?" : "People notice the building before they notice you", support: "Commercial cleaning with a written scope.", points: checks, cta: WORK_CTA, destination: f.destination.commercial,
    scenes: [
      { id: "problem", art: "building", caption: second ? "What did the cleaners do last night?" : "People notice the building before they notice you", detail: second ? "You shouldn't have to guess." : "Lobby. Halls. Restrooms. Every day." },
      { id: "service", art: "steps", caption: "Here's how we work", points: ["We walk the site with you", "You get the scope in writing", "We keep to the schedule"] },
      { id: "checks", art: "checks", caption: "Each visit is checked", points: checks.length >= 2 ? checks : ["The agreed task list", "Anything left open, and why"] },
      { id: "end", art: "end", caption: WORK_CTA, detail: f.market ? `Commercial cleaning in ${f.market}` : "Commercial cleaning" },
    ],
  };
}

export function videoConcepts(f: AdFacts): Concept[] {
  const home = f.lines.includes("residential");
  const work = f.lines.includes("commercial");
  if (home && work) return [homeVideo(f, "video-1"), workVideo(f, "video-2")];
  return home ? [homeVideo(f, "video-1"), homeVideo(f, "video-2", true)] : [workVideo(f, "video-1"), workVideo(f, "video-2", true)];
}

export const conceptsFor = (f: AdFacts): Concept[] => [...imageConcepts(f), ...videoConcepts(f)];

/** An address as it is printed on an ad: no protocol, short enough to type. */
export function printedAddress(url: string | null): string | null {
  if (!url) return null;
  return short(url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), 60);
}

const NEVER = [/\$\s?\d/, /\d+\s?%\s*(off|discount)/i, /\bfree\b/i, /\bguarantee/i, /\b(best|#1|number one)\b/i, /\b(certified|licensed|insured|award)/i, /★|⭐|\bstars?\b/i, /lorem|undefined|null|\[\[|\{\{|TODO/i];
/** Words no draft may carry, because the company never confirmed them. Names of services are the company's own and are checked too. */
export function claimProblems(concept: Concept, company: string): string[] {
  // "Lone Star Cleaning" is a name, not a rating. Only the whole name is let through.
  const said = (value: string) => (company.trim() ? value.split(company.trim()).join(" ") : value);
  const words = [concept.hook, concept.support, concept.cta, ...concept.points, ...concept.scenes.flatMap((s) => [s.caption, s.detail ?? "", ...(s.points ?? [])])];
  return words.filter((value) => NEVER.some((rule) => rule.test(said(value))));
}
