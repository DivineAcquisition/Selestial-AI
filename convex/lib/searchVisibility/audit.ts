/**
 * The technical search audit, as pure functions over what a crawler would receive (convex/searchVisibility.ts fetches;
 * this reads). It checks what can be checked from outside without a crawler's own account: status codes, redirects,
 * noindex, titles, descriptions, canonical links, structured data that parses, a heading, and enough text in the
 * HTML itself that the page isn't an empty shell waiting for scripts. It never claims to know how a search engine
 * or an AI assistant ranks or cites a page.
 */
import { CRAWLERS, type CrawlerPurpose } from "./crawlers";
import { allowsPath, type RobotsGroup } from "./robots";

export type SitemapRead = { urls: { loc: string; lastmod: string | null }[]; childSitemaps: string[] };

const decode = (text: string) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .trim();

/** The addresses a sitemap (or sitemap index) lists. */
export function parseSitemap(xml: string): SitemapRead {
  const urls: SitemapRead["urls"] = [];
  const childSitemaps: string[] = [];
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const loc = /<loc>([\s\S]*?)<\/loc>/.exec(block)?.[1];
    if (!loc) continue;
    urls.push({ loc: decode(loc), lastmod: /<lastmod>([\s\S]*?)<\/lastmod>/.exec(block)?.[1]?.trim() ?? null });
  }
  for (const block of xml.match(/<sitemap>[\s\S]*?<\/sitemap>/g) ?? []) {
    const loc = /<loc>([\s\S]*?)<\/loc>/.exec(block)?.[1];
    if (loc) childSitemaps.push(decode(loc));
  }
  return { urls, childSitemaps };
}

/** Same site: the last two labels of the host match (www.example.com and docs.example.com). */
export function sameSite(a: string, b: string): boolean {
  try {
    const tail = (url: string) => new URL(url).hostname.toLowerCase().split(".").slice(-2).join(".");
    return tail(a) === tail(b);
  } catch {
    return false;
  }
}

/** An origin the audit may start from: https, a public-looking host name, nothing else in it. */
export function auditableOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || /(^|\.)(localhost|local|internal|invalid|test)$/.test(host)) return null;
  return url.origin;
}

const comparable = (url: string) => {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url;
  }
};

const attr = (tag: string, name: string) => new RegExp(`${name}\\s*=\\s*"([^"]*)"|${name}\\s*=\\s*'([^']*)'`, "i").exec(tag);
const attrValue = (tag: string, name: string) => {
  const match = attr(tag, name);
  return match ? decode(match[1] ?? match[2] ?? "") : null;
};

function metaContent(html: string, key: "name" | "property", value: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) if (attrValue(tag, key)?.toLowerCase() === value) return attrValue(tag, "content");
  return null;
}

/** The words a reader sees in the HTML, without scripts, styles or tags. */
export function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<template\b[\s\S]*?<\/template>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type PageFacts = {
  url: string;
  status: number;
  /** Where a redirect points, when the page redirected. */
  location: string | null;
  title: string | null;
  description: string | null;
  canonical: string | null;
  noindex: boolean;
  structuredData: number;
  structuredDataInvalid: number;
  headings: number;
  textLength: number;
  issues: string[];
};

/** Below this many characters of text in the HTML, a page is likely a shell that needs scripts to show anything. */
export const THIN_TEXT = 400;

/**
 * A bot challenge served instead of the page: what a crawler (or a person) gets when an edge rule or a bot setting
 * challenges it. Cloudflare marks its challenge responses with `cf-mitigated: challenge`, Vercel's with
 * `x-vercel-mitigated`; the body markers catch one served without the header. Public pages must never be challenged.
 */
export function challengeOf(cloudflareMitigated: string | null | undefined, html: string | null | undefined): "cloudflare" | "vercel" | null {
  if (/challenge/i.test(cloudflareMitigated ?? "")) return "cloudflare";
  const body = html ?? "";
  if (/<title>\s*Just a moment\.\.\.\s*<\/title>|\/cdn-cgi\/challenge-platform\/|cf-chl-/i.test(body)) return "cloudflare";
  if (/Vercel Security Checkpoint/i.test(body)) return "vercel";
  return null;
}

export function analyzePage(input: { url: string; status: number; location?: string | null; robotsHeader?: string | null; contentType?: string | null; html?: string | null; cloudflareMitigated?: string | null; vercelMitigated?: string | null }): PageFacts {
  const facts: PageFacts = { url: input.url, status: input.status, location: input.location ?? null, title: null, description: null, canonical: null, noindex: false, structuredData: 0, structuredDataInvalid: 0, headings: 0, textLength: 0, issues: [] };
  const challenge = input.vercelMitigated && /challenge|deny/i.test(input.vercelMitigated) ? "vercel" : challengeOf(input.cloudflareMitigated, input.html);
  if (challenge) facts.issues.push(`Served a ${challenge === "vercel" ? "Vercel" : "Cloudflare"} bot challenge instead of the page: crawlers and visitors can't read it.`);
  if (input.status >= 300 && input.status < 400) {
    facts.issues.push(`Redirects (${input.status}) to ${input.location ?? "an unknown address"}: list the final address in the sitemap instead.`);
    return facts;
  }
  if (input.status !== 200) {
    facts.issues.push(input.status === 0 ? "Did not answer in time." : `Answers ${input.status}, not 200.`);
    return facts;
  }
  if (/noindex/i.test(input.robotsHeader ?? "")) facts.noindex = true;
  const html = input.html ?? "";
  if (!/text\/html/i.test(input.contentType ?? "text/html")) {
    facts.issues.push(`Is ${input.contentType}, not a page.`);
    return facts;
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  facts.title = title ? decode(title.replace(/\s+/g, " ")) : null;
  facts.description = metaContent(html, "name", "description");
  const robotsMeta = metaContent(html, "name", "robots") ?? "";
  if (/noindex/i.test(robotsMeta)) facts.noindex = true;
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (attrValue(tag, "rel")?.toLowerCase() === "canonical") facts.canonical = attrValue(tag, "href");
  }
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    facts.structuredData += 1;
    try {
      const parsed = JSON.parse(match[1]);
      if (!parsed || typeof parsed !== "object" || !("@context" in parsed)) facts.structuredDataInvalid += 1;
    } catch {
      facts.structuredDataInvalid += 1;
    }
  }
  facts.headings = (html.match(/<h1\b/gi) ?? []).length;
  facts.textLength = visibleText(html).length;

  if (facts.noindex) facts.issues.push("Marked noindex, but listed in the sitemap.");
  if (!facts.title) facts.issues.push("No title.");
  if (!facts.description) facts.issues.push("No meta description.");
  if (!facts.canonical) facts.issues.push("No canonical link.");
  else if (comparable(facts.canonical) !== comparable(input.url)) facts.issues.push(`Canonical points elsewhere: ${facts.canonical}`);
  if (facts.structuredDataInvalid) facts.issues.push(`${facts.structuredDataInvalid} structured data block(s) don't parse.`);
  if (facts.headings === 0) facts.issues.push("No h1 heading in the HTML.");
  if (facts.textLength < THIN_TEXT) facts.issues.push(`Only ${facts.textLength} characters of text in the HTML: the page may need scripts to show its content.`);
  return facts;
}

/** Titles used by more than one page: each page should have its own. */
export function duplicateTitles(pages: readonly PageFacts[]): Map<string, string[]> {
  const byTitle = new Map<string, string[]>();
  for (const page of pages) if (page.title) byTitle.set(page.title, [...(byTitle.get(page.title) ?? []), page.url]);
  return new Map([...byTitle].filter(([, urls]) => urls.length > 1));
}

export type CrawlerCheck = { token: string; operator: string; purpose: CrawlerPurpose; readsPublic: boolean; keptFromPrivate: boolean };

/** What the live robots.txt tells each named crawler: whether it may read the public pages, and whether private ones are excluded. */
export function crawlerChecks(groups: readonly RobotsGroup[], publicPaths: readonly string[], privatePaths: readonly string[]): CrawlerCheck[] {
  return CRAWLERS.map((crawler) => ({
    token: crawler.token,
    operator: crawler.operator,
    purpose: crawler.purpose,
    readsPublic: publicPaths.every((path) => allowsPath(groups, crawler.token, path)),
    keptFromPrivate: privatePaths.every((path) => !allowsPath(groups, crawler.token, path)),
  }));
}
