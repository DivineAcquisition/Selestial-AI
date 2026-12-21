/**
 * Reading a business's own public website, politely and as data (the brief, sections 7 and 9).
 *
 *  - robots.txt is read first, and a page it disallows for Prospector (or for every robot) is not read.
 *  - Only the home page and at most one contact page are read, through the safe fetcher (lib/web/fetchPublic.ts):
 *    public addresses only, same site, size and time caps.
 *  - What is kept is small and attributed: the page's own title and description, and email addresses the business
 *    publishes on its own domain. Nothing on a page is ever followed as an instruction, and no page text reaches an
 *    email: facts used in outreach come from structured sources (locations, industry), not from copied marketing.
 */
import { fetchPublicPage, publicHost, type Fetcher } from "../web/fetchPublic";

export const USER_AGENT = "SelestialProspector/1.0 (+https://selestial.ai/bots; reads a business's own public site for a cleaning company's outreach)";
const ROBOT_NAMES = ["selestialprospector", "*"];

type Rule = { allow: boolean; path: string };

/** The rules that apply to Prospector (or the reader named): its own group if there is one, otherwise "*". */
export function robotsRules(text: string, names: readonly string[] = ROBOT_NAMES): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/).slice(0, 2000)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [field, ...rest] = line.split(":");
    const key = field!.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      lastWasAgent = false;
      if (key === "disallow" && !value) continue;
      current.rules.push({ allow: key === "allow", path: value });
    } else lastWasAgent = false;
  }
  for (const name of names) {
    const group = groups.find((g) => g.agents.some((agent) => agent === name || (name !== "*" && agent.startsWith(name))));
    if (group) return group.rules;
  }
  return [];
}

/** Longest match wins; Allow wins a tie. `*` and `$` are honored. */
export function robotsAllows(rules: readonly Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) {
    const pattern = new RegExp(`^${rule.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")}`);
    if (!pattern.test(path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

async function robotsFor(go: Fetcher, host: string): Promise<Rule[] | null> {
  try {
    const response = await go(`https://${host}/robots.txt`, { redirect: "follow", headers: { "user-agent": USER_AGENT, accept: "text/plain" }, signal: AbortSignal.timeout(8000) });
    if (response.status === 401 || response.status === 403) return null; // The site refuses robots altogether.
    if (!response.ok) return [];
    const text = (await response.text()).slice(0, 200_000);
    return robotsRules(text);
  } catch {
    return [];
  }
}

const decode = (text: string) =>
  text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

export type SiteRead =
  | { ok: true; url: string; title: string | null; description: string | null; emails: string[]; contactPage: boolean }
  | { ok: false; words: string };

/** Reads what the business publishes about itself on its own site. */
export async function readSite(go: Fetcher, domain: string): Promise<SiteRead> {
  const host = domain.toLowerCase();
  const check = await publicHost(go, host);
  if (!check.ok) return { ok: false, words: check.words };
  const rules = await robotsFor(go, host);
  if (rules === null) return { ok: false, words: "The site refuses automated readers, so it wasn't read." };
  if (!robotsAllows(rules, "/")) return { ok: false, words: "The site's robots.txt asks robots not to read it, so it wasn't read." };
  const home = await fetchPublicPage(go, new URL(`https://${host}/`), { site: host, userAgent: USER_AGENT });
  if (!home.ok) return { ok: false, words: home.note };
  const emails = new Set(publishedEmails(home.html, host));
  // One contact page, if the home page links to one on the same site and robots.txt allows it.
  let contactPage = false;
  const link = /href=["']([^"'#]*contact[^"'#]*)["']/i.exec(home.html)?.[1];
  if (link) {
    try {
      const url = new URL(link, home.url);
      if (url.hostname.replace(/^www\./, "") === host.replace(/^www\./, "") && robotsAllows(rules, url.pathname)) {
        const page = await fetchPublicPage(go, url, { site: host, userAgent: USER_AGENT });
        if (page.ok) {
          contactPage = true;
          for (const email of publishedEmails(page.html, host)) emails.add(email);
        }
      }
    } catch {
      // An unreadable link is skipped.
    }
  }
  const title = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(home.html)?.[1];
  const description = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,400})["']/i.exec(home.html)?.[1] ?? /<meta[^>]+content=["']([^"']{1,400})["'][^>]+name=["']description["']/i.exec(home.html)?.[1];
  return { ok: true, url: home.url, title: title ? decode(title).slice(0, 160) : null, description: description ? decode(description).slice(0, 300) : null, emails: [...emails].slice(0, 5), contactPage };
}

/** Addresses on the business's own domain that the page publishes (a mailto link or plain text). */
export function publishedEmails(html: string, domain: string): string[] {
  const base = domain.replace(/^www\./, "").toLowerCase();
  const out = new Set<string>();
  for (const match of html.matchAll(/([a-z0-9._%+-]{1,64})@([a-z0-9.-]{1,120}\.[a-z]{2,})/gi)) {
    const email = `${match[1]}@${match[2]}`.toLowerCase();
    const host = match[2]!.toLowerCase();
    if (host !== base && !host.endsWith(`.${base}`)) continue;
    if (/^(noreply|no-reply|donotreply|privacy|abuse|postmaster|webmaster|example|test)@/.test(email)) continue;
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/.test(email)) continue;
    out.add(email);
  }
  return [...out];
}
