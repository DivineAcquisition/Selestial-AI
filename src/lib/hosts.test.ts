import { describe, expect, it } from "vitest";

import { AUTH, safeNext, withNext } from "./auth/routes";
import { decide, HOST_ROLES, HOST_SETTINGS, hostMap, hostName, hrefFor, indexable, parseOrigin, partnersPage, publicOrigin, roleOfHost, roleOfPath, type HostMap } from "./hosts";

const SETTINGS = {
  NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test",
  APP_ORIGIN: "https://app.example.test",
  LINK_ORIGIN: "https://link.example.test",
  ADMIN_ORIGIN: "https://admin.example.test",
  HQ_ORIGIN: "https://hq.example.test",
  DOCS_ORIGIN: "https://docs.example.test",
  STATUS_ORIGIN: "https://status.example.test",
};
const FULL = hostMap(SETTINGS);
const get = (host: string, pathname: string, map: HostMap = FULL, search = "") => decide({ host, pathname, search, method: "GET" }, map);
const serves = (noindex: boolean) => ({ kind: "next", noindex });
const goesTo = (to: string) => ({ kind: "redirect", to });

describe("reading the settings", () => {
  it("has one setting for each host", () => {
    expect(Object.keys(HOST_SETTINGS).sort()).toEqual([...HOST_ROLES].sort());
    expect(new Set(Object.values(HOST_SETTINGS)).size).toBe(HOST_ROLES.length);
  });

  it("accepts a plain https origin and tidies it", () => {
    expect(parseOrigin(" https://App.Example.test/ ")).toBe("https://app.example.test");
    expect(parseOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("rejects anything that is not a plain origin", () => {
    for (const bad of [undefined, "", "app.example.test", "http://app.example.test", "https://app.example.test/app", "https://app.example.test?x=1", "https://user:pw@app.example.test", "ftp://app.example.test"]) {
      expect(parseOrigin(bad)).toBeNull();
    }
  });

  it("leaves out a role whose setting is missing or malformed", () => {
    expect(hostMap({})).toEqual({});
    expect(hostMap({ APP_ORIGIN: "not a url", LINK_ORIGIN: "https://link.example.test" })).toEqual({ link: "https://link.example.test" });
  });

  it("never gives one host two meanings", () => {
    const map = hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://example.test", APP_ORIGIN: "https://www.example.test", LINK_ORIGIN: "https://example.test" });
    expect(map).toEqual({ public: "https://example.test", updates: "https://updates.example.test" });
  });

  it("reads a host name from an origin or a Host header", () => {
    expect(hostName("https://App.Example.test")).toBe("app.example.test");
    expect(hostName("app.example.test:443")).toBe("app.example.test");
    expect(hostName("localhost:3000")).toBe("localhost");
  });
});

describe("which host is which", () => {
  it("knows each configured host", () => {
    expect(roleOfHost("www.example.test", FULL)).toBe("public");
    expect(roleOfHost("app.example.test", FULL)).toBe("app");
    expect(roleOfHost("link.example.test:443", FULL)).toBe("link");
    expect(roleOfHost("ADMIN.example.test", FULL)).toBe("admin");
    expect(roleOfHost("docs.example.test", FULL)).toBe("docs");
    expect(roleOfHost("status.example.test", FULL)).toBe("status");
  });

  it("treats the public site's name with and without www as the same site", () => {
    expect(roleOfHost("example.test", FULL)).toBe("public");
    expect(roleOfHost("www.example.test", hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://example.test" }))).toBe("public");
    // The public address saved under its plain name works the same, and the NEXT_PUBLIC_ name wins.
    expect(hostMap({ SITE_ORIGIN: "https://plain.example.test" }).public).toBe("https://plain.example.test");
    expect(hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://example.test", SITE_ORIGIN: "https://plain.example.test" }).public).toBe("https://example.test");
    // Only the public site gets this: www.app.example.test is not the workspace.
    expect(roleOfHost("www.app.example.test", FULL)).toBeNull();
  });

  it("does not know local, preview or other hosts", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "project-git-branch-team.vercel.app", "other.test", "example.test.evil.test"]) {
      expect(roleOfHost(host, FULL)).toBeNull();
    }
  });
});

describe("which host a path belongs to", () => {
  it("sorts the routes that exist", () => {
    expect(roleOfPath("/")).toBe("public");
    expect(roleOfPath("/sitemap.xml")).toBe("public");
    // OAuth callbacks are passed through to the backend on whichever Selestial host it is registered on.
    expect(roleOfPath("/oauth/google/callback")).toBe("shared");
    expect(roleOfPath("/oauth/quickbooks/callback")).toBe("shared");
    expect(roleOfPath("/oauth/crm/callback")).toBe("shared");
    expect(roleOfPath("/oauth/highlevel/callback")).toBe("shared");
    expect(roleOfPath("/oauth/google/other")).toBe("public");
    expect(roleOfPath("/legal/privacy")).toBe("public");
    for (const path of ["/staff", "/staff/requests", "/staff/operations/billing"]) expect(roleOfPath(path)).toBe("admin");
    expect(roleOfPath("/staffing")).toBe("public");
    for (const path of ["/sales", "/sales/contacts/abc", "/sales/settings/booking", "/releases", "/releases/settings"]) expect(roleOfPath(path)).toBe("hq");
    expect(roleOfPath("/salesperson")).toBe("public");
    for (const path of ["/app", "/app/approvals", "/app/agents/dispatch/schedule", "/login", "/signup", "/forgot-password", "/reset-password", "/auth/callback", "/auth/check-email", "/invite/abc.def", "/sign-in", "/sign-in/factor-one", "/sign-up"]) expect(roleOfPath(path)).toBe("app");
    for (const path of ["/c", "/c/offer/abc", "/c/job/abc/photos", "/n/unsubscribe", "/g/unsubscribe", "/p/unsubscribe", "/apply/acme", "/apply/acme/cleaner", "/apply/acme/cleaner/embed"]) expect(roleOfPath(path)).toBe("link");
    // A marketing page that only starts with the same letter stays public.
    expect(roleOfPath("/news")).toBe("public");
    for (const path of ["/robots.txt", "/icon.svg", "/favicon.ico", "/.well-known/security.txt", "/__clerk/v1/client"]) expect(roleOfPath(path)).toBe("shared");
    // Address search from the server is used by the workspace and the link pages alike.
    expect(roleOfPath("/api/address")).toBe("shared");
    expect(roleOfPath("/api/address/other")).toBe("public");
    // The MCP server answers on the workspace host, the address its tokens are issued for.
    expect(roleOfPath("/api/mcp")).toBe("app");
    expect(roleOfPath("/api/mcp/other")).toBe("public");
  });

  it("does not mistake a longer word for a section", () => {
    expect(roleOfPath("/apple")).toBe("public");
    expect(roleOfPath("/careers")).toBe("public");
    expect(roleOfPath("/sign-in-help")).toBe("public");
    expect(roleOfPath("/login-help")).toBe("public");
    expect(roleOfPath("/authors")).toBe("public");
    expect(roleOfPath("/invited")).toBe("public");
  });
});

describe("with no host settings", () => {
  it("changes nothing on any host", () => {
    for (const host of ["www.example.test", "app.example.test", "admin.example.test", "localhost:3000"]) {
      for (const path of ["/", "/app", "/sign-in", "/c/offer/abc", "/robots.txt"]) expect(get(host, path, {})).toEqual(serves(false));
    }
    expect(indexable("www.example.test", {})).toBe(true);
    expect(publicOrigin({})).toBeNull();
  });
});

describe("hosts no setting names", () => {
  it("can reach every route, never indexed once the public site is set", () => {
    for (const host of ["localhost:3000", "project-git-branch-team.vercel.app", "beta.example.test"]) {
      for (const path of ["/", "/app/approvals", "/sign-in", "/c/offer/abc", "/sitemap.xml"]) expect(get(host, path)).toEqual(serves(true));
    }
  });

  it("send the documentation to the docs host once it is set", () => {
    for (const host of ["beta.example.test", "project-team.vercel.app"]) {
      expect(get(host, "/using-selestial")).toEqual(goesTo("https://docs.example.test/using-selestial"));
      expect(get(host, "/developers/openapi.json")).toEqual(goesTo("https://docs.example.test/developers/openapi.json"));
      expect(get(host, "/using-selestial/approvals.md")).toEqual(goesTo("https://docs.example.test/using-selestial/approvals.md"));
      expect(get(host, "/changelog", FULL, "?audience=developers")).toEqual(goesTo("https://docs.example.test/changelog?audience=developers"));
      expect(get(host, "/llms-full.txt")).toEqual(goesTo("https://docs.example.test/llms-full.txt"));
    }
    // A form post is left alone rather than replayed elsewhere.
    expect(decide({ host: "beta.example.test", pathname: "/using-selestial/approvals", method: "POST" }, FULL)).toEqual(serves(true));
  });

  it("serve the documentation themselves until the docs host is set", () => {
    const rest: HostMap = { ...FULL };
    delete rest.docs;
    expect(get("project-git-branch-team.vercel.app", "/using-selestial", rest)).toEqual(serves(true));
    expect(get("localhost:3000", "/developers", {})).toEqual(serves(false));
  });

  it("are not offered to search engines once the public site is set", () => {
    expect(indexable("project-git-branch-team.vercel.app", FULL)).toBe(false);
  });
});

describe("the public site", () => {
  it("serves its own llms.txt, and sends the full documentation file to the docs host", () => {
    expect(get("www.example.test", "/llms.txt")).toEqual(serves(false));
    expect(get("docs.example.test", "/llms.txt")).toEqual(serves(false));
    expect(get("www.example.test", "/llms-full.txt")).toEqual(goesTo("https://docs.example.test/llms-full.txt"));
    expect(get("app.example.test", "/llms.txt")).toEqual(goesTo("https://www.example.test/llms.txt"));
  });

  it("serves public pages and is the only host indexed", () => {
    expect(get("www.example.test", "/")).toEqual(serves(false));
    expect(get("www.example.test", "/sitemap.xml")).toEqual(serves(false));
    expect(indexable("www.example.test", FULL)).toBe(true);
    expect(publicOrigin(FULL)).toBe("https://www.example.test");
  });

  it("sends the workspace and sign-in to the workspace host, keeping the path and query", () => {
    expect(get("www.example.test", "/app/approvals")).toEqual(goesTo("https://app.example.test/app/approvals"));
    expect(get("www.example.test", "/sign-in", FULL, "?redirect_url=%2Fapp")).toEqual(goesTo("https://app.example.test/sign-in?redirect_url=%2Fapp"));
  });

  it("sends link pages to the link host", () => {
    expect(get("www.example.test", "/c/offer/abc")).toEqual(goesTo("https://link.example.test/c/offer/abc"));
    expect(get("www.example.test", "/apply/acme/cleaner")).toEqual(goesTo("https://link.example.test/apply/acme/cleaner"));
  });

  it("redirects HighLevel's OAuth callback to the app host so the redirect_uri matches", () => {
    expect(get("www.example.test", "/oauth/crm/callback", FULL, "?code=abc&state=xyz")).toEqual(goesTo("https://app.example.test/oauth/crm/callback?code=abc&state=xyz"));
    // Other OAuth callbacks stay on the host they arrived on (they're shared).
    expect(get("www.example.test", "/oauth/google/callback")).toEqual(serves(false));
    expect(get("www.example.test", "/oauth/quickbooks/callback")).toEqual(serves(false));
    expect(get("www.example.test", "/oauth/highlevel/callback")).toEqual(serves(false));
  });
});

describe("the workspace host", () => {
  it("serves the workspace and sign-in, and is not indexed", () => {
    expect(get("app.example.test", "/app/approvals")).toEqual(serves(true));
    expect(get("app.example.test", "/sign-up")).toEqual(serves(true));
    expect(indexable("app.example.test", FULL)).toBe(false);
  });

  it("opens the workspace from its root", () => {
    expect(get("app.example.test", "/")).toEqual(goesTo("https://app.example.test/app"));
  });

  it("sends public pages and link pages to their own hosts", () => {
    expect(get("app.example.test", "/legal/privacy")).toEqual(goesTo("https://www.example.test/legal/privacy"));
    expect(get("app.example.test", "/c/job/abc")).toEqual(goesTo("https://link.example.test/c/job/abc"));
  });

  it("sends the staff console to the staff host", () => {
    expect(get("app.example.test", "/staff/operations", FULL, "?x=1")).toEqual(goesTo("https://admin.example.test/staff/operations?x=1"));
    expect(get("www.example.test", "/staff")).toEqual(goesTo("https://admin.example.test/staff"));
  });
});

describe("the HQ host", () => {
  it("serves Selestial's own sales work, and is not indexed", () => {
    for (const path of ["/sales", "/sales/demos", "/sales/contacts/abc", "/sales/settings/booking"]) expect(get("hq.example.test", path)).toEqual(serves(true));
    expect(indexable("hq.example.test", FULL)).toBe(false);
  });

  it("opens Sales from its root", () => {
    expect(get("hq.example.test", "/")).toEqual(goesTo("https://hq.example.test/sales"));
    expect(decide({ host: "hq.example.test", pathname: "/", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
  });

  it("is the only host that serves it: every other one sends the page there, keeping the query", () => {
    for (const host of ["admin.example.test", "app.example.test", "www.example.test", "docs.example.test"]) {
      expect(get(host, "/sales/inbox", FULL, "?thread=abc"), host).toEqual(goesTo("https://hq.example.test/sales/inbox?thread=abc"));
    }
    expect(get("link.example.test", "/sales")).toEqual({ kind: "not_found", message: "Not found." });
    const partners = hostMap({ ...SETTINGS, PARTNERS_ORIGIN: "https://partners.example.test", FOUNDING_ORIGIN: "https://access.example.test" });
    for (const host of ["partners.example.test", "access.example.test"]) expect(get(host, "/sales", partners), host).toEqual(goesTo("https://hq.example.test/sales"));
  });

  it("sends the admin console, sign-in and public pages to their own hosts", () => {
    expect(get("hq.example.test", "/staff/people")).toEqual(goesTo("https://admin.example.test/staff/people"));
    expect(get("hq.example.test", "/login", FULL, "?next=%2Fsales%2Fpipeline")).toEqual(goesTo("https://app.example.test/login?next=%2Fsales%2Fpipeline"));
    expect(get("hq.example.test", "/privacy")).toEqual(goesTo("https://www.example.test/privacy"));
  });

  it("until its address is set, the pages stay reachable where they are asked for", () => {
    const before: HostMap = { ...FULL };
    delete before.hq;
    expect(get("admin.example.test", "/sales/contacts", before)).toEqual(serves(true));
  });
});

describe("the staff host", () => {
  it("serves the staff console, and is not indexed", () => {
    for (const path of ["/staff", "/staff/operations", "/staff/operations/attention", "/staff/companies"]) expect(get("admin.example.test", path)).toEqual(serves(true));
    expect(indexable("admin.example.test", FULL)).toBe(false);
  });

  it("opens Operations from its root", () => {
    expect(get("admin.example.test", "/")).toEqual(goesTo("https://admin.example.test/staff"));
  });

  it("sends sign-in to the workspace host, remembering where staff were going", () => {
    expect(get("admin.example.test", "/login", FULL, "?next=%2Fstaff%2Foperations")).toEqual(goesTo("https://app.example.test/login?next=%2Fstaff%2Foperations"));
  });

  it("opens a support session's company workspace on the workspace host, keeping the session in the query", () => {
    expect(get("admin.example.test", "/app", FULL, "?support=abc123")).toEqual(goesTo("https://app.example.test/app?support=abc123"));
  });

  it("sends public pages to the public site and link pages to the link host", () => {
    expect(get("admin.example.test", "/legal/privacy")).toEqual(goesTo("https://www.example.test/legal/privacy"));
    expect(get("admin.example.test", "/c/offer/abc")).toEqual(goesTo("https://link.example.test/c/offer/abc"));
  });

  it("never replays a form post on another host", () => {
    expect(decide({ host: "admin.example.test", pathname: "/", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
    expect(decide({ host: "admin.example.test", pathname: "/app", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
    expect(decide({ host: "admin.example.test", pathname: "/staff/operations", method: "POST" }, FULL)).toEqual(serves(true));
  });
});

describe("the link host", () => {
  it("serves link pages only", () => {
    expect(get("link.example.test", "/c/offer/abc")).toEqual(serves(true));
    expect(get("link.example.test", "/apply/acme/cleaner")).toEqual(serves(true));
    expect(get("link.example.test", "/g/unsubscribe")).toEqual(serves(true));
    expect(get("link.example.test", "/p/unsubscribe")).toEqual(serves(true));
    expect(get("link.example.test", "/app")).toEqual({ kind: "not_found", message: "Not found." });
    expect(get("link.example.test", "/staff")).toEqual({ kind: "not_found", message: "Not found." });
    expect(get("link.example.test", "/sign-in")).toEqual({ kind: "not_found", message: "Not found." });
    expect(get("link.example.test", "/legal/privacy")).toEqual({ kind: "not_found", message: "Not found." });
    expect(indexable("link.example.test", FULL)).toBe(false);
  });

  it("sends its bare root to the public site", () => {
    expect(get("link.example.test", "/")).toEqual(goesTo("https://www.example.test/"));
  });
});

describe("the status host", () => {
  it("shows the status page at its root, and leads everything else asked for here back to it", () => {
    expect(get("status.example.test", "/")).toEqual({ kind: "rewrite", to: "/status", noindex: true });
    for (const path of ["/status", "/app", "/staff", "/sign-in", "/c/offer/abc", "/anything", "/using-selestial"]) expect(get("status.example.test", path)).toEqual(goesTo("https://status.example.test/"));
    expect(decide({ host: "status.example.test", pathname: "/app", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
  });

  it("is where every other host's /status goes, and is served in place until it has a name", () => {
    for (const host of ["www.example.test", "app.example.test"]) expect(get(host, "/status")).toEqual(goesTo("https://status.example.test/"));
    expect(decide({ host: "localhost:3000", pathname: "/status" }, FULL)).toEqual({ kind: "next", noindex: true });
  });

  it("still answer crawlers, and tell them to stay out", () => {
    expect(get("admin.example.test", "/robots.txt")).toEqual(serves(true));
    for (const host of ["admin.example.test", "status.example.test"]) expect(indexable(host, FULL)).toBe(false);
  });
});

describe("the docs host", () => {
  it("serves the documentation, indexable", () => {
    for (const path of ["/using-selestial", "/using-selestial/recruiter-agent", "/developers", "/developers/overview", "/walkthroughs", "/changelog", "/llms.txt", "/llms-full.txt", "/using-selestial/approvals.md", "/docs-export/product/approvals"]) {
      expect(get("docs.example.test", path), path).toEqual(serves(false));
    }
    expect(indexable("docs.example.test", FULL)).toBe(true);
  });

  it("opens Using Selestial at its root", () => {
    expect(get("docs.example.test", "/")).toEqual(goesTo("https://docs.example.test/using-selestial"));
  });

  it("sends the workspace, sign-in and the public site to their own hosts", () => {
    expect(get("docs.example.test", "/app/settings/agents")).toEqual(goesTo("https://app.example.test/app/settings/agents"));
    expect(get("docs.example.test", "/login", FULL, "?next=/app")).toEqual(goesTo("https://app.example.test/login?next=/app"));
    expect(get("docs.example.test", "/security")).toEqual(goesTo("https://www.example.test/security"));
  });

  it("is where the other hosts send documentation", () => {
    expect(get("www.example.test", "/using-selestial/approvals")).toEqual(goesTo("https://docs.example.test/using-selestial/approvals"));
    expect(get("app.example.test", "/developers")).toEqual(goesTo("https://docs.example.test/developers"));
  });

  it("plays the published tutorial videos", () => {
    expect(get("docs.example.test", "/tutorials/setup-company/v3/tutorial.mp4")).toEqual(serves(false));
  });

  it("serves documentation on any host before DOCS_ORIGIN is set", () => {
    const rest: HostMap = { ...FULL };
    delete rest.docs;
    expect(get("www.example.test", "/using-selestial", rest)).toEqual(serves(false));
  });
});

describe("one page, one host", () => {
  it("never serves the same path on two configured hosts", () => {
    const hosts = ["www.example.test", "app.example.test", "link.example.test", "admin.example.test", "docs.example.test", "status.example.test"];
    for (const path of ["/", "/legal/privacy", "/sitemap.xml", "/app", "/app/schedule", "/sign-in", "/sign-up", "/c/offer/abc", "/staff", "/staff/operations", "/using-selestial", "/developers/overview"]) {
      const served = hosts.filter((host) => get(host, path).kind === "next");
      expect(served, path).toHaveLength(1);
    }
  });

  it("redirects only to configured hosts", () => {
    const origins = new Set(Object.values(FULL));
    const hosts = ["www.example.test", "app.example.test", "link.example.test", "admin.example.test"];
    for (const host of hosts) {
      for (const path of ["/", "/legal/privacy", "/app", "/sign-in", "/c/offer/abc", "/staff/operations"]) {
        const decision = get(host, path);
        if (decision.kind === "redirect") expect(origins.has(new URL(decision.to).origin)).toBe(true);
      }
    }
  });
});

describe("partly set up", () => {
  it("serves a page where it is when its own host is not set yet", () => {
    const map = hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test" });
    expect(get("www.example.test", "/app", map)).toEqual(serves(false));
    expect(get("www.example.test", "/c/offer/abc", map)).toEqual(serves(false));
    // A host with no setting is still unknown, so it is not restricted, only kept out of search results.
    expect(get("app.example.test", "/", map)).toEqual(serves(true));
  });

  it("keeps the staff console on the workspace host until the staff host is set", () => {
    const map = hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test", APP_ORIGIN: "https://app.example.test" });
    expect(get("app.example.test", "/staff/operations", map)).toEqual(serves(true));
  });

  it("gives the link host a plain not-found at its root when there is no public site to send to", () => {
    const map = hostMap({ LINK_ORIGIN: "https://link.example.test" });
    expect(get("link.example.test", "/", map)).toEqual({ kind: "not_found", message: "Not found." });
  });
});

describe("requests that are not page loads", () => {
  it("are never redirected to another host", () => {
    expect(decide({ host: "www.example.test", pathname: "/app", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
    expect(decide({ host: "app.example.test", pathname: "/", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
  });

  it("still work on the right host", () => {
    expect(decide({ host: "www.example.test", pathname: "/", method: "POST" }, FULL)).toEqual(serves(false));
    expect(decide({ host: "app.example.test", pathname: "/app/settings", method: "POST" }, FULL)).toEqual(serves(true));
    // An assistant's calls reach the MCP server on the workspace host, and are refused on every other one.
    expect(decide({ host: "app.example.test", pathname: "/api/mcp", method: "POST" }, FULL)).toEqual(serves(true));
    for (const host of ["www.example.test", "link.example.test", "admin.example.test"]) expect(decide({ host, pathname: "/api/mcp", method: "POST" }, FULL)).toEqual({ kind: "not_found", message: "Not found." });
  });
});

describe("the founding host", () => {
  const WITH = hostMap({ ...SETTINGS, FOUNDING_ORIGIN: "https://access.example.test" });
  const at = (pathname: string, search = "", method = "GET") => decide({ host: "access.example.test", pathname, search, method }, WITH);
  const missing = { kind: "not_found", message: "Not found." };

  it("shows the platform campaign page at its root and the iClosed calendar at /book-a-call, one address each", () => {
    expect(at("/")).toEqual({ kind: "rewrite", to: "/ai-team", noindex: false });
    expect(at("/", "", "POST")).toEqual({ kind: "rewrite", to: "/ai-team", noindex: false });
    expect(at("/book-a-call", "?utm_source=meta")).toEqual({ kind: "rewrite", to: "/ai-team/book", noindex: false });
    expect(at("/ai-team", "?utm_source=x")).toEqual(goesTo("https://access.example.test/?utm_source=x"));
    expect(at("/ai-team/book")).toEqual(goesTo("https://access.example.test/book-a-call"));
    expect(at("/robots.txt")).toEqual(serves(false));
    expect(indexable("access.example.test", WITH)).toBe(true);
  });

  it("serves the Recruiter-only offer and keeps Founding Access at its own path", () => {
    expect(at("/recruiter", "?utm_source=meta")).toEqual(serves(false));
    expect(at("/recruiter/opengraph-image")).toEqual(serves(false));
    expect(at("/founding")).toEqual(serves(false));
    expect(at("/founding/og.png")).toEqual(serves(false));
    expect(at("/api/founding/status")).toEqual(serves(false));
    expect(at("/api/recruiter/status")).toEqual(serves(false));
  });

  it("sends everything else to the host that serves it, including the one pre-call page", () => {
    expect(at("/demo/confirmed", "?previewId=abc12345")).toEqual(goesTo("https://www.example.test/demo/confirmed?previewId=abc12345"));
    expect(at("/terms")).toEqual(goesTo("https://www.example.test/terms"));
    expect(at("/signup")).toEqual(goesTo("https://app.example.test/signup"));
    expect(at("/staff/operations")).toEqual(goesTo("https://admin.example.test/staff/operations"));
    expect(at("/terms", "", "POST")).toEqual(missing);
    for (const path of ["/oauth/google/callback", "/oauth/quickbooks/callback", "/oauth/crm/callback", "/oauth/highlevel/callback"]) expect(at(path)).toEqual(missing);
  });

  it("is reached from the main site only for its campaign pages; Founding Access only at its own address", () => {
    expect(get("www.example.test", "/", WITH)).toEqual(serves(false));
    expect(get("www.example.test", "/book-a-call", WITH)).toEqual(serves(false));
    expect(get("www.example.test", "/recruiter", WITH, "?utm_source=x")).toEqual(goesTo("https://access.example.test/recruiter?utm_source=x"));
    expect(get("www.example.test", "/ai-team", WITH)).toEqual(goesTo("https://access.example.test/"));
    expect(get("www.example.test", "/ai-team/book", WITH)).toEqual(goesTo("https://access.example.test/book-a-call"));
    expect(roleOfPath("/recruiter")).toBe("founding");
    for (const host of ["www.example.test", "app.example.test", "admin.example.test", "link.example.test"]) {
      expect(get(host, "/founding", WITH)).toEqual(missing);
      expect(get(host, "/api/founding/status", WITH)).toEqual(missing);
    }
  });

  it("links from the founding page straight to the host that serves each page", () => {
    expect(hrefFor("/signup?next=%2Fapp%2Ffounding%3Fclaim%3Dabc", WITH)).toBe("https://app.example.test/signup?next=%2Fapp%2Ffounding%3Fclaim%3Dabc");
    expect(hrefFor("/login?next=%2Fapp", WITH)).toBe("https://app.example.test/login?next=%2Fapp");
    expect(hrefFor("/terms", WITH)).toBe("https://www.example.test/terms");
    expect(hrefFor("/book-a-call", WITH)).toBe("https://www.example.test/book-a-call");
    expect(hrefFor("#offer", WITH)).toBe("#offer");
    expect(hrefFor("/founding/og.png", WITH)).toBe("/founding/og.png");
    expect(hrefFor("/ai-team/book?utm_source=meta", WITH)).toBe("https://access.example.test/book-a-call?utm_source=meta");
    expect(hrefFor("/recruiter", WITH)).toBe("https://access.example.test/recruiter");
    expect(hrefFor("/ai-team/book", {})).toBe("/ai-team/book");
    expect(hrefFor("/terms", {})).toBe("/terms");
  });

  it("serves the page on previews and on the main site until the host is set", () => {
    expect(get("www.example.test", "/founding")).toEqual(serves(false));
    expect(decide({ host: "selestial-git-branch.vercel.app", pathname: "/founding" }, WITH)).toEqual(serves(true));
  });
});

describe("the updates host", () => {
  // No setting of its own: SETTINGS doesn't name it.
  const U = FULL;
  it("is known without a setting, and with one written so it can't be read", () => {
    for (const value of [undefined, "", "updates.example.test", "https://updates.example.test/updates", '"https://updates.example.test"', "https://www.example.test"]) expect(hostMap({ ...SETTINGS, UPDATES_ORIGIN: value }).updates, String(value)).toBe("https://updates.example.test");
    expect(hostMap({ ...SETTINGS, UPDATES_ORIGIN: "https://news.example.test" }).updates).toBe("https://news.example.test");
  });
  it("is left to the page's own address on a preview, on a computer, and before the site has a name", () => {
    expect(hostMap({ ...SETTINGS, VERCEL_ENV: "production" }).updates).toBe("https://updates.example.test");
    expect(hostMap({ ...SETTINGS, VERCEL_ENV: "preview" }).updates).toBeUndefined();
    expect(hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "http://localhost:3000" }).updates).toBeUndefined();
    expect(hostMap({ APP_ORIGIN: "https://app.example.test" }).updates).toBeUndefined();
    expect(hostMap({ ...SETTINGS, DOCS_ORIGIN: "https://updates.example.test" }).updates).toBeUndefined();
  });
  it("never shows a page of the main site", () => {
    for (const path of ["/pricing", "/agents/sales", "/privacy", "/book-a-call", "/nothing-here"]) expect(get("updates.example.test", path, U), path).toEqual(goesTo("https://updates.example.test/"));
    for (const path of ["/", "/pricing", "/2026-12-28", "/updates"]) expect(JSON.stringify(get("updates.example.test", path, U)), path).not.toContain('"next"');
    expect(get("updates.example.test", "/sitemap.xml", U)).toEqual(goesTo("https://www.example.test/sitemap.xml"));
  });
  it("shows every week at its root and one week at its Monday", () => {
    expect(get("updates.example.test", "/", U)).toEqual({ kind: "rewrite", to: "/updates", noindex: false });
    expect(get("updates.example.test", "/2026-12-28", U)).toEqual({ kind: "rewrite", to: "/updates/2026-12-28", noindex: false });
    expect(indexable("updates.example.test", U)).toBe(true);
  });
  it("keeps one address per page, whichever host it is asked for on", () => {
    expect(get("updates.example.test", "/updates/2026-12-28", U, "?a=1")).toEqual(goesTo("https://updates.example.test/2026-12-28?a=1"));
    for (const host of ["www.example.test", "app.example.test", "docs.example.test", "hq.example.test", "beta.example.test"]) expect(get(host, "/updates", U), host).toEqual(goesTo("https://updates.example.test/"));
    expect(hrefFor("/updates/2026-12-28#note", U)).toBe("https://updates.example.test/2026-12-28#note");
  });
  it("sends the workspace and the guides to their own hosts, and never replays a form", () => {
    expect(get("updates.example.test", "/app/agents/sales/pipeline", U)).toEqual(goesTo("https://app.example.test/app/agents/sales/pipeline"));
    expect(get("updates.example.test", "/changelog", U, "?audience=developers")).toEqual(goesTo("https://docs.example.test/changelog?audience=developers"));
    expect(decide({ host: "updates.example.test", pathname: "/updates", method: "POST" }, U).kind).toBe("not_found");
  });
  it("on a preview, the pages are read wherever they are asked for", () => {
    const preview = hostMap({ ...SETTINGS, VERCEL_ENV: "preview" });
    expect(get("www.example.test", "/updates/2026-12-28", preview)).toEqual(serves(false));
    expect(hrefFor("/updates", preview)).toBe("/updates");
  });
});

describe("the partners host", () => {
  const P = hostMap({ ...SETTINGS, PARTNERS_ORIGIN: "https://partners.example.test" });
  it("shows the program page at its root and portal pages at their short address", () => {
    expect(get("partners.example.test", "/", P)).toEqual({ kind: "rewrite", to: "/partners", noindex: false });
    expect(get("partners.example.test", "/dashboard", P)).toEqual({ kind: "rewrite", to: "/partners/dashboard", noindex: true });
    expect(get("partners.example.test", "/terms", P)).toEqual({ kind: "rewrite", to: "/partners/terms", noindex: true });
  });
  it("keeps one address per page", () => {
    expect(get("partners.example.test", "/partners/join", P, "?a=1")).toEqual(goesTo("https://partners.example.test/join?a=1"));
    expect(get("www.example.test", "/partners/dashboard", P)).toEqual(goesTo("https://partners.example.test/dashboard"));
    expect(get("www.example.test", "/partners", P)).toEqual(goesTo("https://partners.example.test/"));
  });
  it("signs a partner in and comes back to the page they asked for, from its short address or its long one", () => {
    for (const shown of ["/dashboard", "/partners/dashboard"]) {
      const login = new URL(withNext(AUTH.login, partnersPage(shown)), "https://partners.example.test");
      expect(login.search).toBe("?next=%2Fpartners%2Fdashboard");
      const back = safeNext(login.searchParams.get("next"))!;
      expect(get("app.example.test", back, P)).toEqual(goesTo("https://partners.example.test/dashboard"));
    }
    expect(partnersPage("/")).toBe("/partners");
    expect(partnersPage("/payouts/setup/return")).toBe("/partners/payouts/setup/return");
  });
  it("sends sign-in to the workspace host and serves referral links only on the partners host", () => {
    expect(get("partners.example.test", "/login", P, "?next=%2Fpartners%2Fdashboard")).toEqual(goesTo("https://app.example.test/login?next=%2Fpartners%2Fdashboard"));
    expect(get("partners.example.test", "/r/abc-123456", P, "?to=pricing&l=x")).toEqual(serves(true));
    for (const host of ["www.example.test", "app.example.test", "admin.example.test", "docs.example.test"]) {
      expect(get(host, "/r/abc-123456", P, "?to=pricing")).toEqual(goesTo("https://partners.example.test/r/abc-123456?to=pricing"));
      expect(get(host, "/partners/join", P)).toEqual(goesTo("https://partners.example.test/join"));
    }
    // Hosts no setting names (another domain, a deployment address) send them there too.
    expect(get("beta.example.test", "/r/abc-123456", P)).toEqual(goesTo("https://partners.example.test/r/abc-123456"));
    expect(get("beta.example.test", "/partners", P)).toEqual(goesTo("https://partners.example.test/"));
    expect(hrefFor("/r/abc-123456", P)).toBe("https://partners.example.test/r/abc-123456");
    // Before the partners host is set, links work wherever they were opened.
    expect(get("www.example.test", "/r/abc-123456")).toEqual(serves(false));
  });
  it("is reachable under /partners before the host is set", () => {
    expect(get("www.example.test", "/partners/dashboard")).toEqual(serves(false));
    expect(hrefFor("/partners/payouts", P)).toBe("https://partners.example.test/payouts");
    expect(hrefFor("/partners/payouts", FULL)).toBe("/partners/payouts");
  });
});
