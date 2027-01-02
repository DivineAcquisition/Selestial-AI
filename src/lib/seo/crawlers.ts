/**
 * Which crawlers may read what, in one place (docs/website/02-search-visibility.md). src/app/robots.ts serves it,
 * the staff console shows it, and the tests read it with the same matcher a crawler uses.
 *
 * Three kinds of crawler, each a separate decision:
 *   search       builds a search index, classic or AI (Google Search and AI Overviews, Bing and Copilot, ChatGPT search,
 *                Claude, Perplexity, DuckDuckGo, Apple). Allowed on public pages.
 *   user_fetch   fetches one page because a person asked an assistant to. Allowed on public pages. Some operators say
 *                robots.txt may not apply to these, so the private pages are protected by sign-in, tokens and noindex,
 *                never by this file.
 *   training     collects pages to train models. A business decision kept apart from search: AI_TRAINING_CRAWLERS=allow
 *                gives them the search crawlers' rules; anything else (the default) asks them to stay out entirely.
 *                Google-Extended and Applebot-Extended are tokens only: blocking them changes nothing in Google Search,
 *                AI Overviews or Apple's search.
 *
 * robots.txt is a request, not a lock. Every private page is also behind sign-in or a signed link, and sends
 * `X-Robots-Tag: noindex` (src/proxy.ts, next.config.ts). Nothing here lets a request past any of that because of
 * the user agent it claims: nothing in the app trusts a user agent.
 *
 * Tokens and behaviour were checked against each operator's own documentation on December 14, 2026 (the list and
 * links are in the doc above). Re-check them when an operator announces a change.
 */
import type { MetadataRoute } from "next";

import { CRAWLERS, type CrawlerPurpose } from "../../../convex/lib/searchVisibility/crawlers";
import { allowsPath, type RobotsGroup } from "../../../convex/lib/searchVisibility/robots";
import { hostMap, indexable, publicOrigin, roleOfHost, type HostMap } from "../hosts";

export { CRAWLERS, type Crawler, type CrawlerPurpose } from "../../../convex/lib/searchVisibility/crawlers";

export type TrainingPolicy = "allow" | "disallow";

/** AI_TRAINING_CRAWLERS=allow lets training crawlers read what search crawlers read. Anything else keeps them out. */
export function trainingPolicy(env: Record<string, string | undefined>): TrainingPolicy {
  return env.AI_TRAINING_CRAWLERS?.trim().toLowerCase() === "allow" ? "allow" : "disallow";
}

/**
 * Paths no crawler is asked to read on any host. Written so a rule can't catch a public page by prefix: robots.txt
 * matching is by prefix, so "/c" would also block /changelog and /cookies, and "/p" /pricing. Where the bare path
 * is a page too, "$" (end of address, supported by Google, Bing and the AI crawlers above) covers it exactly, and
 * "?" (a literal question mark) covers it with a query string.
 */
export const PRIVATE_PATHS: readonly string[] = [
  // The signed-in workspace, My Work, the staff console and HQ.
  "/app$",
  "/app?",
  "/app/",
  "/work$",
  "/work?",
  "/work/",
  "/staff$",
  "/staff?",
  "/staff/",
  "/sales$",
  "/sales?",
  "/sales/",
  "/releases$",
  "/releases?",
  "/releases/",
  // Sign-in, account creation, password reset and invitations.
  "/login",
  "/signup",
  "/sign-in",
  "/sign-up",
  "/auth/",
  "/forgot-password",
  "/reset-password",
  "/invite",
  // Link pages: cleaner and customer links, booking, notices, Growth and Prospector unsubscribes, applications, and
  // partner referral redirects. Each one is a credential or a company's own page, not Selestial's.
  "/c/",
  "/b/",
  "/n/",
  "/g/",
  "/p/",
  "/apply/",
  "/r/",
  // Sign-in returns and provider events, the app's own endpoints, and the pre-call confirmation pages.
  "/oauth/",
  "/webhooks/",
  "/api/",
  "/demo$",
  "/demo?",
  "/demo/",
  "/quickbooks/",
  // The Markdown copies' internal address. The public address is the page's own plus ".md".
  "/docs-export/",
];

/**
 * Selestial Partners' signed-in portal, at the root of the partners host (src/lib/hosts.ts partnersAddress). A test
 * keeps this in step with src/app/partners/(portal).
 */
export const PARTNER_PORTAL_PATHS: readonly string[] = ["/application", "/dashboard", "/earnings", "/links", "/onboarding", "/payouts", "/referrals", "/resources", "/settings"];

type Env = Record<string, string | undefined>;

/** A deployment that is not production (Vercel preview or development) is never offered to crawlers. */
export function isProductionDeployment(env: Env): boolean {
  const vercel = env.VERCEL_ENV?.trim();
  return !vercel || vercel === "production";
}

const tokens = (purposes: CrawlerPurpose[]) => CRAWLERS.filter((crawler) => purposes.includes(crawler.purpose)).map((crawler) => crawler.token);

export type RobotsInput = { host: string; env: Env; presenterDemo?: boolean };

/**
 * The robots.txt for one host. Named crawlers get a group of their own, so every named group must carry the private
 * paths itself: a crawler reads only the most specific group that names it and ignores "*".
 */
/**
 * The programs that draw a link's preview when a person shares it in a message or a post. They are not search crawlers:
 * they read one page because somebody sent it. Several obey robots.txt, so "Disallow: /" on the link host left every
 * shared booking link without the company's name and picture there.
 */
export const LINK_PREVIEW_AGENTS: readonly string[] = ["facebookexternalhit", "Facebot", "Twitterbot", "LinkedInBot", "Slackbot-LinkExpanding", "Slackbot", "WhatsApp", "TelegramBot", "Discordbot", "Pinterestbot", "redditbot", "SkypeUriPreview", "Iframely", "Embedly"];

/** On the link host, a preview may read a company's public booking page. Private links there stay closed to everyone. */
const PREVIEW_CLOSED = ["/", "/b/resume", "/b/unsubscribe"];

export function robotsFor({ host, env, presenterDemo = false }: RobotsInput): MetadataRoute.Robots {
  const closed: MetadataRoute.Robots = { rules: { userAgent: "*", disallow: "/" } };
  if (presenterDemo || !isProductionDeployment(env)) return closed;
  const map: HostMap = hostMap(env);
  if (roleOfHost(host, map) === "link") return { rules: [{ userAgent: "*", disallow: "/" }, { userAgent: [...LINK_PREVIEW_AGENTS], allow: "/b/", disallow: [...PREVIEW_CLOSED] }] };
  if (!indexable(host, map)) return closed;
  const disallow = [...PRIVATE_PATHS, ...(roleOfHost(host, map) === "partners" ? PARTNER_PORTAL_PATHS : [])];
  const open = { allow: "/", disallow };
  const training = trainingPolicy(env);
  const rules: MetadataRoute.Robots["rules"] =
    training === "allow"
      ? [{ userAgent: ["*", ...tokens(["search", "user_fetch", "training"])], ...open }]
      : [
          { userAgent: ["*", ...tokens(["search", "user_fetch"])], ...open },
          { userAgent: tokens(["training"]), disallow: "/" },
        ];
  // Every indexable host names the one sitemap. It lists the docs host's pages too, which a host's robots.txt naming
  // the sitemap allows (sitemaps.org, "cross submits").
  const origin = publicOrigin(map);
  return { rules, ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}) };
}

// ── Reading rules the way a crawler does ──────────────────────────────────────────────────────────

const list = (value: string | string[] | undefined) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** The rules as groups, the shape robots.txt itself has once parsed (convex/lib/searchVisibility/robots.ts). */
export function groupsOf(robots: MetadataRoute.Robots): RobotsGroup[] {
  type Rule = { userAgent?: string | string[]; allow?: string | string[]; disallow?: string | string[] };
  const rules: Rule[] = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
  return rules.map((rule) => ({
    agents: list(rule.userAgent ?? "*").map((agent) => agent.toLowerCase()),
    allow: list(rule.allow),
    disallow: list(rule.disallow),
  }));
}

/** Whether a crawler with this product token may fetch the path under these rules, read as RFC 9309 reads it. */
export function robotsAllows(robots: MetadataRoute.Robots, token: string, path: string): boolean {
  return allowsPath(groupsOf(robots), token, path);
}
