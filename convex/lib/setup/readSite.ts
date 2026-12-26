/**
 * Walking an owner's website: the front page, every sitemap, and every link on every page read (crawl.ts decides which
 * and in what order; ../web/fetchPublic.ts keeps each request on the public web and on this one site). The caller says
 * how requests are made and is told about each batch as it is read, and can stop the walk there.
 */
import { parseSitemap } from "../searchVisibility/audit";
import { parseRobotsTxt } from "../searchVisibility/robots";
import { fetchPublicPage, type Fetcher } from "../web/fetchPublic";
import { AT_ONCE, Frontier, MAX_PAGES, MAX_SITEMAPS, pageKey, READ_BUDGET_MS, sitemapsFor } from "./crawl";
import { readPage, sameSite, type Page } from "./website";

export type ReadRow = { url: string; title: string; ok: boolean; note?: string };
export type SiteRead =
  | { ok: true; host: string; pages: Page[]; left: { limit: number; robots: number } }
  /** stopped: the caller said not to go on. Otherwise the front page could not be read, and why. */
  | { ok: false; stopped: true }
  | { ok: false; stopped: false; note: string };

/** Fetches one address of the site, following redirects only within it (lib/web/fetchPublic.ts holds the rules). */
function fetchPage(go: Fetcher, host: string, url: URL, as: "page" | "file" = "page") {
  return fetchPublicPage(go, url, { site: host, userAgent: "SelestialSetup/1.0 (reads a company's own site at its owner's request)", as });
}

/** The site's front page: as given, then with or without "www.", then without https, for a site set up only one way. */
async function frontPage(go: Fetcher, start: URL) {
  const other = new URL(start);
  other.hostname = start.hostname.startsWith("www.") ? start.hostname.slice(4) : `www.${start.hostname}`;
  const plain = new URL(start);
  plain.protocol = "http:";
  let first: Awaited<ReturnType<typeof fetchPage>> | null = null;
  for (const url of [start, other, plain]) {
    const result = await fetchPage(go, start.hostname, url);
    if (result.ok) return result;
    first ??= result;
    // The site answered, and said no: another spelling of its address won't change that.
    if (result.status === 401 || result.status === 403 || result.status === 429) return result;
  }
  return first!;
}

/** Every page the site's own sitemaps list. A sitemap that is missing or broken is passed over: links still find the pages. */
async function sitemapPages(go: Fetcher, start: URL, robotsText: string | null): Promise<string[]> {
  const queue = sitemapsFor(start, robotsText);
  const asked = new Set<string>();
  const found: string[] = [];
  while (queue.length && asked.size < MAX_SITEMAPS) {
    const next = queue.shift()!;
    let url: URL;
    try {
      url = new URL(next, start);
    } catch {
      continue;
    }
    if (asked.has(url.toString()) || !sameSite(start.hostname, url.hostname)) continue;
    asked.add(url.toString());
    const file = await fetchPage(go, start.hostname, url, "file");
    if (!file.ok) continue;
    const { urls, childSitemaps } = parseSitemap(file.html);
    found.push(...urls.map((row) => row.loc));
    // An index leads with its own sitemaps, before the usual places are guessed at.
    queue.unshift(...childSitemaps);
  }
  return found;
}

export async function readSite(go: Fetcher, from: { start: string; within: string }, onRead: (rows: ReadRow[], known: number) => Promise<boolean>): Promise<SiteRead> {
  const began = Date.now();
  const given = new URL(from.start);
  const home = await frontPage(go, given);
  if (!home.ok) {
    await onRead([{ url: from.start, title: "Home page", ok: false, note: home.note }], 1);
    return { ok: false, stopped: false, note: home.note };
  }
  // The address the site itself settled on ("www.", http): every other page is asked for the same way.
  const start = new URL(home.url);
  const pages: Page[] = [readPage(home.url, home.html)];
  if (!(await onRead([{ url: home.url, title: pages[0].title || "Home page", ok: true }], 1))) return { ok: false, stopped: true };

  const robotsFile = await fetchPage(go, start.hostname, new URL("/robots.txt", start), "file");
  const robotsText = robotsFile.ok ? robotsFile.html : null;
  const frontier = new Frontier(start, robotsText ? parseRobotsTxt(robotsText) : [], from.within);
  frontier.saw(given);
  frontier.saw(start);
  frontier.add(pages[0].links, start);
  frontier.add(await sitemapPages(go, start, robotsText));

  let asked = 1;
  while (frontier.left > 0 && asked < MAX_PAGES && Date.now() - began < READ_BUDGET_MS) {
    const batch = frontier.take(Math.min(AT_ONCE, MAX_PAGES - asked));
    asked += batch.length;
    const results = await Promise.all(batch.map(async (url) => ({ url, result: await fetchPage(go, start.hostname, url) })));
    const rows: ReadRow[] = [];
    for (const { url, result } of results) {
      if (!result.ok) {
        // A link that leaves the site (a booking app, a sign-in) was never one of its pages.
        if (result.elsewhere) {
          asked -= 1;
          continue;
        }
        rows.push({ url: url.toString(), title: url.pathname, ok: false, note: result.note });
        continue;
      }
      const landed = new URL(result.url);
      // It redirected to a page already read (an old address for a new one): one page, counted once.
      if (pageKey(landed) !== pageKey(url) && !frontier.saw(landed)) {
        asked -= 1;
        continue;
      }
      const page = readPage(result.url, result.html);
      pages.push(page);
      frontier.add(page.links, landed);
      rows.push({ url: result.url, title: page.title || landed.pathname, ok: true });
    }
    if (!(await onRead(rows, asked + frontier.left))) return { ok: false, stopped: true };
  }
  return { ok: true, host: start.hostname, pages, left: { limit: frontier.left, robots: frontier.refusedCount } };
}
