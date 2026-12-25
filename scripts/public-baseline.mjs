#!/usr/bin/env node
/**
 * The public-host baseline (docs/website/03-cloudflare-rollout.md, "Baseline"). Safe GET requests to known public
 * addresses only: no cookies, no credentials, no form posts, no customer tokens, at most five redirects, each followed
 * only on Selestial's own https hosts. It records what a visitor or a crawler receives on each host role, so the same
 * run before and after a change (Turnstile, a proxy, a DNS move) shows exactly what changed.
 *
 *   node --no-warnings scripts/public-baseline.mjs                # text report, exit 1 when an expectation fails
 *   node --no-warnings scripts/public-baseline.mjs --json > base.json
 *   BASELINE_ORIGIN=https://preview.example.vercel.app node --no-warnings scripts/public-baseline.mjs --preview
 *
 * Per address: status, the redirect chain, the final address, content type, canonical link, robots directives (header
 * and meta), whether the final address is in the sitemap, whether the response is a bot challenge instead of the page,
 * which edge answered (Vercel and/or Cloudflare headers, as observed), and a short check that the expected words are
 * in the HTML itself. robots.txt on each host is read the way a crawler reads it (convex/lib/searchVisibility/robots.ts)
 * for each named crawler. A simulated crawler is a policy check only: nothing here sends a crawler's user agent, and
 * nothing in the app trusts one.
 *
 * Private routes are never fetched with anything real: the only private addresses here are synthetic (/c/offer/x,
 * /app/approvals) and must answer with a redirect to sign-in, a 404, or noindex. A host that this machine's network
 * can't reach is reported as "not reached", never as passing.
 */
import { CRAWLERS } from "../convex/lib/searchVisibility/crawlers.ts";
import { allowsPath, parseRobotsTxt } from "../convex/lib/searchVisibility/robots.ts";

const NOINDEX = /noindex/i;
const MAX_HOPS = 5;
const TIMEOUT_MS = 15_000;
const MAX_BODY = 1_500_000;

/** Selestial's production origins (docs/foundation/02-hosts.md). Each run may override them with BASELINE_ORIGINS (JSON). */
export const PRODUCTION_ORIGINS = {
  public: "https://www.selestial.io",
  apex: "https://selestial.io",
  founding: "https://access.selestial.io",
  docs: "https://docs.selestial.io",
  partners: "https://partners.selestial.io",
  app: "https://app.selestial.io",
  link: "https://link.selestial.io",
  admin: "https://admin.selestial.io",
  hq: "https://hq.selestial.io",
  status: "https://status.selestial.io",
};

/**
 * What each address should do. `expect`:
 *   page       200 HTML, indexable, `contains` in the HTML, no challenge
 *   campaign   200 HTML, kept out of search (noindex) but readable, no challenge
 *   redirect   a redirect whose first hop goes to `to` (an origin + path prefix)
 *   private    never served to an anonymous visitor as indexable: a redirect to sign-in, 404, or noindex
 *   robots     200 text/plain
 *   sitemap    200 XML
 *   closed     robots.txt that says "Disallow: /" to everyone
 * `inSitemap` true: the final address must be listed in the sitemap.
 */
export function targetsFor(o) {
  const t = [];
  const add = (role, url, expect, extra = {}) => t.push({ role, url, expect, ...extra });
  if (o.public) {
    add("public", `${o.public}/`, "page", { contains: "Selestial", inSitemap: true });
    add("public", `${o.public}/pricing`, "page", { contains: "Pricing", inSitemap: true });
    add("public", `${o.public}/agents`, "page", { contains: "agent", inSitemap: true });
    add("public", `${o.public}/agents/dispatch`, "page", { contains: "Dispatch", inSitemap: true });
    add("public", `${o.public}/book-a-call`, "page", { contains: "call", inSitemap: true });
    add("public", `${o.public}/waitlist/expand`, "campaign", { contains: "Waitlist" });
    add("public", `${o.public}/robots.txt`, "robots");
    add("public", `${o.public}/sitemap.xml`, "sitemap");
    add("public", `${o.public}/llms.txt`, "robots");
    // Synthetic private addresses: a made-up cleaner link and the workspace. Nothing real is sent.
    add("public", `${o.public}/app/approvals`, "private");
    add("public", `${o.public}/c/offer/baseline-synthetic`, "private");
  }
  if (o.apex) add("apex", `${o.apex}/`, "redirect", { to: o.public ? `${o.public}/` : undefined });
  if (o.founding) {
    add("founding", `${o.founding}/`, "campaign", { contains: "Selestial" });
    add("founding", `${o.founding}/book-a-call`, "campaign", { contains: "call" });
    add("founding", `${o.founding}/recruiter`, "campaign", { contains: "Recruiter" });
    add("founding", `${o.founding}/founding`, "page", { contains: "Founding", inSitemap: true });
    add("founding", `${o.founding}/robots.txt`, "robots");
  }
  if (o.docs) {
    add("docs", `${o.docs}/`, "redirect", { to: `${o.docs}/using-selestial` });
    add("docs", `${o.docs}/using-selestial`, "page", { contains: "Selestial", inSitemap: true });
    add("docs", `${o.docs}/developers`, "page", { contains: "Developers", inSitemap: true });
    add("docs", `${o.docs}/robots.txt`, "robots");
  }
  if (o.partners) {
    add("partners", `${o.partners}/`, "page", { contains: "Partners", inSitemap: true });
    add("partners", `${o.partners}/dashboard`, "private");
    add("partners", `${o.partners}/robots.txt`, "robots");
  }
  if (o.app) {
    add("app", `${o.app}/`, "redirect", { to: `${o.app}/app` });
    add("app", `${o.app}/app`, "private");
    add("app", `${o.app}/robots.txt`, "closed");
  }
  if (o.link) {
    add("link", `${o.link}/c/offer/baseline-synthetic`, "private");
    add("link", `${o.link}/robots.txt`, "closed");
  }
  if (o.admin) {
    add("admin", `${o.admin}/`, "private");
    add("admin", `${o.admin}/robots.txt`, "closed");
  }
  if (o.hq) {
    add("hq", `${o.hq}/`, "private");
    add("hq", `${o.hq}/robots.txt`, "closed");
  }
  if (o.status) add("status", `${o.status}/`, "private");
  return t;
}

/** A preview (or any single origin, BASELINE_ORIGIN): every page is a copy of the site and must not be indexable. */
export function previewTargets(origin) {
  return [
    { role: "preview", url: `${origin}/`, expect: "private" },
    { role: "preview", url: `${origin}/pricing`, expect: "private" },
    { role: "preview", url: `${origin}/robots.txt`, expect: "closed" },
    { role: "preview", url: `${origin}/app/approvals`, expect: "private" },
  ];
}

const sameSelestialSite = (url, allowed) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && allowed.some((origin) => new URL(origin).hostname === u.hostname);
  } catch {
    return false;
  }
};

const attrOf = (tag, name) => {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"|${name}\\s*=\\s*'([^']*)'`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? "").replace(/&amp;/g, "&") : null;
};

/** What the HTML itself says: title, canonical, meta robots, and the readable text. */
export function readHtml(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  let canonical = null;
  let metaRobots = null;
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) if (attrOf(tag, "rel")?.toLowerCase() === "canonical") canonical = attrOf(tag, "href");
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) if (attrOf(tag, "name")?.toLowerCase() === "robots") metaRobots = attrOf(tag, "content");
  const text = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return { title, canonical, metaRobots, text };
}

/**
 * A bot challenge or block page served instead of the content. Cloudflare marks its own challenge responses with
 * `cf-mitigated: challenge`; Vercel's own challenge carries `x-vercel-mitigated`. The body markers catch a challenge
 * page served without the header.
 */
export function looksLikeChallenge(headers, body = "") {
  if (/challenge/i.test(headers["cf-mitigated"] ?? "")) return "cloudflare";
  if (/challenge|deny/i.test(headers["x-vercel-mitigated"] ?? "")) return "vercel";
  if (/<title>\s*Just a moment\.\.\.\s*<\/title>|\/cdn-cgi\/challenge-platform\/|cf-chl-/i.test(body)) return "cloudflare";
  if (/Vercel Security Checkpoint/i.test(body)) return "vercel";
  return null;
}

/** Which edge answered, as observed in the response headers. Observation only: it doesn't prove where DNS is hosted. */
export function edgeOf(headers) {
  const vercel = Boolean(headers["x-vercel-id"]) || /vercel/i.test(headers.server ?? "");
  const cloudflare = Boolean(headers["cf-ray"]) || /cloudflare/i.test(headers.server ?? "");
  return vercel && cloudflare ? "cloudflare+vercel" : vercel ? "vercel" : cloudflare ? "cloudflare" : "unknown";
}

const pick = (headers) => {
  const out = {};
  for (const name of ["content-type", "location", "x-robots-tag", "cache-control", "server", "x-vercel-id", "cf-ray", "cf-mitigated", "x-vercel-mitigated", "x-vercel-cache", "cf-cache-status"]) {
    const value = headers.get(name);
    if (value !== null) out[name] = value;
  }
  return out;
};

/** One address: GET, following redirects only on Selestial's own hosts. */
export async function capture(target, { fetchImpl = fetch, allowedOrigins = [] } = {}) {
  const chain = [];
  let url = target.url;
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    let response;
    try {
      response = await fetchImpl(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "text/html,application/xml,text/plain;q=0.9,*/*;q=0.5", "user-agent": "SelestialBaseline/1.0" } });
    } catch (error) {
      return { ...target, reached: false, error: error?.name === "TimeoutError" ? "timed out" : "not reached", chain };
    }
    const headers = pick(response.headers);
    chain.push({ url, status: response.status, location: headers.location ?? null });
    if (response.status >= 300 && response.status < 400 && headers.location) {
      const next = new URL(headers.location, url).href;
      if (!sameSelestialSite(next, allowedOrigins)) return { ...target, reached: true, chain, finalUrl: next, status: response.status, headers, offSite: true };
      url = next;
      continue;
    }
    const body = response.status < 500 ? (await response.text()).slice(0, MAX_BODY) : "";
    return { ...target, reached: true, chain, finalUrl: url, status: response.status, headers, body };
  }
  return { ...target, reached: true, chain, finalUrl: url, status: 0, headers: {}, loop: true };
}

/** Judges one captured address against its expectation. Returns the facts kept in the report and any problems. */
export function judge(result, { sitemapUrls = null } = {}) {
  const facts = { role: result.role, url: result.url, expect: result.expect };
  if (!result.reached) return { ...facts, reached: false, problems: [`not reached from this machine (${result.error}): pending, not passing`] };
  const headers = result.headers ?? {};
  const html = result.body && /html/i.test(headers["content-type"] ?? "") ? readHtml(result.body) : null;
  const challenge = looksLikeChallenge(headers, result.body ?? "");
  const noindex = NOINDEX.test(headers["x-robots-tag"] ?? "") || NOINDEX.test(html?.metaRobots ?? "");
  Object.assign(facts, {
    reached: true,
    status: result.status,
    chain: result.chain.map((hop) => `${hop.status} ${hop.url}`),
    finalUrl: result.finalUrl,
    contentType: headers["content-type"] ?? null,
    canonical: html?.canonical ?? null,
    robots: [headers["x-robots-tag"], html?.metaRobots].filter(Boolean).join(" | ") || null,
    noindex,
    challenge,
    edge: edgeOf(headers),
    cache: headers["x-vercel-cache"] ?? headers["cf-cache-status"] ?? null,
    inSitemap: sitemapUrls ? sitemapUrls.has(result.finalUrl) : null,
  });
  const problems = [];
  if (result.loop) problems.push(`more than ${MAX_HOPS} redirects`);
  if (challenge) problems.push(`served a ${challenge} bot challenge instead of the page`);
  const first = result.chain[0];
  switch (result.expect) {
    case "page":
    case "campaign":
      if (result.status !== 200) problems.push(`answered ${result.status}, not 200`);
      if (result.chain.length > 1) problems.push(`redirected: ${facts.chain.join(" -> ")}`);
      if (result.expect === "page" && noindex) problems.push("marked noindex");
      if (result.expect === "page" && html && html.canonical && html.canonical.replace(/\/$/, "") !== result.finalUrl.replace(/\/$/, "")) problems.push(`canonical points elsewhere: ${html.canonical}`);
      if (result.expect === "page" && html && !html.canonical) problems.push("no canonical link");
      if (result.contains && !(html?.text ?? "").toLowerCase().includes(result.contains.toLowerCase())) problems.push(`"${result.contains}" isn't in the HTML text`);
      if (html && html.text.length < 200) problems.push(`only ${html.text.length} characters of text in the HTML`);
      if (result.inSitemap && sitemapUrls && !sitemapUrls.has(result.finalUrl)) problems.push("not listed in the sitemap");
      break;
    case "redirect":
      if (!(first.status >= 300 && first.status < 400)) problems.push(`answered ${first.status}, not a redirect`);
      else if (result.to && !new URL(first.location, result.url).href.startsWith(result.to)) problems.push(`redirects to ${first.location}, not ${result.to}`);
      break;
    case "private": {
      const toSignIn = first.status >= 300 && first.status < 400 && /\/(login|sign-in|signup)\b|[?&]next=/.test(first.location ?? "");
      const ok = toSignIn || result.status === 404 || result.status === 401 || result.status === 403 || noindex;
      if (!ok) problems.push(`answered ${result.status} without noindex or a sign-in redirect`);
      if (result.status === 200 && !/no-store|private/i.test(headers["cache-control"] ?? "") && !/^\/?$/.test(new URL(result.finalUrl).pathname)) problems.push("a private page without private or no-store caching");
      if (sitemapUrls?.has(result.finalUrl)) problems.push("listed in the sitemap");
      break;
    }
    case "robots":
    case "closed":
      if (result.status !== 200) problems.push(`answered ${result.status}, not 200`);
      else if (!/text\/plain/i.test(headers["content-type"] ?? "")) problems.push(`is ${headers["content-type"]}, not text/plain`);
      if (result.expect === "closed" && result.status === 200 && !allowsNothing(result.body ?? "")) problems.push("doesn't close the host to crawlers");
      break;
    case "sitemap":
      if (result.status !== 200) problems.push(`answered ${result.status}, not 200`);
      else if (!/xml/i.test(headers["content-type"] ?? "")) problems.push(`is ${headers["content-type"]}, not XML`);
      break;
  }
  return { ...facts, problems };
}

/** A robots.txt that tells every crawler, named or not, to stay out of "/". */
export function allowsNothing(text) {
  const groups = parseRobotsTxt(text);
  return ["*", ...CRAWLERS.map((c) => c.token)].every((token) => !allowsPath(groups, token, "/"));
}

const PUBLIC_SAMPLES = ["/", "/pricing", "/agents/dispatch", "/using-selestial", "/founding"];
const PRIVATE_SAMPLES = ["/app/approvals", "/c/offer/x", "/login", "/staff/operations", "/sales/contacts", "/b/x/y", "/apply/x/y", "/api/founding/status"];

/** What one host's robots.txt tells each named crawler (and "*"), read as RFC 9309 reads it. */
export function robotsPolicy(text) {
  const groups = parseRobotsTxt(text);
  return [{ token: "*", purpose: "default" }, ...CRAWLERS].map((crawler) => ({
    token: crawler.token,
    purpose: crawler.purpose,
    readsPublic: PUBLIC_SAMPLES.filter((path) => allowsPath(groups, crawler.token, path)).length,
    publicSamples: PUBLIC_SAMPLES.length,
    keptFromPrivate: PRIVATE_SAMPLES.every((path) => !allowsPath(groups, crawler.token, path)),
  }));
}

export function sitemapLocs(xml) {
  return new Set([...(xml ?? "").matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&").trim()));
}

export async function run({ origins = PRODUCTION_ORIGINS, preview = null, fetchImpl = fetch } = {}) {
  const targets = preview ? previewTargets(preview) : targetsFor(origins);
  const allowedOrigins = preview ? [preview] : Object.values(origins).filter(Boolean);
  const captured = [];
  for (const target of targets) captured.push(await capture(target, { fetchImpl, allowedOrigins }));
  const sitemap = captured.find((c) => c.expect === "sitemap" && c.status === 200);
  const sitemapUrls = sitemap ? sitemapLocs(sitemap.body) : null;
  const results = captured.map((c) => judge(c, { sitemapUrls }));
  const robots = captured
    .filter((c) => (c.expect === "robots" || c.expect === "closed") && c.url.endsWith("/robots.txt") && c.status === 200)
    .map((c) => ({ host: new URL(c.url).host, crawlers: robotsPolicy(c.body ?? "") }));
  return { at: new Date().toISOString(), results, robots, sitemapSize: sitemapUrls?.size ?? null };
}

function print(report) {
  for (const r of report.results) {
    const mark = !r.reached ? "PEND" : r.problems.length ? "FAIL" : "ok  ";
    const summary = r.reached ? `${r.status} ${r.edge}${r.noindex ? " noindex" : ""}${r.challenge ? " CHALLENGE" : ""}${r.finalUrl !== r.url ? ` -> ${r.finalUrl}` : ""}` : "";
    console.log(`${mark} [${r.role}] ${r.url} ${summary}${r.problems.length ? `\n       ${r.problems.join("\n       ")}` : ""}`);
  }
  for (const host of report.robots) {
    const open = host.crawlers.filter((c) => c.readsPublic === c.publicSamples).map((c) => c.token);
    const leaky = host.crawlers.filter((c) => !c.keptFromPrivate).map((c) => c.token);
    console.log(`robots ${host.host}: reads public pages: ${open.join(", ") || "none"}${leaky.length ? `; NOT kept from private paths: ${leaky.join(", ")}` : "; every crawler kept from private paths"}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = new Set(process.argv.slice(2));
  const preview = args.has("--preview") ? process.env.BASELINE_ORIGIN?.replace(/\/+$/, "") : null;
  if (args.has("--preview") && !preview) {
    console.error("--preview needs BASELINE_ORIGIN=https://<preview address>");
    process.exit(2);
  }
  const origins = process.env.BASELINE_ORIGINS ? JSON.parse(process.env.BASELINE_ORIGINS) : PRODUCTION_ORIGINS;
  const report = await run({ origins, preview });
  if (args.has("--json")) console.log(JSON.stringify(report, null, 2));
  else print(report);
  const failed = report.results.some((r) => r.reached && r.problems.length);
  process.exit(failed ? 1 : 0);
}
