/**
 * Search visibility, for HQ › Sales › Search (docs/website/02-search-visibility.md).
 *
 *  - `recordReferral`: one visit from a search engine or an AI assistant, sent by the web server only
 *    (src/proxy.ts). Counted per day, source and site section. Nobody is identified, and a visit that can't be
 *    attributed is not counted at all, so the numbers are a floor.
 *  - `overview`: the counts, the latest audits, and paying companies whose first campaign touch came from one of
 *    these sources (staff who may see Growth revenue only).
 *  - `requestAudit` / `runAudit`: fetches the public site the way a crawler would (robots.txt, the sitemap and every
 *    address in it) and records what it answered. Plain GETs, no cookies, no credentials, same site only.
 *
 * What this can't see, and never claims to: whether an AI assistant cited Selestial in a conversation, how often a
 * crawler visited, or rankings. Crawler visits are not counted at all: a user agent can be claimed by anyone, and
 * verifying one needs the operator's published addresses at the edge (the firewall), not here.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import { serverMutation, staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { allow, allowShared } from "./lib/rateLimit";
import { analyzePage, auditableOrigin, crawlerChecks, duplicateTitles, parseSitemap, sameSite, type PageFacts } from "./lib/searchVisibility/audit";
import { parseRobotsTxt } from "./lib/searchVisibility/robots";
import { landingSectionValidator, referralSourceValidator } from "./lib/searchVisibility/schema";
import { REFERRAL_SOURCES, SOURCE_INFO, sourceOfCampaign, type ReferralSource } from "./lib/searchVisibility/sources";
import { capabilitiesOf } from "./lib/support/catalog";
import { dayOf } from "./lib/tutorials/content";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const LIMITS = { perVisitorPerHour: 60, allPerHour: 20_000 } as const;

/** One visit, from the web server. Refused quietly (never thrown), so a flood can't roll anything back. */
export const recordReferral = serverMutation({
  args: { source: referralSourceValidator, landing: landingSectionValidator, visitorKey: v.string() },
  handler: async (ctx, args) => {
    const visitor = args.visitorKey.trim().slice(0, 64) || "unknown";
    if (!(await allow(ctx, `search:visitor:${visitor}`, LIMITS.perVisitorPerHour, HOUR))) return { ok: false as const, reason: "limited" as const };
    if (!(await allowShared(ctx, "search:all", LIMITS.allPerHour, HOUR))) return { ok: false as const, reason: "limited" as const };
    const day = dayOf(Date.now());
    const row = await ctx.db
      .query("searchReferrals")
      .withIndex("by_day_source_landing", (q) => q.eq("day", day).eq("source", args.source).eq("landing", args.landing))
      .unique();
    if (row) await ctx.db.patch(row._id, { count: row.count + 1 });
    else await ctx.db.insert("searchReferrals", { day, source: args.source, landing: args.landing, count: 1 });
    return { ok: true as const };
  },
});

type AuditSummary = { id: string; requestedAt: number; finishedAt: number | null; state: Doc<"searchAudits">["state"]; origin: string; error: string | null; pages: number; pagesWithIssues: number; broken: number };

function summary(row: Doc<"searchAudits">): AuditSummary {
  const pages = row.pages ?? [];
  return {
    id: row._id,
    requestedAt: row.requestedAt,
    finishedAt: row.finishedAt ?? null,
    state: row.state,
    origin: row.origin,
    error: row.error ?? null,
    pages: pages.length,
    pagesWithIssues: pages.filter((page) => page.issues.length > 0).length,
    broken: pages.filter((page) => page.status !== 200).length,
  };
}

/** The last 30 days of referrals against the 30 before, the latest audits, and attributed paying companies. */
export const overview = staffQuery({
  args: {},
  capability: "growth.read",
  handler: async (ctx) => {
    const now = Date.now();
    const since = dayOf(now - 60 * DAY);
    const split = dayOf(now - 30 * DAY);
    const rows = await ctx.db
      .query("searchReferrals")
      .withIndex("by_day", (q) => q.gte("day", since))
      .take(20_000);
    const bySource = new Map<ReferralSource, { current: number; previous: number; landings: Record<string, number> }>();
    for (const row of rows) {
      const entry = bySource.get(row.source) ?? { current: 0, previous: 0, landings: {} };
      if (row.day > split) {
        entry.current += row.count;
        entry.landings[row.landing] = (entry.landings[row.landing] ?? 0) + row.count;
      } else entry.previous += row.count;
      bySource.set(row.source, entry);
    }
    const sources = REFERRAL_SOURCES.map((source) => ({ source, label: SOURCE_INFO[source].label, kind: SOURCE_INFO[source].kind, ...(bySource.get(source) ?? { current: 0, previous: 0, landings: {} }) }));

    const audits = await ctx.db.query("searchAudits").withIndex("by_requested").order("desc").take(10);
    const latest = audits.find((row) => row.state === "done") ?? null;

    // Paying companies whose first campaign touch names one of these sources (ChatGPT tags its links). Counts only.
    let conversions: { source: string; label: string; companies: number }[] | null = null;
    if (capabilitiesOf(ctx.staff).has("growth.finance")) {
      const state = billingState();
      const env = state.connected ? state.env : "production";
      const paid = await ctx.db
        .query("revenueEvents")
        .withIndex("by_env_kind_time", (q) => q.eq("env", env).eq("kind", "first_payment").gte("occurredAt", now - 90 * DAY))
        .take(2000);
      const counts = new Map<ReferralSource, number>();
      for (const row of paid) {
        const source = sourceOfCampaign(row.first?.source);
        if (source) counts.set(source, (counts.get(source) ?? 0) + 1);
      }
      conversions = [...counts].map(([source, companies]) => ({ source, label: SOURCE_INFO[source].label, companies })).sort((a, b) => b.companies - a.companies);
    }

    return {
      sources,
      audits: audits.map(summary),
      latest: latest
        ? {
            ...summary(latest),
            robots: latest.robots ?? [],
            sitemap: latest.sitemap ?? null,
            llms: latest.llms ?? null,
            pages: latest.pages ?? [],
            duplicateTitles: latest.duplicateTitles ?? [],
          }
        : null,
      conversions,
      can: { audit: capabilitiesOf(ctx.staff).has("growth.edit") },
    };
  },
});

/** Starts an audit of the public site at `origin` (the site's own NEXT_PUBLIC_SITE_ORIGIN). One every five minutes. */
export const requestAudit = staffMutation({
  args: { origin: v.string() },
  capability: "growth.edit",
  handler: async (ctx, args) => {
    const origin = auditableOrigin(args.origin);
    if (!origin) throw userError("The public site's address isn't set on this website, so there is nothing to audit.", "invalid");
    // Only Selestial's own site, when the backend knows it: the audit is never a way to fetch someone else's.
    const known = (process.env.SITE_ORIGIN ?? process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "").trim();
    if (known && !sameSite(known, origin)) throw userError("Only Selestial's own public site can be audited.", "invalid");
    const running = await ctx.db.query("searchAudits").withIndex("by_requested").order("desc").first();
    if (running?.state === "running" && Date.now() - running.requestedAt < 10 * 60_000) throw userError("An audit is already running.", "limit");
    if (!(await allowShared(ctx, "search:audit", 1, 5 * 60_000))) throw userError("An audit ran in the last five minutes. Try again shortly.", "limit");
    const id = await ctx.db.insert("searchAudits", { requestedAt: Date.now(), requestedBy: ctx.staff._id, origin, state: "running" });
    await ctx.scheduler.runAfter(0, internal.searchVisibility.runAudit, { id });
    return { id };
  },
});

export const auditRow = internalQuery({
  args: { id: v.id("searchAudits") },
  handler: async (ctx, args) => ctx.db.get(args.id),
});

export const finishAudit = internalMutation({
  args: {
    id: v.id("searchAudits"),
    result: v.object({
      state: v.union(v.literal("done"), v.literal("failed")),
      error: v.optional(v.string()),
      robots: v.optional(v.array(v.object({ host: v.string(), status: v.number(), checks: v.array(v.object({ token: v.string(), operator: v.string(), purpose: v.string(), readsPublic: v.boolean(), keptFromPrivate: v.boolean() })) }))),
      sitemap: v.optional(v.object({ status: v.number(), urls: v.number(), skipped: v.number() })),
      llms: v.optional(v.object({ status: v.number() })),
      pages: v.optional(v.array(v.object({ url: v.string(), status: v.number(), title: v.optional(v.string()), noindex: v.boolean(), canonical: v.optional(v.string()), structuredData: v.number(), textLength: v.number(), issues: v.array(v.string()) }))),
      duplicateTitles: v.optional(v.array(v.object({ title: v.string(), urls: v.array(v.string()) }))),
    }),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.id, { ...args.result, finishedAt: Date.now() });
    // Keep the last 30 audits.
    const old = await ctx.db.query("searchAudits").withIndex("by_requested").order("desc").take(80);
    for (const row of old.slice(30)) await ctx.db.delete(row._id);
  },
});

const MAX_PAGES = 250;
const TIMEOUT_MS = 10_000;
const MAX_BODY = 2_000_000;
const CONCURRENCY = 6;
/** Samples the robots check reads: pages every crawler should reach, and private areas none should. */
const PUBLIC_SAMPLES = ["/", "/pricing", "/agents/dispatch", "/using-selestial", "/llms.txt"];
const PRIVATE_SAMPLES = ["/app/approvals", "/c/offer/x", "/login", "/staff/operations", "/sales/contacts"];

type Fetched = { status: number; location: string | null; robotsHeader: string | null; contentType: string | null; body: string; cloudflareMitigated?: string | null; vercelMitigated?: string | null };

async function get(url: string): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { redirect: "manual", signal: controller.signal, headers: { accept: "text/html,application/xml,text/plain;q=0.9,*/*;q=0.5", "user-agent": "SelestialSearchAudit/1.0" } });
    // A challenge page is read too (403 or 503 with a body), so the audit can say the page was challenged.
    const mitigated = response.headers.get("cf-mitigated") ?? response.headers.get("x-vercel-mitigated");
    const body = response.status === 200 || mitigated ? (await response.text()).slice(0, MAX_BODY) : "";
    return { status: response.status, location: response.headers.get("location"), robotsHeader: response.headers.get("x-robots-tag"), contentType: response.headers.get("content-type"), body, cloudflareMitigated: response.headers.get("cf-mitigated"), vercelMitigated: response.headers.get("x-vercel-mitigated") };
  } catch {
    return { status: 0, location: null, robotsHeader: null, contentType: null, body: "" };
  } finally {
    clearTimeout(timer);
  }
}

const clip = (text: string | null | undefined, max = 300) => (text ? text.slice(0, max) : undefined);

export const runAudit = internalAction({
  args: { id: v.id("searchAudits") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.searchVisibility.auditRow, { id: args.id });
    if (!row || row.state !== "running") return;
    const origin = auditableOrigin(row.origin);
    if (!origin) {
      await ctx.runMutation(internal.searchVisibility.finishAudit, { id: args.id, result: { state: "failed", error: "The address to audit isn't a public https address." } });
      return;
    }
    try {
      const sitemapAnswer = await get(`${origin}/sitemap.xml`);
      if (sitemapAnswer.status !== 200) {
        await ctx.runMutation(internal.searchVisibility.finishAudit, { id: args.id, result: { state: "failed", error: `The sitemap answered ${sitemapAnswer.status || "nothing"}.`, sitemap: { status: sitemapAnswer.status, urls: 0, skipped: 0 } } });
        return;
      }
      const read = parseSitemap(sitemapAnswer.body);
      const listed = read.urls.map((url) => url.loc);
      const eligible = listed.filter((url) => url.startsWith("https://") && sameSite(origin, url));
      const urls = eligible.slice(0, MAX_PAGES);

      // robots.txt on every host the sitemap names, and on the site itself.
      const hosts = [...new Set([new URL(origin).host, ...urls.map((url) => new URL(url).host)])];
      const robots = [];
      for (const host of hosts) {
        const answer = await get(`https://${host}/robots.txt`);
        robots.push({ host, status: answer.status, checks: answer.status === 200 ? crawlerChecks(parseRobotsTxt(answer.body), PUBLIC_SAMPLES, PRIVATE_SAMPLES) : [] });
      }
      const llms = await get(`${origin}/llms.txt`);

      const facts: PageFacts[] = [];
      for (let start = 0; start < urls.length; start += CONCURRENCY) {
        const batch = urls.slice(start, start + CONCURRENCY);
        const answers = await Promise.all(batch.map((url) => get(url)));
        batch.forEach((url, index) => {
          const answer = answers[index];
          facts.push(analyzePage({ url, status: answer.status, location: answer.location, robotsHeader: answer.robotsHeader, contentType: answer.contentType, html: answer.body, cloudflareMitigated: answer.cloudflareMitigated, vercelMitigated: answer.vercelMitigated }));
        });
      }
      const duplicates = duplicateTitles(facts);
      for (const page of facts) {
        const shared = page.title ? duplicates.get(page.title) : undefined;
        if (shared) page.issues.push(`Shares its title with ${shared.length - 1} other page(s).`);
      }
      await ctx.runMutation(internal.searchVisibility.finishAudit, {
        id: args.id,
        result: {
          state: "done",
          robots,
          sitemap: { status: sitemapAnswer.status, urls: listed.length, skipped: listed.length - urls.length },
          llms: { status: llms.status },
          pages: facts.map((page) => ({ url: page.url, status: page.status, title: clip(page.title), noindex: page.noindex, canonical: clip(page.canonical, 500), structuredData: page.structuredData, textLength: page.textLength, issues: page.issues.map((issue) => issue.slice(0, 300)) })),
          duplicateTitles: [...duplicates].slice(0, 50).map(([title, list]) => ({ title: title.slice(0, 300), urls: list.slice(0, 20) })),
        },
      });
    } catch (error) {
      await ctx.runMutation(internal.searchVisibility.finishAudit, { id: args.id, result: { state: "failed", error: error instanceof Error ? error.message.slice(0, 300) : "The audit stopped." } });
    }
  },
});
