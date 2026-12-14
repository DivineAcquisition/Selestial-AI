/**
 * The pure parts of search visibility: which visits count as referrals (and which never do), reading a sitemap and a
 * robots.txt, and the page checks the staff audit runs.
 */
import { describe, expect, it } from "vitest";

import { analyzePage, auditableOrigin, crawlerChecks, duplicateTitles, parseSitemap, sameSite } from "./audit";
import { CRAWLERS } from "./crawlers";
import { allowsPath, parseRobotsTxt } from "./robots";
import { landingSection, referralSource, sourceOfCampaign } from "./sources";

const OWN = ["www.selestial.io", "docs.selestial.io"];
const from = (referrer: string | null, utmSource: string | null = null) => referralSource({ referrer, utmSource, ownHosts: OWN });

describe("referral sources", () => {
  it("names assistants and search engines from the referring host", () => {
    expect(from("https://chatgpt.com/")).toBe("chatgpt");
    expect(from("https://www.perplexity.ai/search?q=x")).toBe("perplexity");
    expect(from("https://claude.ai/")).toBe("claude");
    expect(from("https://gemini.google.com/app")).toBe("gemini");
    expect(from("https://copilot.microsoft.com/")).toBe("copilot");
    expect(from("https://www.google.com/")).toBe("google");
    expect(from("https://www.google.co.uk/")).toBe("google");
    expect(from("https://www.bing.com/")).toBe("bing");
    expect(from("https://duckduckgo.com/")).toBe("duckduckgo");
    expect(from("https://search.brave.com/")).toBe("brave");
  });

  it("uses only the utm_source values assistants put on their own links", () => {
    expect(from(null, "chatgpt.com")).toBe("chatgpt");
    expect(from(null, "newsletter")).toBeNull();
    expect(from(null, "google")).toBeNull();
  });

  it("counts nothing it can't tell, Selestial's own hosts, or Google's other products", () => {
    expect(from(null)).toBeNull();
    expect(from("not a url")).toBeNull();
    expect(from("https://www.selestial.io/pricing")).toBeNull();
    expect(from("https://mail.google.com/")).toBeNull();
    expect(from("https://docs.google.com/")).toBeNull();
    expect(from("https://chatgpt.com.evil.example/")).toBeNull();
    expect(from("https://notchatgpt.com/")).toBeNull();
  });

  it("files a visit under a section, never its address", () => {
    expect(landingSection("/")).toBe("home");
    expect(landingSection("/pricing?plan=operate")).toBe("pricing");
    expect(landingSection("/agents/dispatch")).toBe("agents");
    expect(landingSection("/agentsx")).toBe("other");
    expect(landingSection("/using-selestial/setup")).toBe("docs");
    expect(landingSection("/privacy")).toBe("trust");
  });

  it("follows first-touch campaign sources to a referral only when they name one", () => {
    expect(sourceOfCampaign("chatgpt.com")).toBe("chatgpt");
    expect(sourceOfCampaign(undefined)).toBeNull();
    expect(sourceOfCampaign("meta")).toBeNull();
  });
});

describe("robots.txt", () => {
  const groups = parseRobotsTxt(["# comment", "User-agent: *", "Disallow: /c/", "Disallow: /app$", "", "User-agent: GPTBot", "User-agent: CCBot", "Disallow: /", "", "User-agent: Special", "Allow: /c/public", "Disallow: /c/"].join("\n"));

  it("groups consecutive user agents and picks the named group over *", () => {
    expect(groups).toHaveLength(3);
    expect(allowsPath(groups, "GPTBot", "/")).toBe(false);
    expect(allowsPath(groups, "ccbot", "/pricing")).toBe(false);
    expect(allowsPath(groups, "Googlebot", "/pricing")).toBe(true);
  });

  it("matches by prefix, honours $, and lets the longer rule win", () => {
    expect(allowsPath(groups, "Googlebot", "/c/offer")).toBe(false);
    expect(allowsPath(groups, "Googlebot", "/changelog")).toBe(true);
    expect(allowsPath(groups, "Googlebot", "/app")).toBe(false);
    expect(allowsPath(groups, "Googlebot", "/apple-icon.png")).toBe(true);
    expect(allowsPath(groups, "Special", "/c/public/x")).toBe(true);
    expect(allowsPath(groups, "Special", "/c/private")).toBe(false);
  });

  it("allows everything when the file is empty", () => {
    expect(allowsPath(parseRobotsTxt(""), "Googlebot", "/app")).toBe(true);
  });

  it("reports, for each named crawler, whether it reads public pages and is kept from private ones", () => {
    const checks = crawlerChecks(groups, ["/", "/pricing"], ["/c/offer"]);
    expect(checks).toHaveLength(CRAWLERS.length);
    expect(checks.find((check) => check.token === "GPTBot")).toMatchObject({ readsPublic: false, keptFromPrivate: true });
    expect(checks.find((check) => check.token === "OAI-SearchBot")).toMatchObject({ readsPublic: true, keptFromPrivate: true });
  });
});

describe("the audit", () => {
  it("reads a sitemap and a sitemap index", () => {
    const read = parseSitemap(`<urlset><url><loc>https://www.selestial.io/?a=1&amp;b=2</loc><lastmod>2026-12-11</lastmod></url><url><loc>https://www.selestial.io/pricing</loc></url></urlset>`);
    expect(read.urls).toEqual([
      { loc: "https://www.selestial.io/?a=1&b=2", lastmod: "2026-12-11" },
      { loc: "https://www.selestial.io/pricing", lastmod: null },
    ]);
    expect(parseSitemap(`<sitemapindex><sitemap><loc>https://www.selestial.io/s/0.xml</loc></sitemap></sitemapindex>`).childSitemaps).toEqual(["https://www.selestial.io/s/0.xml"]);
  });

  it("starts only from a public https origin, and stays on the site", () => {
    expect(auditableOrigin("https://www.selestial.io")).toBe("https://www.selestial.io");
    expect(auditableOrigin("https://www.selestial.io/")).toBe("https://www.selestial.io");
    for (const bad of ["http://www.selestial.io", "https://localhost", "https://127.0.0.1", "https://x.internal", "https://www.selestial.io:8443", "https://www.selestial.io/app", "nonsense"]) expect(auditableOrigin(bad), bad).toBeNull();
    expect(sameSite("https://www.selestial.io", "https://docs.selestial.io/x")).toBe(true);
    expect(sameSite("https://www.selestial.io", "https://selestial.io.evil.example/")).toBe(false);
  });

  const body = `<p>${"Words a reader can see. ".repeat(30)}</p>`;
  const html = (head: string) => `<html><head>${head}</head><body><h1>Title</h1>${body}</body></html>`;
  const good = `<title>Pricing · Selestial</title><meta name="description" content="Plans."><link rel="canonical" href="https://www.selestial.io/pricing"><script type="application/ld+json">{"@context":"https://schema.org"}</script>`;

  it("passes a complete page", () => {
    const facts = analyzePage({ url: "https://www.selestial.io/pricing", status: 200, contentType: "text/html", html: html(good) });
    expect(facts.issues).toEqual([]);
    expect(facts.structuredData).toBe(1);
  });

  it("names what is missing or wrong", () => {
    const facts = analyzePage({
      url: "https://www.selestial.io/pricing",
      status: 200,
      robotsHeader: "noindex",
      contentType: "text/html",
      html: `<html><head><link rel="canonical" href="https://www.selestial.io/"><script type="application/ld+json">{oops</script></head><body><div id="root"></div></body></html>`,
    });
    const text = facts.issues.join(" | ");
    for (const expected of ["noindex", "No title", "No meta description", "Canonical points elsewhere", "don't parse", "No h1", "may need scripts"]) expect(text).toContain(expected);
  });

  it("reports redirects and errors without reading the page", () => {
    expect(analyzePage({ url: "https://selestial.io/", status: 308, location: "https://www.selestial.io/" }).issues[0]).toMatch(/Redirects \(308\)/);
    expect(analyzePage({ url: "https://www.selestial.io/x", status: 0 }).issues).toEqual(["Did not answer in time."]);
  });

  it("says when a page was served a bot challenge instead of its content", () => {
    const cloudflare = analyzePage({ url: "https://www.selestial.io/pricing", status: 403, cloudflareMitigated: "challenge", contentType: "text/html", html: "<title>Just a moment...</title>" });
    expect(cloudflare.issues.join(" ")).toMatch(/Cloudflare bot challenge/);
    const vercel = analyzePage({ url: "https://www.selestial.io/pricing", status: 429, vercelMitigated: "challenge" });
    expect(vercel.issues.join(" ")).toMatch(/Vercel bot challenge/);
    // A 200 challenge page without the header is still recognised by its body.
    const quiet = analyzePage({ url: "https://www.selestial.io/pricing", status: 200, contentType: "text/html", html: html(`${good}<script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script>`) });
    expect(quiet.issues.join(" ")).toMatch(/challenge/);
    expect(analyzePage({ url: "https://www.selestial.io/pricing", status: 200, contentType: "text/html", html: html(good) }).issues).toEqual([]);
  });

  it("finds titles shared by more than one page", () => {
    const a = analyzePage({ url: "https://www.selestial.io/a", status: 200, html: html(good) });
    const b = analyzePage({ url: "https://www.selestial.io/b", status: 200, html: html(good) });
    expect([...duplicateTitles([a, b])]).toEqual([["Pricing · Selestial", ["https://www.selestial.io/a", "https://www.selestial.io/b"]]]);
  });
});
