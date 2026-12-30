import { readdirSync } from "node:fs";
import path from "node:path";

import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import { describe, expect, it } from "vitest";

import { releaseDefaults } from "../../../convex/lib/docs/catalog";
import { allowsPath, parseRobotsTxt } from "../../../convex/lib/searchVisibility/robots";
import { hostMap } from "../hosts";
import { CRAWLERS, PARTNER_PORTAL_PATHS, PRIVATE_PATHS, robotsAllows, robotsFor, trainingPolicy } from "./crawlers";
import { DOCS_HOMES, PUBLIC_PAGES } from "./public-pages";
import { sitemapEntries } from "./sitemap";

const ENV = {
  NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test",
  APP_ORIGIN: "https://app.example.test",
  LINK_ORIGIN: "https://link.example.test",
  ADMIN_ORIGIN: "https://admin.example.test",
  DOCS_ORIGIN: "https://docs.example.test",
  FOUNDING_ORIGIN: "https://access.example.test",
  PARTNERS_ORIGIN: "https://partners.example.test",
  STATUS_ORIGIN: "https://status.example.test",
  VERCEL_ENV: "production",
};

const tokensFor = (...purposes: string[]) => CRAWLERS.filter((crawler) => purposes.includes(crawler.purpose)).map((crawler) => crawler.token);
const SEARCH = tokensFor("search", "user_fetch");
const TRAINING = tokensFor("training");
const www = robotsFor({ host: "www.example.test", env: ENV });

/** Public addresses crawlers must be able to read, including ones a careless prefix rule would catch. */
const PUBLIC_PATHS = [
  ...PUBLIC_PAGES.map((page) => page.path),
  ...DOCS_HOMES.map((page) => page.path),
  "/llms.txt",
  "/llms-full.txt",
  "/sitemap.xml",
  "/robots.txt",
  "/using-selestial/approvals",
  "/using-selestial/approvals.md",
  "/developers/openapi.json",
  "/apple-icon.png",
  "/opengraph-image",
  "/recruiter",
  "/waitlist/expand",
  "/tutorials/intro.mp4",
];

/** Private addresses, one or more from every private area. */
const PRIVATE_SAMPLES = [
  "/app",
  "/app/approvals",
  "/app?support=abc",
  "/work",
  "/work/today",
  "/staff",
  "/staff/operations",
  "/sales",
  "/sales/contacts",
  "/releases",
  "/releases/settings",
  "/login",
  "/login?next=/app",
  "/signup",
  "/sign-in/factor-one",
  "/sign-up",
  "/auth/verify",
  "/forgot-password",
  "/reset-password",
  "/invite/abc123",
  "/c/offer/abc123",
  "/c/pay/abc123",
  "/c/sign/abc123",
  "/b/acme/home-cleaning",
  "/b/acme/manage/abc123",
  "/n/unsubscribe",
  "/g/unsubscribe",
  "/p/unsubscribe",
  "/apply/acme/cleaner",
  "/r/PARTNER1",
  "/oauth/google/callback",
  "/webhooks/crm",
  "/api/address",
  "/api/founding/status",
  "/demo",
  "/demo?cid=abc12345",
  "/demo/confirmed",
  "/demo/confirmation",
  "/quickbooks/disconnected",
  "/docs-export/product/approvals",
];

describe("the public site's robots.txt", () => {
  it("lets every search engine and AI search crawler read every public page", () => {
    for (const token of [...SEARCH, "SomeNewSearchEngine"]) {
      for (const page of PUBLIC_PATHS) expect(robotsAllows(www, token, page), `${token} ${page}`).toBe(true);
    }
  });

  it("asks every crawler, named or not, to stay out of every private area", () => {
    for (const token of [...SEARCH, ...TRAINING, "SomeNewSearchEngine"]) {
      for (const page of PRIVATE_SAMPLES) expect(robotsAllows(www, token, page), `${token} ${page}`).toBe(false);
    }
  });

  it("repeats the private paths in every group that allows anything, since a named crawler ignores the * group", () => {
    const rules = Array.isArray(www.rules) ? www.rules : [www.rules];
    for (const rule of rules) {
      if (rule.allow === undefined) {
        expect(rule.disallow).toBe("/");
        continue;
      }
      expect(rule.disallow).toEqual(expect.arrayContaining([...PRIVATE_PATHS]));
    }
  });

  it("never writes a rule that catches a public page by prefix", () => {
    // "/c" would block /changelog and /cookies; "/p" /pricing; "/b" /book-a-call; "/r" /recruiter; "/app" /apple-icon.png.
    for (const rule of PRIVATE_PATHS) {
      for (const page of PUBLIC_PATHS) expect(robotsAllows({ rules: { userAgent: "*", disallow: rule } }, "x", page), `${rule} blocks ${page}`).toBe(true);
    }
  });

  it("names the sitemap on the public site", () => {
    expect(www.sitemap).toBe("https://www.example.test/sitemap.xml");
  });
});

describe("training crawlers", () => {
  it("are kept out by default, separately from search", () => {
    expect(trainingPolicy({})).toBe("disallow");
    for (const token of TRAINING) {
      for (const page of PUBLIC_PATHS) expect(robotsAllows(www, token, page), `${token} ${page}`).toBe(false);
    }
    // Search is unaffected.
    expect(robotsAllows(www, "Googlebot", "/pricing")).toBe(true);
    expect(robotsAllows(www, "OAI-SearchBot", "/pricing")).toBe(true);
  });

  it("get the search crawlers' rules when the setting allows them, private areas still excluded", () => {
    const open = robotsFor({ host: "www.example.test", env: { ...ENV, AI_TRAINING_CRAWLERS: "allow" } });
    expect(trainingPolicy({ AI_TRAINING_CRAWLERS: " Allow " })).toBe("allow");
    for (const token of TRAINING) {
      for (const page of PUBLIC_PATHS) expect(robotsAllows(open, token, page), `${token} ${page}`).toBe(true);
      for (const page of PRIVATE_SAMPLES) expect(robotsAllows(open, token, page), `${token} ${page}`).toBe(false);
    }
  });

  it("are a separate list from the search crawlers", () => {
    const search = new Set(SEARCH.map((token) => token.toLowerCase()));
    for (const token of TRAINING) expect(search.has(token.toLowerCase())).toBe(false);
    expect(new Set(CRAWLERS.map((crawler) => crawler.token.toLowerCase())).size).toBe(CRAWLERS.length);
  });
});

describe("hosts and deployments", () => {
  const closed = (robots: ReturnType<typeof robotsFor>) => {
    for (const token of [...SEARCH, ...TRAINING, "x"]) for (const page of ["/", "/pricing", "/using-selestial"]) expect(robotsAllows(robots, token, page)).toBe(false);
  };

  it("closes the workspace, link, staff and unbuilt hosts, and hosts no setting names", () => {
    for (const host of ["app.example.test", "link.example.test", "admin.example.test", "status.example.test", "beta.example.test", "selestial-ai.vercel.app"]) closed(robotsFor({ host, env: ENV }));
  });

  it("closes every preview and development deployment, whatever host it answers on", () => {
    closed(robotsFor({ host: "www.example.test", env: { ...ENV, VERCEL_ENV: "preview" } }));
    closed(robotsFor({ host: "www.example.test", env: { ...ENV, VERCEL_ENV: "development" } }));
    closed(robotsFor({ host: "www.example.test", env: ENV, presenterDemo: true }));
  });

  it("opens the docs and access hosts with the same rules, naming the one sitemap", () => {
    for (const host of ["docs.example.test", "access.example.test"]) {
      const robots = robotsFor({ host, env: ENV });
      expect(robotsAllows(robots, "Claude-SearchBot", "/using-selestial/approvals")).toBe(true);
      expect(robotsAllows(robots, "Claude-SearchBot", "/founding")).toBe(true);
      expect(robotsAllows(robots, "Claude-SearchBot", "/app/approvals")).toBe(false);
      expect(robots.sitemap).toBe("https://www.example.test/sitemap.xml");
    }
  });

  it("keeps the partners portal out on the partners host, and every portal page is listed", () => {
    const portal = readdirSync(path.join(process.cwd(), "src/app/partners/(portal)"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `/${entry.name}`);
    expect([...PARTNER_PORTAL_PATHS].sort()).toEqual(portal.sort());
    const robots = robotsFor({ host: "partners.example.test", env: ENV });
    expect(robotsAllows(robots, "Googlebot", "/")).toBe(true);
    for (const page of PARTNER_PORTAL_PATHS) {
      expect(robotsAllows(robots, "Googlebot", page)).toBe(false);
      expect(robotsAllows(robots, "Googlebot", `${page}/x`)).toBe(false);
    }
  });

  it("before the hosts are set (a fresh deployment), behaves like the public site without a sitemap", () => {
    const robots = robotsFor({ host: "localhost:3000", env: {} });
    expect(robotsAllows(robots, "Googlebot", "/pricing")).toBe(true);
    expect(robotsAllows(robots, "Googlebot", "/app/approvals")).toBe(false);
    expect(robots.sitemap).toBeUndefined();
  });
});

describe("reading robots.txt like a crawler", () => {
  it("takes the longest match, Allow winning a tie, and honours * and $", () => {
    const robots = { rules: [{ userAgent: "*", allow: ["/a/b", "/x"], disallow: ["/a", "/x", "/*.pdf$", "/end$"] }] };
    expect(robotsAllows(robots, "bot", "/a/c")).toBe(false);
    expect(robotsAllows(robots, "bot", "/a/b/c")).toBe(true);
    expect(robotsAllows(robots, "bot", "/x")).toBe(true);
    expect(robotsAllows(robots, "bot", "/files/one.pdf")).toBe(false);
    expect(robotsAllows(robots, "bot", "/files/one.pdf?x")).toBe(true);
    expect(robotsAllows(robots, "bot", "/end")).toBe(false);
    expect(robotsAllows(robots, "bot", "/endless")).toBe(true);
  });

  it("gives a named crawler its own group only, ignoring *", () => {
    const robots = { rules: [{ userAgent: "*", disallow: "/" }, { userAgent: "GoodBot", allow: "/" }] };
    expect(robotsAllows(robots, "goodbot", "/page")).toBe(true);
    expect(robotsAllows(robots, "OtherBot", "/page")).toBe(false);
  });
});

describe("the sitemap", () => {
  const map = hostMap(ENV);
  const entries = sitemapEntries(map, "https://fallback.example.test", releaseDefaults(Date.parse("2026-12-14T00:00:00Z")));
  const robotsOf = (url: string) => robotsFor({ host: new URL(url).host, env: ENV });

  it("lists only addresses crawlers may read, on hosts that are indexed", () => {
    expect(entries.length).toBeGreaterThan(PUBLIC_PAGES.length);
    for (const entry of entries) {
      const url = new URL(entry.url);
      expect(url.protocol).toBe("https:");
      expect(url.search, entry.url).toBe("");
      expect(url.hash).toBe("");
      expect(robotsAllows(robotsOf(entry.url), "Googlebot", url.pathname), entry.url).toBe(true);
      expect(robotsAllows(robotsOf(entry.url), "OAI-SearchBot", url.pathname), entry.url).toBe(true);
    }
  });

  it("never lists a private address", () => {
    for (const entry of entries) {
      const { pathname, host } = new URL(entry.url);
      expect(["www.example.test", "docs.example.test", "updates.example.test", "access.example.test", "partners.example.test"]).toContain(host);
      for (const sample of PRIVATE_SAMPLES) expect(pathname === sample.split("?")[0] || pathname.startsWith(`${sample}/`), `${entry.url} looks like ${sample}`).toBe(false);
    }
  });

  it("lists each address once, at the host that serves it", () => {
    const urls = entries.map((entry) => entry.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain("https://www.example.test/");
    expect(urls).toContain("https://www.example.test/pricing");
    expect(urls).toContain("https://www.example.test/agents/dispatch");
    expect(urls).toContain("https://access.example.test/founding");
    expect(urls).toContain("https://partners.example.test/");
    expect(urls).toContain("https://docs.example.test/using-selestial");
    expect(urls.some((url) => url.startsWith("https://docs.example.test/using-selestial/"))).toBe(true);
    // Campaign pages kept out of search and pages that only redirect are not listed.
    for (const left of ["/ai-team", "/assessment", "/agents/team-coordinator", "/app", "/signup"]) expect(urls).not.toContain(`https://www.example.test${left}`);
  });

  it("dates a page only from a real date", () => {
    const privacy = entries.find((entry) => entry.url === "https://www.example.test/privacy");
    expect(privacy?.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(entries.find((entry) => entry.url === "https://www.example.test/")?.lastModified).toBeUndefined();
  });

  it("falls back to one origin before the hosts are set", () => {
    const bare = sitemapEntries({}, "https://fallback.example.test", []);
    for (const entry of bare) expect(entry.url.startsWith("https://fallback.example.test/")).toBe(true);
  });
});

describe("the robots.txt file as served", () => {
  // Next writes the rules out as text; crawlers (and the staff audit) read that text. Both readings must agree.
  const hosts = ["www.example.test", "docs.example.test", "partners.example.test", "app.example.test"];
  for (const training of ["disallow", "allow"]) {
    it(`reads the same from the file as from the rules (training ${training})`, () => {
      for (const host of hosts) {
        const rules = robotsFor({ host, env: { ...ENV, AI_TRAINING_CRAWLERS: training } });
        const text = resolveRobots(rules);
        const groups = parseRobotsTxt(text);
        for (const token of [...CRAWLERS.map((crawler) => crawler.token), "SomeNewBot"]) {
          for (const page of [...PUBLIC_PATHS, ...PRIVATE_SAMPLES, ...PARTNER_PORTAL_PATHS]) {
            expect(allowsPath(groups, token, page), `${host} ${token} ${page}`).toBe(robotsAllows(rules, token, page));
          }
        }
        if (host !== "app.example.test") expect(text).toContain("Sitemap: https://www.example.test/sitemap.xml");
      }
    });
  }

  it("names each AI crawler in the file", () => {
    const text = resolveRobots(www);
    for (const crawler of CRAWLERS) expect(text).toContain(`User-Agent: ${crawler.token}`);
  });
});
