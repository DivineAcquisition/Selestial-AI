/**
 * What a cleaning company's own website says, read by fixed rules (docs/sales/demo-follow-up.md, "Company research"). Pure.
 *
 * A page is data. Only the patterns below are looked for; nothing on a page is followed, and no words from a page ever
 * reach an email. An email may use only a sentence from OBSERVATIONS, each of which claims exactly what its pattern saw.
 */
import type { DemoFocus } from "../booking";
import type { DemoTopic } from "../answers";
import { nameKeyOf } from "../../prospector/fit";

export type Fact = { kind: string; url: string; excerpt: string; checkedAt: number };
export type Page = { url: string; names: string[]; sentences: string[]; text: string; links: { url: string; text: string }[]; jobs: { posted: number | null; until: number | null }[] };

const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", middot: "·", copy: "©" };
const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (!code.startsWith("#")) return entities[code.toLowerCase()] ?? " ";
    const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
  });
const plain = (html: string) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** A page as visible words, its own names for itself, its links and its job listings' dates. Hidden and scripted parts are left out. */
export function readPage(html: string, url: string): Page {
  const names: string[] = [];
  const jobs: Page["jobs"] = [];
  const add = (name: string | undefined) => {
    const clean = plain(name ?? "").slice(0, 120);
    if (clean) names.push(clean);
  };
  for (const script of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const nodes: unknown[] = [JSON.parse(script[1])];
      for (let i = 0; i < nodes.length && i < 100; i += 1) {
        const node = nodes[i];
        if (Array.isArray(node)) nodes.push(...node.slice(0, 30));
        else if (node && typeof node === "object") {
          const row = node as Record<string, unknown>;
          if (Array.isArray(row["@graph"])) nodes.push(...(row["@graph"] as unknown[]).slice(0, 30));
          const type = String(row["@type"] ?? "");
          if (/Organization|LocalBusiness|HousekeepingService|HomeAndConstructionBusiness|ProfessionalService/i.test(type) && typeof row.name === "string") add(row.name);
          if (/JobPosting/i.test(type)) {
            const time = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
            jobs.push({ posted: time(row.datePosted), until: time(row.validThrough) });
          }
        }
      }
    } catch {
      // Not readable: nothing is taken from it.
    }
  }
  add(html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']{1,200})/i)?.[1]);
  const title = plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  for (const part of title.split(/\s[|–—·:-]\s/)) add(part);
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)].slice(0, 300).flatMap((match) => {
    try {
      return [{ url: new URL(decode(match[1]), url).toString(), text: plain(match[2]).slice(0, 80) }];
    } catch {
      return [];
    }
  });
  const visible = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<([a-z0-9]+)\b[^>]*(?:\shidden(?=[\s>=])|aria-hidden=["']true|display:\s*none|visibility:\s*hidden|font-size:\s*0)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const sentences = visible
    .split(/<\/?(?:p|div|li|h[1-6]|td|tr|section|article|br|ul|ol|header|footer|main|nav|button)\b[^>]*>/i)
    .flatMap((block) => plain(block).split(/(?<=[.!?])\s+/))
    .filter((line) => line.length > 3 && line.length < 400);
  return { url, names, sentences, text: sentences.join(" \n "), links, jobs };
}

// ── Whose site it is ─────────────────────────────────────────────────────────────────────────────

const GENERIC = new Set(["cleaning", "cleaners", "clean", "maids", "maid", "service", "services", "company", "co", "the", "and", "of", "home", "house", "commercial", "residential", "janitorial", "pro", "pros", "solutions", "llc", "inc"]);
const key = (name: string) => nameKeyOf(name);

/** Whether a name is specific enough to look anyone up by. "The Cleaning Company" isn't. */
export const distinctive = (name: string) => key(name).split(" ").some((word) => word.length > 2 && !GENERIC.has(word));

/** The site's own name for itself is this company's name: the same, or the same with only general words added. */
export function sameName(company: string, site: string): boolean {
  const [a, b] = [key(company), key(site)];
  if (!a || !b || !distinctive(company)) return false;
  if (a === b) return true;
  const left = new Set(a.split(" "));
  const right = new Set(b.split(" "));
  const extra = [...left].filter((w) => !right.has(w)).concat([...right].filter((w) => !left.has(w)));
  return extra.every((word) => GENERIC.has(word));
}

export const siteIs = (company: string, page: Page) => page.names.find((name) => sameName(company, name)) ?? null;

/** Whether a place the prospect gave ("Columbus, OH") is named on the page. */
export function mentionsPlace(page: Page, place: string): boolean {
  const city = place.split(",")[0].trim().toLowerCase();
  return city.length > 2 && new RegExp(`\\b${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(page.text);
}

// ── What it says ─────────────────────────────────────────────────────────────────────────────────

export type PageRole = "employment" | "quote" | "services" | "areas" | "about" | "home";

export function roleOf(url: string, text = ""): PageRole {
  let path = "/";
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    // An address that can't be read has no role.
  }
  const words = `${path} ${text.toLowerCase()}`;
  if (path === "/" || path === "") return "home";
  if (/career|employ|\bjobs?\b|hiring|join-(our|the)-team|work-(with|for)-us|join our team/.test(words)) return "employment";
  if (/quote|estimate|walk-?through|request-a|get-a-price/.test(words)) return "quote";
  if (/service-?area|areas?-(we|served)|locations?/.test(words)) return "areas";
  if (/service|commercial|office|residential|airbnb|rental|turnover|recurring|house-cleaning/.test(words)) return "services";
  if (/about|our-story/.test(words)) return "about";
  return "services";
}

const LISTING_LIFE_MS = 60 * 86_400_000;
const CLOSED = /\b(not (currently )?hiring|no (current |open )?(positions|openings|jobs)|positions? (has been |have been |is |are )?(filled|closed)|no longer accepting)\b/i;

/** Whether a hiring page can be spoken of in the present: not closed, not expired, and no older than 60 days where it says. */
export function listingIsCurrent(page: Page, now: number): boolean {
  if (CLOSED.test(page.text)) return false;
  if (page.jobs.length && page.jobs.every((job) => (job.until !== null && job.until < now) || (job.until === null && job.posted !== null && now - job.posted > LISTING_LIFE_MS))) return false;
  const posted = [...page.text.matchAll(/\b(?:posted|updated|date)(?: on)?:?\s+((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/gi)].map((match) => Date.parse(match[1])).filter(Number.isFinite);
  return posted.length === 0 || posted.some((at) => now - at <= LISTING_LIFE_MS);
}

type Rule = { kind: string; roles?: PageRole[]; find: (page: Page, now: number) => string | null };
const has = (page: Page, ...patterns: RegExp[]) => page.sentences.find((line) => patterns.every((pattern) => pattern.test(line))) ?? null;
const NEGATED = /\b(no|not|never|don['’]?t|do not|without|no longer|coming soon)\b/i;
const affirmed = (line: string | null) => (line && !NEGATED.test(line) ? line : null);

const RULES: Rule[] = [
  { kind: "evening_office_shifts", roles: ["employment"], find: (page, now) => (listingIsCurrent(page, now) ? affirmed(has(page, /\b(evening|night)s?\b/i, /\b(offices?|commercial)\b/i, /\b(shift|clean|hours|position)/i)) : null) },
  {
    kind: "office_and_residential",
    find: (page) => {
      const office = affirmed(has(page, /\b(office|commercial) clean(ing|ers?)\b/i));
      const home = affirmed(has(page, /\b(residential|house|home) clean(ing|ers?)\b/i));
      return office && home ? (office === home ? office : `${office} … ${home}`) : null;
    },
  },
  { kind: "same_day_turnovers", find: (page) => affirmed(has(page, /\bsame[- ]day\b/i, /\b(airbnb|vrbo|vacation rental|short[- ]term rental|rental turnover|turnovers?)\b/i)) },
  { kind: "site_visits", roles: ["quote", "services", "home"], find: (page) => affirmed(has(page, /\b(site visit|walk-?throughs?|on-?site (visit|estimate))\b/i, /\b(commercial|office|business|facility|building)/i)) },
  { kind: "recurring_cleans", find: (page) => affirmed(has(page, /\b(recurring|weekly|bi-?weekly|every (other )?week)\b/i, /\bclean/i)) },
];

export function factsOn(page: Page, now: number, role: PageRole = roleOf(page.url)): Fact[] {
  return RULES.filter((rule) => !rule.roles || rule.roles.includes(role)).flatMap((rule) => {
    const line = rule.find(page, now);
    return line ? [{ kind: rule.kind, url: page.url, excerpt: line.slice(0, 240), checkedAt: now }] : [];
  });
}

// ── What the note may say about it ───────────────────────────────────────────────────────────────

export type Observation = { kind: string; subject: string; sentence: string; question: string; offer: string };
type Entry = Observation & { fits: (focus: DemoFocus | null, topic: DemoTopic | null) => boolean; relevance: string; unanswered: string; scenario: string };

/** The approved sentences, best first for each topic. Adding one is an edit here, reviewed like any copy. */
export const OBSERVATIONS: Entry[] = [
  {
    kind: "evening_office_shifts",
    fits: (focus, topic) => focus === "hiring" && !topic,
    subject: "Evening shifts at {{company}}",
    sentence: "Your hiring page lists evening office shifts.",
    question: "Do you check which nights someone can work on the application or during the first call?",
    offer: "For our demo, I can use one of those shifts and show you how the answers would look before you pick who to interview.",
    relevance: "They want help hiring, and evening availability decides who can take these shifts.",
    unanswered: "When they find out which evenings someone can work.",
    scenario: "One application for an evening office shift, with availability answered up front.",
  },
  {
    kind: "office_and_residential",
    fits: (focus, topic) => focus === "hiring" && !topic,
    subject: "Office and residential cleaners at {{company}}",
    sentence: "Your website lists both office and residential cleaning.",
    question: "Do you screen office cleaners and residential cleaners the same way, or would it help to see two separate applications?",
    offer: "Tell me which and I’ll set up our demo that way.",
    relevance: "They want help hiring, and the two kinds of work can need different screening.",
    unanswered: "Whether they screen both kinds of cleaner the same way.",
    scenario: "An office application beside a residential one.",
  },
  {
    kind: "same_day_turnovers",
    fits: (focus, topic) => focus === "team" && !topic,
    subject: "Same-day turnovers at {{company}}",
    sentence: "Your website lists same-day rental turnovers.",
    question: "When someone calls out between checkout and check-in, who usually finds coverage?",
    offer: "I’ll use one of those turnovers on our call and show you how a replacement gets found.",
    relevance: "They want help with scheduling, and a same-day turnover leaves the least time to cover a callout.",
    unanswered: "Who finds coverage when a cleaner calls out.",
    scenario: "A callout between checkout and check-in.",
  },
  {
    kind: "site_visits",
    fits: (focus, topic) => topic === "commercial" || (focus === "leads" && !topic),
    subject: "Walkthrough requests at {{company}}",
    sentence: "Your website offers site visits for commercial work.",
    question: "After a business requests a walkthrough, who follows up to get it on the calendar?",
    offer: "On our call, I’ll take one request and show you how it could get to a booked walkthrough.",
    relevance: "They want help with leads, and a walkthrough request is where a commercial lead waits.",
    unanswered: "Who follows up on a walkthrough request.",
    scenario: "One walkthrough request, from the form to the calendar.",
  },
  {
    kind: "recurring_cleans",
    fits: (focus, topic) => focus === "retention" && !topic,
    subject: "When someone skips a clean at {{company}}",
    sentence: "Your website lists recurring cleans.",
    question: "If someone skips a recurring visit, how do you decide when to reach back out?",
    offer: "I’ll use a skipped visit on our call and show you what the follow-up could look like.",
    relevance: "They want help keeping customers, and a skipped visit is an early sign.",
    unanswered: "When they reach out after a skipped visit.",
    scenario: "A skipped recurring visit and the message after it.",
  },
];

export function observationFor(facts: readonly Fact[], focus: DemoFocus | null, topic: DemoTopic | null): { entry: Entry; fact: Fact } | null {
  for (const entry of OBSERVATIONS) {
    if (!entry.fits(focus, topic)) continue;
    const fact = facts.find((row) => row.kind === entry.kind);
    if (fact) return { entry, fact };
  }
  return null;
}
