/**
 * Finding every page of an owner's own website: which addresses to read, in what order, and when to stop. Pure, so the
 * whole walk is tested without a network (convex/setupWebsite.ts does the reading).
 *
 * Pages come from two places: the site's sitemaps, and the links on every page that is read, however deep. The pages
 * that say what the company does are read first, so a very large site that reaches the limit still gives its services,
 * areas, prices and policies. One address is one page: "www.", a trailing slash, a query and a fragment don't make another.
 */
import { allowsPath, type RobotsGroup } from "../searchVisibility/robots";
import { sameSite } from "./website";

/** The most pages of one website a read takes in. Reaching it is said on screen, never passed off as the whole site. */
export const MAX_PAGES = 200;
/** Read side by side. Gentle enough for a small company's hosting. */
export const AT_ONCE = 6;
/** An action may run for ten minutes; a read stops looking for more pages well before that and keeps what it has. */
export const READ_BUDGET_MS = 6 * 60_000;
export const MAX_SITEMAPS = 20;
export const ROBOTS_TOKEN = "SelestialSetup";
const MAX_KNOWN = 5_000;

const SKIP_FILE = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|json|xml|txt|zip|gz|mp4|mov|webm|mp3|wav|woff2?|ttf|docx?|xlsx?|csv|ics|rss)$/i;
/** Account, shop and machine pages: nothing about the company is on them. Whole path segments, so "/login-to-win" stays. */
const SKIP_PATH = /(^|\/)(log-?in|sign-?in|sign-?up|register|account|my-account|cart|checkout|wp-admin|wp-json|wp-login\.php|xmlrpc\.php|cdn-cgi|admin|feed|tag|author|search|unsubscribe|page\/\d+)(\/|$)/i;

export type PageKind = "home" | "service" | "area" | "pricing" | "faq" | "policy" | "about" | "contact" | "legal" | "post" | "other";

const KINDS: [PageKind, RegExp][] = [
  ["legal", /privacy|cookie|accessib|sitemap|disclaimer/],
  ["post", /(^|\/)(blog|news|posts?|articles?|resources|tips|category)(\/|$)|\/20\d\d\//],
  ["faq", /faq|frequently-asked|questions/],
  ["policy", /polic|terms|cancel|guarantee|satisfaction/],
  ["pricing", /pric|rates?(\/|$)|cost|packages|estimate|quote/],
  ["area", /areas?(-|\/|$)|location|service-area|where-we|cities|neighbou?rhood/],
  ["service", /service|clean|maid|janitorial|residential|commercial|office|airbnb|vacation|rental|move|deep|window|carpet|construction|recurring|checklist|what-we/],
  ["about", /about|team|story|who-we|why-|reviews?|testimonial/],
  ["contact", /contact|get-in-touch|book|schedule/],
];

export function kindOf(url: URL | string): PageKind {
  const path = (typeof url === "string" ? new URL(url) : url).pathname.toLowerCase();
  if (path === "/" || path === "") return "home";
  return KINDS.find(([, words]) => words.test(path))?.[0] ?? "other";
}

const ORDER: Record<PageKind, number> = { home: 100, service: 90, area: 70, pricing: 88, faq: 86, policy: 84, about: 80, contact: 78, other: 50, legal: 20, post: 10 };

/** WordPress without "pretty" addresses keeps the page in the query; every other query is another view of the same page. */
function pageQuery(url: URL): string {
  const id = url.searchParams.get("page_id") ?? url.searchParams.get("p");
  return id && /^\d+$/.test(id) ? `?page_id=${id}` : "";
}

export const pageKey = (url: URL) => `${url.pathname.replace(/\/+$/, "").toLowerCase() || "/"}${pageQuery(url)}`;

/** The pages of one website still to read, best first. */
export class Frontier {
  private known = new Set<string>();
  private waiting: { url: URL; kind: PageKind; score: number; order: number }[] = [];
  private order = 0;
  /** How many of each kind were handed out, so a hundred near-identical town pages don't use up the read. */
  private taken = new Map<PageKind, number>();
  /** Pages the site asks robots not to read (robots.txt). They are left alone, and counted so the screen can say so. */
  private refused = new Set<string>();
  private readonly start: URL;
  private readonly robots: readonly RobotsGroup[];
  /** On a host many companies share (sites.google.com/view/...), only the addresses under this path are theirs. */
  private readonly within: string;

  constructor(start: URL, robots: readonly RobotsGroup[] = [], within = "/") {
    this.start = start;
    this.robots = robots;
    this.within = within;
  }

  /** Marks an address as read, so a redirect to it, or a link back, never reads it twice. False when it already was. */
  saw(url: URL): boolean {
    const key = pageKey(url);
    if (this.known.has(key)) return false;
    this.known.add(key);
    return true;
  }

  add(hrefs: Iterable<string>, base: URL = this.start): void {
    for (const href of hrefs) {
      if (this.known.size >= MAX_KNOWN) return;
      let url: URL;
      try {
        url = new URL(href, base);
      } catch {
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      if (!sameSite(this.start.hostname, url.hostname) || (url.port && url.port !== "443" && url.port !== "80")) continue;
      if (SKIP_FILE.test(url.pathname) || SKIP_PATH.test(url.pathname) || !url.pathname.startsWith(this.within)) continue;
      const clean = new URL(`${this.start.protocol}//${this.start.hostname}${url.pathname}${pageQuery(url)}`);
      const key = pageKey(clean);
      if (this.known.has(key) || this.refused.has(key)) continue;
      if (!allowsPath(this.robots, ROBOTS_TOKEN, clean.pathname)) {
        this.refused.add(key);
        continue;
      }
      this.known.add(key);
      // Shallow pages first within a kind: "/services" before "/services/deep-clean/kitchens".
      const kind = kindOf(clean);
      this.waiting.push({ url: clean, kind, score: ORDER[kind] - clean.pathname.split("/").filter(Boolean).length, order: (this.order += 1) });
    }
  }

  take(count: number): URL[] {
    const out: URL[] = [];
    while (out.length < count && this.waiting.length) {
      const worth = (row: (typeof this.waiting)[number]) => row.score - (this.taken.get(row.kind) ?? 0) * 2;
      let best = 0;
      for (let i = 1; i < this.waiting.length; i += 1) {
        const gain = worth(this.waiting[i]) - worth(this.waiting[best]);
        if (gain > 0 || (gain === 0 && this.waiting[i].order < this.waiting[best].order)) best = i;
      }
      const [row] = this.waiting.splice(best, 1);
      this.taken.set(row.kind, (this.taken.get(row.kind) ?? 0) + 1);
      out.push(row.url);
    }
    return out;
  }

  get left(): number {
    return this.waiting.length;
  }
  get refusedCount(): number {
    return this.refused.size;
  }
}

/** Where a site says its sitemaps are, then where they usually are. */
export function sitemapsFor(start: URL, robotsText: string | null): string[] {
  const named = [...(robotsText ?? "").matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((match) => match[1]);
  return [...new Set([...named, ...["/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"].map((path) => new URL(path, start).toString())])];
}

/** Lines a site repeats on most of its pages are its menu and footer, not what a page says. */
export function repeatedLines(texts: readonly string[]): Set<string> {
  if (texts.length < 4) return new Set();
  const seen = new Map<string, number>();
  for (const text of texts) for (const line of new Set(text.split("\n"))) seen.set(line, (seen.get(line) ?? 0) + 1);
  return new Set([...seen].filter(([, count]) => count > texts.length * 0.6).map(([line]) => line));
}
export const withoutLines = (text: string, repeated: ReadonlySet<string>) =>
  text
    .split("\n")
    .filter((line) => !repeated.has(line))
    .join("\n")
    .trim();

/** What a page is worth to the agents: the kinds kept as text for Company Knowledge, best first. */
export const TEACHING: readonly PageKind[] = ["faq", "policy", "pricing", "service", "area", "about"];
/** The most pages of one website handed to Company Knowledge as drafts: enough to start, few enough to review. */
export const MAX_TAUGHT = 12;
export const MAX_TAUGHT_CHARS = 8_000;
