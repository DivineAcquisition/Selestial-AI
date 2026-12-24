import { describe, expect, it } from "vitest";

import { robotsFor } from "../src/lib/seo/crawlers";
import { allowsNothing, capture, edgeOf, judge, looksLikeChallenge, PRODUCTION_ORIGINS, readHtml, robotsPolicy, run, targetsFor } from "./public-baseline.mjs";

/** robots.txt text from the app's own rules, the way Next.js writes it. */
function robotsText(robots) {
  const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
  const lines = [];
  for (const rule of rules) {
    for (const agent of [rule.userAgent].flat()) lines.push(`User-Agent: ${agent}`);
    for (const allow of [rule.allow ?? []].flat()) lines.push(`Allow: ${allow}`);
    for (const disallow of [rule.disallow ?? []].flat()) lines.push(`Disallow: ${disallow}`);
    lines.push("");
  }
  return lines.join("\n");
}

const PROD = { VERCEL_ENV: "production", NEXT_PUBLIC_SITE_ORIGIN: "https://www.selestial.io", APP_ORIGIN: "https://app.selestial.io", LINK_ORIGIN: "https://link.selestial.io", FOUNDING_ORIGIN: "https://access.selestial.io", DOCS_ORIGIN: "https://docs.selestial.io", PARTNERS_ORIGIN: "https://partners.selestial.io" };

const page = (body, headers = {}, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const html = (title, canonical, text, robots = "index, follow") => `<html><head><title>${title}</title><meta name="robots" content="${robots}"><link rel="canonical" href="${canonical}"></head><body><h1>${title}</h1><p>${text}</p></body></html>`;

describe("the public baseline", () => {
  it("reads the HTML a crawler receives", () => {
    const read = readHtml(html("Pricing", "https://www.selestial.io/pricing", "Plans for cleaning companies"));
    expect(read).toMatchObject({ title: "Pricing", canonical: "https://www.selestial.io/pricing", metaRobots: "index, follow" });
    expect(read.text).toContain("Plans for cleaning companies");
  });

  it("recognises a bot challenge served instead of the page, by header or body", () => {
    expect(looksLikeChallenge({ "cf-mitigated": "challenge" })).toBe("cloudflare");
    expect(looksLikeChallenge({}, "<html><head><title>Just a moment...</title></head></html>")).toBe("cloudflare");
    expect(looksLikeChallenge({}, '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script>')).toBe("cloudflare");
    expect(looksLikeChallenge({ "x-vercel-mitigated": "challenge" })).toBe("vercel");
    expect(looksLikeChallenge({}, html("Selestial", "https://www.selestial.io", "The AI team"))).toBeNull();
  });

  it("reports which edge answered, as observed", () => {
    expect(edgeOf({ "x-vercel-id": "iad1::abc", server: "Vercel" })).toBe("vercel");
    expect(edgeOf({ "cf-ray": "8abc-IAD", server: "cloudflare", "x-vercel-id": "iad1::abc" })).toBe("cloudflare+vercel");
    expect(edgeOf({})).toBe("unknown");
  });

  it("covers every configured host role, with synthetic private addresses only", () => {
    const targets = targetsFor(PRODUCTION_ORIGINS);
    expect(new Set(targets.map((t) => t.role))).toEqual(new Set(["public", "apex", "founding", "docs", "partners", "app", "link", "admin", "hq", "status"]));
    // No real token, invitation, invoice or checkout address is ever in the baseline.
    for (const t of targets.filter((t) => t.expect === "private")) expect(t.url).not.toMatch(/token=|\/invite\/|\/c\/pay\/|checkout|session_id/);
  });

  it("never follows a redirect off Selestial's hosts, and sends no credentials", async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, init });
      return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
    };
    const result = await capture({ role: "public", url: "https://www.selestial.io/", expect: "page" }, { fetchImpl, allowedOrigins: ["https://www.selestial.io"] });
    expect(seen).toHaveLength(1);
    expect(seen[0].init).toMatchObject({ redirect: "manual", credentials: "omit" });
    expect(seen[0].init.headers.cookie).toBeUndefined();
    expect(result.offSite).toBe(true);
  });

  it("fails a public page that is challenged, redirected, noindex or missing its words", () => {
    const base = { role: "public", url: "https://www.selestial.io/pricing", expect: "page", contains: "Pricing", reached: true, finalUrl: "https://www.selestial.io/pricing", chain: [{ url: "https://www.selestial.io/pricing", status: 200, location: null }] };
    const good = judge({ ...base, status: 200, headers: { "content-type": "text/html" }, body: html("Pricing", "https://www.selestial.io/pricing", "x".repeat(300)) });
    expect(good.problems).toEqual([]);
    const challenged = judge({ ...base, status: 403, headers: { "content-type": "text/html", "cf-mitigated": "challenge" }, body: "<title>Just a moment...</title>" });
    expect(challenged.problems.join(" ")).toMatch(/challenge/);
    const hidden = judge({ ...base, status: 200, headers: { "content-type": "text/html", "x-robots-tag": "noindex" }, body: html("Pricing", "https://www.selestial.io/pricing", "x".repeat(300)) });
    expect(hidden.problems).toContain("marked noindex");
    const empty = judge({ ...base, status: 200, headers: { "content-type": "text/html" }, body: html("Other", "https://www.selestial.io/other", "Loading") });
    expect(empty.problems.join(" ")).toMatch(/canonical points elsewhere|isn't in the HTML|characters of text/);
  });

  it("an unreachable host is pending, never passing", () => {
    const pending = judge({ role: "admin", url: "https://admin.selestial.io/", expect: "private", reached: false, error: "not reached", chain: [] });
    expect(pending.reached).toBe(false);
    expect(pending.problems[0]).toMatch(/pending, not passing/);
  });

  it("accepts a private address only behind sign-in, 404 or noindex", () => {
    const at = (status, headers, location = null) => judge({ role: "public", url: "https://www.selestial.io/app/approvals", expect: "private", reached: true, status, headers, finalUrl: "https://www.selestial.io/app/approvals", chain: [{ url: "https://www.selestial.io/app/approvals", status, location }], body: "" });
    expect(at(307, { location: "/login?next=%2Fapp" }, "/login?next=%2Fapp").problems).toEqual([]);
    expect(at(404, { "content-type": "text/plain" }).problems).toEqual([]);
    expect(at(200, { "content-type": "text/html", "x-robots-tag": "noindex, nofollow", "cache-control": "private, no-store" }).problems).toEqual([]);
    expect(at(200, { "content-type": "text/html" }).problems.length).toBeGreaterThan(0);
  });

  it("reads the app's own robots.txt as crawlers do: search and fetches open, training out, private closed", () => {
    const text = robotsText(robotsFor({ host: "www.selestial.io", env: PROD }));
    const policy = Object.fromEntries(robotsPolicy(text).map((c) => [c.token, c]));
    for (const token of ["Googlebot", "Bingbot", "OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"]) {
      expect(policy[token].readsPublic).toBe(policy[token].publicSamples);
      expect(policy[token].keptFromPrivate).toBe(true);
    }
    for (const token of ["GPTBot", "ClaudeBot", "CCBot", "Google-Extended"]) expect(policy[token].readsPublic).toBe(0);
    // AI_TRAINING_CRAWLERS=allow is preserved: training gets the search rules, private paths stay closed.
    const allowed = Object.fromEntries(robotsPolicy(robotsText(robotsFor({ host: "www.selestial.io", env: { ...PROD, AI_TRAINING_CRAWLERS: "allow" } }))).map((c) => [c.token, c]));
    expect(allowed.GPTBot.readsPublic).toBe(allowed.GPTBot.publicSamples);
    expect(allowed.GPTBot.keptFromPrivate).toBe(true);
    // The workspace host is closed to everyone.
    expect(allowsNothing(robotsText(robotsFor({ host: "app.selestial.io", env: PROD })))).toBe(true);
  });

  it("runs end to end over a fake site and checks sitemap membership", async () => {
    const origins = { public: "https://www.selestial.io" };
    const sitemap = `<urlset><url><loc>https://www.selestial.io/</loc></url><url><loc>https://www.selestial.io/pricing</loc></url><url><loc>https://www.selestial.io/agents</loc></url><url><loc>https://www.selestial.io/agents/dispatch</loc></url><url><loc>https://www.selestial.io/book-a-call</loc></url></urlset>`;
    const words = { "/": "Selestial", "/pricing": "Pricing", "/agents": "agent", "/agents/dispatch": "Dispatch", "/book-a-call": "call", "/waitlist/expand": "Waitlist" };
    const fetchImpl = async (url) => {
      const path = new URL(url).pathname;
      if (path === "/robots.txt" || path === "/llms.txt") return new Response(path === "/robots.txt" ? robotsText(robotsFor({ host: "www.selestial.io", env: PROD })) : "# Selestial", { headers: { "content-type": "text/plain" } });
      if (path === "/sitemap.xml") return new Response(sitemap, { headers: { "content-type": "application/xml" } });
      if (path.startsWith("/app")) return new Response(null, { status: 307, headers: { location: "https://www.selestial.io/login?next=%2Fapp" } });
      if (path === "/login") return page(html("Sign in", "", "Sign in", "noindex, nofollow"), { "x-robots-tag": "noindex, nofollow", "cache-control": "private, no-store" });
      if (path.startsWith("/c/")) return page("<title>Link</title>", { "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" });
      return page(html(words[path] ?? "x", `https://www.selestial.io${path === "/" ? "" : path}`, `${words[path]} ${"text ".repeat(80)}`));
    };
    const report = await run({ origins, fetchImpl });
    const failures = report.results.filter((r) => r.problems.length);
    expect(failures).toEqual([]);
    expect(report.sitemapSize).toBe(5);
  });
});
