/**
 * The first words of a launch, put together from facts the company already approved: a published service and its
 * starting price, where it works, and claims confirmed in the Playbook (docs/marketing/04-launch.md). Pure, and free:
 * no model writes here. With no approved offer it speaks about the service itself. It never adds a promotion, a
 * review, a credential, a price, urgency or open dates of its own.
 */
import { AD_LIMITS } from "../google/adDrafts";
import { usd } from "./launchPlan";
import type { Claim, ServiceKind, Stages } from "./spec";

export type Facts = {
  company: string;
  kind: ServiceKind;
  service: string;
  /** The published starting price, or null when there is none to state. */
  fromCents: number | null;
  place: string | null;
  claims: readonly Claim[];
  /** People ask for a walkthrough or an estimate instead of booking a time. */
  asks: "book" | "walkthrough" | "form";
};

const NAMES: Record<ServiceKind, { short: string; line: string; who: string; problem: string; promise: string }> = {
  residential_recurring: { short: "Recurring Home Cleaning", line: "recurring home cleaning", who: "Households that want regular cleaning on a schedule and live in the service area.", problem: "Keeping up with the house takes the weekend.", promise: "Regular cleaning on a schedule that suits you." },
  residential_one_time: { short: "Deep Home Cleaning", line: "a deep home clean", who: "Households that want one thorough clean and live in the service area.", problem: "Some cleaning needs more time than a normal week leaves.", promise: "A thorough clean, booked for a day that suits you." },
  move_in_out: { short: "Move-Out Cleaning", line: "move-in and move-out cleaning", who: "People moving in or out of a home in the service area.", problem: "Moving leaves no time to clean.", promise: "The empty home cleaned before you hand over or move in." },
  commercial: { short: "Commercial Cleaning", line: "commercial cleaning", who: "People who look after a building or business in the service area and need regular cleaning.", problem: "A workplace needs cleaning you don't have to chase.", promise: "A cleaning plan written after we see your space." },
  office: { short: "Office Cleaning", line: "office cleaning", who: "Office managers and owners in the service area who need regular cleaning.", problem: "An office needs cleaning you don't have to chase.", promise: "An office cleaning plan written after we see your space." },
  short_term_rental: { short: "Rental Turnover Cleaning", line: "short-term rental turnovers", who: "Hosts with short-term rentals in the service area.", problem: "Guests check out and in on the same day.", promise: "Turnovers planned around your check-outs." },
};

const SEARCHES: Record<ServiceKind, { plain: string[]; placed: string[] }> = {
  residential_recurring: { plain: ["house cleaning service", "recurring house cleaning", "weekly house cleaning", "biweekly house cleaning", "maid service", "house cleaners near me"], placed: ["house cleaning", "maid service", "home cleaning service"] },
  residential_one_time: { plain: ["deep cleaning service", "one time house cleaning", "deep house cleaning", "house deep cleaning near me"], placed: ["deep cleaning", "house cleaning"] },
  move_in_out: { plain: ["move out cleaning service", "move in cleaning service", "end of lease cleaning", "move out cleaning near me"], placed: ["move out cleaning"] },
  commercial: { plain: ["commercial cleaning services", "commercial cleaning company", "janitorial services", "commercial cleaners near me"], placed: ["commercial cleaning", "janitorial services"] },
  office: { plain: ["office cleaning services", "office cleaning company", "office cleaners near me"], placed: ["office cleaning"] },
  short_term_rental: { plain: ["airbnb cleaning service", "vacation rental cleaning", "short term rental cleaning"], placed: ["airbnb cleaning", "vacation rental cleaning"] },
};
/** Searches by people who aren't customers. Shown to the owner, and sent to Google with the campaign. */
export const STARTING_NEGATIVES = ["jobs", "job", "hiring", "careers", "salary", "how to", "diy", "cleaning supplies", "training", "certification"];

const fit = (values: (string | null | undefined | false)[], chars: number, max: number) => [...new Set(values.filter((v): v is string => Boolean(v)).map((v) => v.trim()).filter((v) => v.length > 0 && v.length <= chars))].slice(0, max);

export function composeStages(base: Stages, facts: Facts): Pick<Stages, "goal" | "audience" | "offer" | "creative" | "tracking"> {
  const name = NAMES[facts.kind];
  const channel = base.channel.channel;
  const google = channel === "google_search";
  const place = facts.place?.split(",")[0].trim() || null;
  const visit = facts.asks === "walkthrough";
  const ask = visit ? "Request a walkthrough" : facts.asks === "form" ? "Get a quote" : "Get your price";
  const from = facts.fromCents ? `Prices start at ${usd(facts.fromCents)}.` : null;
  const claims = facts.claims.filter((c) => c.text.length <= AD_LIMITS.headlines.chars).map((c) => c.text);
  const inPlace = place ? ` in ${place}` : "";
  const headlines = fit(
    [place && `${name.short} ${place}`, name.short, place && `${facts.kind.startsWith("residential") ? "House Cleaning" : "Cleaning Service"} in ${place}`, visit ? "Request a Walkthrough" : "See Your Price Online", visit ? "Get a Written Plan" : "Pick a Day That Suits You", facts.company, ...claims, visit ? "Tell Us About Your Space" : "Book Your Cleaning Online"],
    AD_LIMITS.headlines.chars,
    10,
  );
  const descriptions = fit(
    [
      visit ? `Tell us about your space and request a walkthrough. We'll follow up to set a time.` : `Tell us about your home, see your price and choose a day. ${from ?? ""}`.trim(),
      visit ? `${facts.company} plans ${name.line} around your building and hours.` : `Tell us about your home, see your price and choose a day that suits you.`,
      `${facts.company} offers ${name.line}${inPlace}.`,
      name.promise,
    ],
    AD_LIMITS.descriptions.chars,
    4,
  );
  const text = [`${name.problem} ${facts.company} offers ${name.line}${inPlace}.`, visit ? "Request a walkthrough and we'll follow up to set a time." : [from, "Tell us about your home to see your price."].filter(Boolean).join(" ")].join("\n\n");
  const searches = SEARCHES[facts.kind];
  return {
    goal: { ...base.goal, why: base.goal.why || `The owner asked for more ${name.line}.` },
    audience: { ...base.audience, who: name.who },
    offer: { kind: visit ? "none" : "fast_quote", headline: visit ? "Request a walkthrough" : "See your price online", terms: "", problem: name.problem, promise: name.promise, proof: [], callToAction: ask },
    creative: {
      ...base.creative,
      primaryTexts: google ? [] : [text],
      headlines: google ? headlines : fit([place && `${name.short} in ${place}`, name.short], 60, 1),
      descriptions: google ? descriptions : fit([visit ? "Request a walkthrough" : "See your price online"], 60, 1),
      cta: google ? undefined : facts.asks === "book" ? "BOOK_NOW" : facts.asks === "form" ? "GET_QUOTE" : visit ? "CONTACT_US" : "GET_QUOTE",
      keywords: google ? [...searches.placed.flatMap((s) => (place ? [`${s} ${place.toLowerCase()}`] : [])), ...searches.plain] : [],
      negativeKeywords: google ? [...STARTING_NEGATIVES] : [],
      keywordMatch: google ? "phrase" : undefined,
      callouts: [],
    },
    tracking: { ...base.tracking, salesNote: visit ? `They saw an ad for ${name.line} and asked for a walkthrough. No price or date was promised.` : `They saw an ad for ${name.line}${from ? ` (${from.toLowerCase().replace(/\.$/, "")})` : ""}. No discount or open date was promised.` },
  };
}

/** What the campaign is about, said to the owner: "recurring home cleaning". */
export const workWords = (kind: ServiceKind) => NAMES[kind].line;
