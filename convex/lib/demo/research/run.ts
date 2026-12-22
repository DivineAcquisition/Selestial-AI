/**
 * Reads a company's own public website before a call it booked: at most four pages and two searches, in 90 seconds,
 * through the one safe reader (convex/lib/web/fetchPublic.ts). It never fills in a form, signs in, or goes around a
 * refusal, and it never sends anything about the person anywhere: a search names the company and a place, nothing else.
 */
import { domainOf, WEBMAIL } from "../../prospector/fit";
import { robotsAllows, robotsRules } from "../../prospector/research";
import { isIpLiteral, sameSite } from "../../setup/website";
import { fetchPublicPage, publicHost, type Fetcher } from "../../web/fetchPublic";
import type { DemoFocus } from "../booking";
import { distinctive, factsOn, mentionsPlace, readPage, roleOf, siteIs, type Fact, type Page, type PageRole } from "./observe";

export const LIMITS = { pages: 4, searches: 2, ms: 90_000 } as const;
export const READER = "SelestialDemoPrep/1.0 (+https://selestial.io; reads a business's own public site before a call it booked with Selestial)";
const READER_NAMES = ["selestialdemoprep", "*"];

const PERSONAL = new Set([...WEBMAIL, "aim.com", "rocketmail.com", "yahoo.ca", "yahoo.co.uk", "hotmail.co.uk", "outlook.co.uk", "live.ca", "pm.me", "hey.com", "fastmail.com", "tutanota.com", "sbcglobal.net", "bellsouth.net", "cox.net", "charter.net", "earthlink.net", "optonline.net", "frontier.com", "windstream.net", "juno.com", "roadrunner.com", "duck.com", "privaterelay.appleid.com", "email.com", "inbox.com", "yandex.com", "qq.com"]);

/** Sites that belong to many businesses: never one company's own. */
const SHARED = /(^|\.)(facebook|instagram|linkedin|yelp|google|indeed|craigslist|nextdoor|thumbtack|angi|bbb|mapquest|yellowpages|wixsite|squarespace|godaddysites|weebly|glassdoor|ziprecruiter|tiktok|youtube|x|twitter)\.(com|org|net)$/;

/** The company's domain in a business email address, or null for a personal or shared one. The address itself goes nowhere. */
export function businessDomain(email: string | null | undefined): string | null {
  const domain = domainOf(email);
  return domain && !PERSONAL.has(domain) && !SHARED.test(domain) && !/(^|\.)(edu|gov|mil|invalid|test|example)$/.test(domain) && !isIpLiteral(domain) ? domain : null;
}

/** A website address staff typed, as a bare domain. */
export function siteDomain(url: string): string | null {
  const domain = domainOf(url);
  return domain && !SHARED.test(domain) && !isIpLiteral(domain) ? domain : null;
}

export type Search = (query: { company: string; location: string }) => Promise<{ url: string; title: string }[]>;
export type Outcome = {
  state: "matched" | "conflict" | "nothing";
  domain: string | null;
  siteName: string | null;
  evidence: string[];
  candidates: { domain: string; title: string; why: string }[];
  facts: Fact[];
  why: string | null;
  searches: number;
  pages: number;
};

const WANTED: Record<DemoFocus | "none", PageRole[]> = {
  hiring: ["employment", "services", "about"],
  leads: ["quote", "services", "areas"],
  team: ["services", "areas", "about"],
  retention: ["services", "quote", "about"],
  platform: ["services", "about", "areas"],
  none: ["services", "about", "areas"],
};

class Late extends Error {}

export async function researchCompany(
  input: { company: string; domain: string | null; location: string | null; focus: DemoFocus | null; cached?: { siteName: string; facts: Fact[] } | null },
  tools: { go: Fetcher; search: Search | null; now: () => number },
): Promise<Outcome> {
  const started = tools.now();
  let pages = 0;
  let searches = 0;
  const robots = new Map<string, ReturnType<typeof robotsRules> | null>();
  const done = (state: Outcome["state"], more: Partial<Outcome>): Outcome => ({ state, domain: null, siteName: null, evidence: [], candidates: [], facts: [], why: null, ...more, searches, pages });

  async function inTime<T>(work: Promise<T>): Promise<T> {
    const left = started + LIMITS.ms - tools.now();
    if (left <= 0) throw new Late();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Late()), left)))]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The site's rules for readers. Null: it refuses them, or can't say, so nothing is read. */
  async function rulesFor(host: string) {
    if (robots.has(host)) return robots.get(host)!;
    let rules: ReturnType<typeof robotsRules> | null = null;
    try {
      let at = new URL(`https://${host}/robots.txt`);
      for (let hop = 0; hop < 3; hop += 1) {
        if (!(await publicHost(tools.go, at.hostname)).ok) break;
        const response = await tools.go(at.toString(), { redirect: "manual", headers: { "user-agent": READER, accept: "text/plain" }, signal: AbortSignal.timeout(8000) });
        if (response.status >= 300 && response.status < 400) {
          const next = new URL(response.headers.get("location") ?? "", at);
          if (next.protocol !== "https:" || !sameSite(host, next.hostname)) break;
          at = next;
          continue;
        }
        if (response.ok) rules = robotsRules((await response.text()).slice(0, 200_000), READER_NAMES);
        else if (response.status === 404 || response.status === 410) rules = [];
        break;
      }
    } catch {
      rules = null;
    }
    robots.set(host, rules);
    return rules;
  }

  async function open(url: string, site: string): Promise<Page | string> {
    if (pages >= LIMITS.pages) return "The page limit was reached";
    const at = new URL(url);
    const rules = await inTime(rulesFor(at.hostname));
    if (rules === null) return "The site doesn’t let automated readers in, or didn’t say";
    if (!robotsAllows(rules, at.pathname + at.search)) return "The site asks readers not to open that page";
    pages += 1;
    const result = await inTime(fetchPublicPage(tools.go, at, { site, userAgent: READER }));
    return result.ok ? readPage(result.html, result.url) : result.note;
  }

  /** The most useful pages the home page itself links to. */
  function follow(home: Page, site: string): { url: string; role: PageRole }[] {
    const wanted = WANTED[input.focus ?? "none"];
    const found = new Map<PageRole, string>();
    for (const link of home.links) {
      const at = new URL(link.url);
      if (!/^https?:$/.test(at.protocol) || !sameSite(site, at.hostname) || at.search || /\.(pdf|jpe?g|png|zip|docx?)$|log-?(in|out)|account|cart|checkout/i.test(at.pathname)) continue;
      const role = roleOf(link.url, link.text);
      if (role !== "home" && !found.has(role)) found.set(role, link.url);
    }
    return wanted.flatMap((role) => (found.has(role) ? [{ url: found.get(role)!, role }] : []));
  }

  async function readSiteFor(domain: string, evidence: string[], place: string | null): Promise<Outcome> {
    // A listing is looked at again before it is spoken of; what else the site says keeps for a week.
    if (input.cached) {
      const facts: Fact[] = [];
      for (const fact of input.cached.facts) {
        if (fact.kind !== "evening_office_shifts") facts.push(fact);
        else {
          const page = await open(fact.url, domain);
          if (typeof page !== "string") facts.push(...factsOn(page, tools.now(), "employment").filter((row) => row.kind === fact.kind));
        }
      }
      return done("matched", { domain, siteName: input.cached.siteName, evidence: [...evidence, `The site calls itself “${input.cached.siteName}” (read in the last week)`], facts });
    }
    const home = await open(`https://${domain}/`, domain);
    if (typeof home === "string") return done("nothing", { domain, evidence, why: home });
    const name = siteIs(input.company, home);
    if (!name) return done("conflict", { domain, evidence, candidates: [{ domain, title: home.names[0] ?? domain, why: "The site’s name isn’t the company’s name" }], why: "The website’s own name doesn’t match the company’s" });
    if (place && !mentionsPlace(home, place)) return done("conflict", { domain, evidence, candidates: [{ domain, title: name, why: `The site doesn’t mention ${place}` }], why: "The website doesn’t mention the place they gave" });
    const facts = factsOn(home, tools.now(), "home");
    for (const next of follow(home, domain)) {
      if (pages >= LIMITS.pages) break;
      try {
        const page = await open(next.url, domain);
        if (typeof page === "string") continue;
        for (const fact of factsOn(page, tools.now(), next.role)) if (!facts.some((row) => row.kind === fact.kind)) facts.push(fact);
      } catch (error) {
        if (error instanceof Late) break;
        throw error;
      }
    }
    return done("matched", { domain, siteName: name, evidence: [...evidence, `The site calls itself “${name}”`], facts });
  }

  try {
    if (!distinctive(input.company)) return done("nothing", { why: "The company’s name is too general to match to a website" });
    if (input.domain) return await readSiteFor(input.domain, [`${input.domain} is the domain they gave`], null);
    if (!input.location) return done("nothing", { why: "They gave only a name. A name alone can’t say which business it is" });
    if (!tools.search) return done("nothing", { why: "Web search isn’t set up" });

    // By name and place: the site must carry both, and a second site must agree.
    searches += 1;
    const results = await inTime(tools.search({ company: input.company, location: input.location }));
    const own = new Map<string, string>();
    const others: { url: string; title: string }[] = [];
    for (const row of results.slice(0, 10)) {
      const domain = domainOf(row.url);
      if (!domain) continue;
      if (SHARED.test(domain)) others.push(row);
      else if (!own.has(domain)) own.set(domain, row.title);
    }
    const matched: { domain: string; name: string }[] = [];
    const candidates: Outcome["candidates"] = [];
    for (const [domain, title] of [...own].slice(0, 2)) {
      const home = await open(`https://${domain}/`, domain);
      const name = typeof home === "string" ? null : siteIs(input.company, home);
      const near = typeof home !== "string" && mentionsPlace(home, input.location);
      candidates.push({ domain, title: title.slice(0, 120), why: typeof home === "string" ? home : !name ? "Different name" : near ? "Same name and place" : "Same name, another place" });
      if (name && near) matched.push({ domain, name });
    }
    if (matched.length !== 1) return done(candidates.length ? "conflict" : "nothing", { candidates, why: matched.length ? "More than one business fits" : "No website fits both the name and the place" });
    const second = others.find((row) => pages < LIMITS.pages && row.url.startsWith("https://"));
    const page = second ? await open(second.url, domainOf(second.url)!) : null;
    if (!second || !page || typeof page === "string" || !siteIs(input.company, page) || !mentionsPlace(page, input.location)) return done("conflict", { candidates, why: "No second source confirms it’s the same business" });
    const outcome = await readSiteFor(matched[0].domain, [`Same name in ${input.location} on ${matched[0].domain} and ${domainOf(second.url)}`], input.location);
    return outcome.state === "matched" ? outcome : { ...outcome, candidates };
  } catch (error) {
    if (error instanceof Late) return done("nothing", { domain: input.domain, why: "It took too long" });
    return done("nothing", { domain: input.domain, why: "The website couldn’t be read" });
  }
}
