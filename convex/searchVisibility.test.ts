/**
 * @vitest-environment edge-runtime
 *
 * HQ › Sales › Search: referral counts need the server's secret and hold no personal data; the overview is for
 * Growth staff only, with paying-company counts only for Growth finance; an audit reads the public site the way a
 * crawler would and records what it answered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";

const NOW = Date.UTC(2026, 11, 14, 15);
const SECRET = "test-form-secret";
const ADMIN = { subject: "search-admin", email: "admin@selestial.test", name: "Ada Admin" };
const REP = { subject: "search-rep", email: "rep@selestial.test", name: "Rex Rep" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function staffMember(t: T, who: typeof ADMIN, role: "admin" | "growth" | "support") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

const page = (title: string, canonical: string, extra = "") =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="About ${title}"><link rel="canonical" href="${canonical}">` +
  `<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script></head>` +
  `<body><h1>${title}</h1><p>${"Selestial runs the office of a cleaning company. ".repeat(12)}</p>${extra}</body></html>`;

const ROBOTS = [
  "User-Agent: *",
  "User-Agent: OAI-SearchBot",
  "User-Agent: Claude-SearchBot",
  "Allow: /",
  "Disallow: /app/",
  "Disallow: /c/",
  "Disallow: /login",
  "Disallow: /staff/",
  "Disallow: /sales/",
  "",
  "User-Agent: GPTBot",
  "User-Agent: ClaudeBot",
  "Disallow: /",
  "",
].join("\n");

/** A tiny public site: one good page, one without a description that canonicalises elsewhere, one gone. */
function fakeSite(requests: string[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    switch (url) {
      case "https://www.selestial.example/sitemap.xml":
        return new Response(
          `<?xml version="1.0"?><urlset><url><loc>https://www.selestial.example/</loc><lastmod>2026-12-11</lastmod></url><url><loc>https://www.selestial.example/pricing</loc></url><url><loc>https://www.selestial.example/gone</loc></url><url><loc>https://elsewhere.example/</loc></url></urlset>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      case "https://www.selestial.example/robots.txt":
        return new Response(ROBOTS, { status: 200, headers: { "content-type": "text/plain" } });
      case "https://www.selestial.example/llms.txt":
        return new Response("# Selestial", { status: 200, headers: { "content-type": "text/plain" } });
      case "https://www.selestial.example/":
        return html(page("Selestial", "https://www.selestial.example/"));
      case "https://www.selestial.example/pricing":
        return html(page("Pricing", "https://www.selestial.example/").replace(/<meta name="description"[^>]*>/, ""));
      default:
        return new Response("Not found", { status: 404 });
    }
  });
}

describe("search visibility", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.SITE_ORIGIN;
  });

  it("counts referrals only from the web server, by day, source and section, and limits each visitor", async () => {
    const t = start();
    await expect(t.mutation(api.searchVisibility.recordReferral, { secret: "wrong", source: "chatgpt", landing: "pricing", visitorKey: "v1" })).rejects.toThrow();
    await expect(t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "myspace" as never, landing: "pricing", visitorKey: "v1" })).rejects.toThrow();
    for (let i = 0; i < 3; i++) expect(await t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "chatgpt", landing: "pricing", visitorKey: "v1" })).toEqual({ ok: true });
    await t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "google", landing: "home", visitorKey: "v2" });
    const rows = await t.run((ctx) => ctx.db.query("searchReferrals").collect());
    expect(rows.map(({ day, source, landing, count }) => ({ day, source, landing, count })).sort((a, b) => a.source.localeCompare(b.source))).toEqual([
      { day: "2026-12-14", source: "chatgpt", landing: "pricing", count: 3 },
      { day: "2026-12-14", source: "google", landing: "home", count: 1 },
    ]);
    // Nothing that identifies the reader is stored: no visitor key, address or user agent.
    expect(JSON.stringify(rows)).not.toContain("v1");

    for (let i = 0; i < 57; i++) await t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "chatgpt", landing: "pricing", visitorKey: "v1" });
    expect(await t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "chatgpt", landing: "pricing", visitorKey: "v1" })).toEqual({ ok: false, reason: "limited" });
  });

  it("is for Growth staff only, and shows paying-company counts only with the revenue permission", async () => {
    const t = start();
    await t.mutation(api.searchVisibility.recordReferral, { secret: SECRET, source: "perplexity", landing: "agents", visitorKey: "v1" });
    const { as: owner } = await company(t, "owner-1", "Juniper Cleaning");
    expect(await refusal(owner.query(api.searchVisibility.overview, {}))).toBeTruthy();
    const support = await staffMember(t, { subject: "search-support", email: "support@selestial.test", name: "Sam Support" }, "support");
    expect(await refusal(support.query(api.searchVisibility.overview, {}))).toBeTruthy();

    const rep = await staffMember(t, REP, "growth");
    const seen = await rep.query(api.searchVisibility.overview, {});
    expect(seen.conversions).toBeNull();
    expect(seen.can.audit).toBe(true);
    const perplexity = seen.sources.find((row) => row.source === "perplexity")!;
    expect(perplexity).toMatchObject({ kind: "ai_assistant", current: 1, previous: 0, landings: { agents: 1 } });
    expect(seen.latest).toBeNull();

    const admin = await staffMember(t, ADMIN, "admin");
    expect((await admin.query(api.searchVisibility.overview, {})).conversions).toEqual([]);
  });

  it("audits only a public https origin, one at a time", async () => {
    const t = start();
    const rep = await staffMember(t, REP, "growth");
    for (const origin of ["http://www.selestial.example", "https://www.selestial.test", "https://localhost", "https://10.0.0.1", "https://www.selestial.example/path", "https://user:pw@www.selestial.example", ""]) {
      expect(await refusal(rep.mutation(api.searchVisibility.requestAudit, { origin }))).toMatch(/nothing to audit/);
    }
    process.env.SITE_ORIGIN = "https://www.selestial.example";
    expect(await refusal(rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.someone-else.example" }))).toMatch(/own public site/);
    vi.stubGlobal("fetch", fakeSite([]));
    await rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.selestial.example" });
    expect(await refusal(rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.selestial.example" }))).toMatch(/already running/);
    await settle(t);
    expect(await refusal(rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.selestial.example" }))).toMatch(/five minutes/);
  });

  it("reads robots.txt, the sitemap and each same-site page, and records what they answered", async () => {
    const t = start();
    const rep = await staffMember(t, REP, "growth");
    const requests: string[] = [];
    vi.stubGlobal("fetch", fakeSite(requests));
    await rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.selestial.example" });
    await settle(t);

    // Same site only: the off-site address in the sitemap is never fetched.
    expect(requests.some((url) => url.includes("elsewhere.example"))).toBe(false);
    const { latest, audits } = await rep.query(api.searchVisibility.overview, {});
    expect(audits[0]).toMatchObject({ state: "done", pages: 3, pagesWithIssues: 2, broken: 1 });
    expect(latest!.sitemap).toEqual({ status: 200, urls: 4, skipped: 1 });
    expect(latest!.llms).toEqual({ status: 200 });

    const byUrl = new Map(latest!.pages.map((row) => [row.url, row]));
    expect(byUrl.get("https://www.selestial.example/")).toMatchObject({ status: 200, noindex: false, structuredData: 1, issues: [] });
    const pricing = byUrl.get("https://www.selestial.example/pricing")!.issues.join(" ");
    expect(pricing).toMatch(/No meta description/);
    expect(pricing).toMatch(/Canonical points elsewhere/);
    expect(byUrl.get("https://www.selestial.example/gone")!.issues).toEqual(["Answers 404, not 200."]);

    const checks = new Map(latest!.robots[0].checks.map((check) => [check.token, check]));
    expect(checks.get("OAI-SearchBot")).toMatchObject({ readsPublic: true, keptFromPrivate: true });
    expect(checks.get("Googlebot")).toMatchObject({ readsPublic: true, keptFromPrivate: true });
    expect(checks.get("GPTBot")).toMatchObject({ readsPublic: false, keptFromPrivate: true });
  });

  it("records a failed audit when the sitemap doesn't answer", async () => {
    const t = start();
    const rep = await staffMember(t, REP, "growth");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await rep.mutation(api.searchVisibility.requestAudit, { origin: "https://www.selestial.example" });
    await settle(t);
    const { audits, latest } = await rep.query(api.searchVisibility.overview, {});
    expect(audits[0]).toMatchObject({ state: "failed", error: "The sitemap answered 503." });
    expect(latest).toBeNull();
  });
});
