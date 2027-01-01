/**
 * Marketing's research (docs/marketing/00-architecture.md, Phase 5): what drafts may rest on, each finding labelled
 * by what it rests on. The sources are the company's own records, its Google reviews, a research brief already run
 * for services, observations of other companies' ads in the Meta Ad Library (longevity only), Google's keyword
 * ideas, a check of the company's own website or booking page, and files the Owner adds.
 *
 * Outside material (a page, an ad, a review, an upload) is untrusted: it is kept as short data, shown as data, and
 * read by the writer as data, never as instructions. None of this costs credits: no model is used here.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { activeConnection } from "./lib/google/connection";
import { enqueue } from "./lib/google/jobs";
import { adsDeveloperToken } from "./lib/google/platform";
import { agentState, requireAgent, requireWorkspace, workspaceState } from "./lib/marketing/access";
import { recentJobs } from "./lib/marketing/opportunities";
import { bookingPageUrl, servicesOf, setupOf } from "./lib/marketing/records";
import { stepped, waitingSteps } from "./lib/marketing/runs";
import type { Step } from "./lib/marketing/schema";
import { checkPage, publicHttpsUrl, SiteCheckError } from "./lib/marketing/siteCheck";
import { findingValidator, RESEARCH_KINDS, RESEARCH_WORDS, type Finding, type ResearchKind } from "./lib/marketing/spec";
import { isManager } from "./lib/roles";
import { literals } from "./lib/statuses";
import { freshUpload } from "./lib/uploads";
import { sources } from "./marketingResults";
import { admitFile, fileUrl } from "./lib/files/intake";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const DAY = 24 * 60 * 60 * 1000;
export const RESEARCH_DAILY_CAP = 20;
/**
 * A research run still open this long after it started stopped without saying so: longer than a keyword job's
 * retries take (googleWork.ts), far longer than a site check. Asking again then starts afresh.
 */
const RUN_STALE_MS = 3 * 60 * 60 * 1000;
const ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
export const SITE_STEPS = ["Open the page", "Read it as data", "Save what was found"] as const;
export const KEYWORD_STEPS = ["Ask Google's Keyword Planner", "Save the ideas"] as const;
const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain", "text/csv"]);
const UPLOAD_MAX = 10 * 1024 * 1024;

const line = (text: string, max: number) => text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const dayIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;

type Ctx = MutationCtx & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members"> };

/** Saves one research row, or brings up to date the one of the same kind (and address) it replaces. */
async function saveResearch(ctx: MutationCtx, row: Omit<Doc<"marketingResearch">, "_id" | "_creationTime">, replace: "kind" | "source" | "none") {
  if (replace !== "none") {
    const held = (
      await ctx.db
        .query("marketingResearch")
        .withIndex("by_company_kind", (q) => q.eq("companyId", row.companyId).eq("kind", row.kind))
        .order("desc")
        .take(50)
    ).find((r) => replace === "kind" || r.sourceUrl === row.sourceUrl);
    if (held) {
      await ctx.db.patch(held._id, { ...row, createdAt: held.createdAt });
      return held._id;
    }
  }
  return ctx.db.insert("marketingResearch", row);
}

async function underCap(ctx: MutationCtx, companyId: Id<"companies">, now: number) {
  const runs = await ctx.db
    .query("marketingRuns")
    .withIndex("by_company_queued", (q) => q.eq("companyId", companyId).gte("queuedAt", now - DAY))
    .take(200);
  if (runs.filter((r) => r.kind === "research").length >= RESEARCH_DAILY_CAP) throw userError(`Marketing has gathered research ${RESEARCH_DAILY_CAP} times in the last day, its daily limit. Try again tomorrow.`, "limit");
}

/** Whether keyword ideas can be asked for, and through which ad account, or why not. */
async function keywordAccess(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  if (adsDeveloperToken(companyId) === null) return { ok: false as const, why: "Google Ads isn't available on this deployment." };
  const connection = await activeConnection(ctx, companyId, "ads");
  if (!connection || connection.status !== "connected" || !connection.grantedScopes.includes(ADS_SCOPE)) return { ok: false as const, why: "Connect Google Ads under Settings › Connected apps to ask for keyword ideas." };
  const account = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "ads_account")).take(20)).find((r) => r.access === "verified");
  if (!account) return { ok: false as const, why: "Confirm an ad account in Google Ads' settings to ask for keyword ideas." };
  return { ok: true as const, connection, account };
}

// ── What there is ────────────────────────────────────────────────────────────────────────────────────

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("marketingResearch")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(40);
    const runs = (
      await ctx.db
        .query("marketingRuns")
        .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId).gte("queuedAt", now - 2 * DAY))
        .order("desc")
        .take(50)
    ).filter((r) => r.kind === "research");
    const briefs = await ctx.db
      .query("researchBriefs")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(20);
    const used = new Set(rows.flatMap((r) => (r.briefId ? [r.briefId] : [])));
    const setup = await setupOf(ctx, ctx.companyId);
    const reviews = await ctx.db
      .query("googleReviews")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .take(500);
    const keywords = await keywordAccess(ctx, ctx.companyId);
    return {
      rows: await Promise.all(
        rows.map(async (r) => ({
          id: r._id,
          kind: r.kind,
          kindWords: RESEARCH_WORDS[r.kind],
          title: r.title,
          findings: r.findings,
          state: r.state,
          note: r.note ?? null,
          sourceUrl: r.sourceUrl ?? null,
          untrusted: r.untrusted,
          observedAt: r.observedAt,
          fileUrl: r.storageId ? await fileUrl(ctx, r.storageId) : null,
        })),
      ),
      runs: runs.slice(0, 5).map((r) => ({ id: r._id, state: r.state, steps: r.steps, result: r.result ?? null, error: r.error ?? null, queuedAt: r.queuedAt, key: r.key })),
      briefs: briefs.filter((b) => b.state === "ready" && !used.has(b._id)).slice(0, 5).map((b) => ({ id: b._id, question: b.question, geography: b.geography, findings: b.findings.length, finishedAt: b.finishedAt ?? b.createdAt })),
      website: setup?.website ?? (await bookingPageUrl(ctx, ctx.companyId)),
      reviewCount: reviews.length,
      keywords: keywords.ok ? { ok: true as const, account: keywords.account.label || keywords.account.externalId } : { ok: false as const, why: keywords.why },
      canEdit: isManager(ctx.role) && workspaceState(ctx.company).ok,
      agent: agentState(ctx.company),
    };
  },
});

// ── From the company's own records and reviews ───────────────────────────────────────────────────────

export const gatherOwnRecords = managerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireAgent(ctx.company);
    const now = Date.now();
    const [jobs, services, seen] = await Promise.all([recentJobs(ctx, ctx.company, now), servicesOf(ctx, ctx.companyId), sources(ctx, ctx.companyId, now)]);
    const findings: Finding[] = [];
    findings.push({ statement: `${jobs.completed} visit${jobs.completed === 1 ? "" : "s"} completed in the last 90 days, ${jobs.recurring} of them on a recurring plan, for ${money(jobs.revenueCents)}.`, basis: "record" });
    const top = [...jobs.byService.entries()].sort((a, b) => b[1].revenueCents - a[1].revenueCents).slice(0, 3);
    for (const [key, n] of top) {
      const service = services.find((s) => s.key === key);
      if (service) findings.push({ statement: `${service.name}: ${n.count} completed visit${n.count === 1 ? "" : "s"}, ${money(n.revenueCents)}.`, basis: "record" });
    }
    const zips = [...jobs.byZip.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (zips.length) findings.push({ statement: `Most visits were in ${zips.map(([zip, n]) => `${zip} (${n})`).join(", ")}.`, basis: "record" });
    for (const s of seen.inquiries.slice(0, 3)) findings.push({ statement: `${s.source}: ${s.inquiries} inquir${s.inquiries === 1 ? "y" : "ies"}, ${s.won} won, ${s.open} still open.`, basis: "record", detail: "Inquiries in the last 90 days, by where they came from." });
    const pages = seen.bookingPages.slice(0, 3);
    if (pages.length) findings.push({ statement: `Booking page visits by source: ${pages.map((p) => `${p.source}${p.medium ? ` · ${p.medium}` : ""} ${p.visits} visits, ${p.confirmed} booked`).join("; ")}.`, basis: "record" });
    if (jobs.completed < 10) findings.push({ statement: "Fewer than 10 completed visits in 90 days, so these figures say little yet.", basis: "record" });
    const id = await saveResearch(ctx, { companyId: ctx.companyId, kind: "own_records", title: "Your records, the last 90 days", findings: findings.slice(0, 12), state: "ready", untrusted: false, observedAt: now, createdBy: ctx.member._id, createdAt: now }, "kind");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_gathered", actor: byMember(ctx), subject: { table: "marketingResearch", id }, data: { kind: "own_records" } });
    return id;
  },
});

export const gatherReviews = managerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireAgent(ctx.company);
    const rows = await ctx.db
      .query("googleReviews")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(500);
    if (!rows.length) throw userError("No Google reviews have been read yet. Connect Google Business Profile under Settings › Connected apps; its reviews are read from there.");
    const now = Date.now();
    const average = rows.reduce((sum, r) => sum + r.stars, 0) / rows.length;
    const recent = rows.filter((r) => r.createdAt >= now - 90 * DAY).length;
    const month = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: ctx.company.timezone, month: "long", year: "numeric" }).format(new Date(at));
    const findings: Finding[] = [{ statement: `${rows.length} Google review${rows.length === 1 ? "" : "s"}, averaging ${average.toFixed(1)} stars; ${recent} in the last 90 days.`, basis: "record", detail: "From the reviews Selestial last read from your Google Business Profile." }];
    const quote = (r: Doc<"googleReviews">) => line(r.comment ?? "", 220);
    for (const r of rows.filter((r) => r.stars >= 4 && quote(r).length >= 30).slice(0, 4)) findings.push({ statement: `"${quote(r)}"`, basis: "customer_words", detail: `A ${r.stars}-star Google review, ${month(r.createdAt)}. A customer's own words: quote it only as written.` });
    for (const r of rows.filter((r) => r.stars <= 3 && quote(r).length >= 20).slice(0, 2)) findings.push({ statement: `"${quote(r)}"`, basis: "customer_words", detail: `A ${r.stars}-star Google review, ${month(r.createdAt)}. Worth fixing before an ad promises otherwise.` });
    const id = await saveResearch(ctx, { companyId: ctx.companyId, kind: "google_reviews", title: "Your Google reviews", findings, state: "ready", untrusted: true, observedAt: now, createdBy: ctx.member._id, createdAt: now }, "kind");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_gathered", actor: byMember(ctx), subject: { table: "marketingResearch", id }, data: { kind: "google_reviews" } });
    return id;
  },
});

const BRIEF_BASIS: Record<Doc<"researchBriefs">["findings"][number]["basis"], { basis: Finding["basis"]; note: string }> = {
  company_data: { basis: "record", note: "From your records." },
  advertised_starting: { basis: "web", note: "A starting price advertised on a public page." },
  firm_published: { basis: "web", note: "A price published on a public page." },
  estimated: { basis: "estimate", note: "An estimate." },
  ai_inference: { basis: "estimate", note: "Inferred, not found: treat it as a guess." },
};

/** A research brief already run (for services) becomes research Marketing can use. Once per brief. */
export const adoptBrief = managerMutation({
  fullPlan: true,
  args: { briefId: v.id("researchBriefs") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const brief = await ctx.db.get(args.briefId);
    if (!brief || brief.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (brief.state !== "ready") throw userError("That brief hasn't finished.");
    const held = (
      await ctx.db
        .query("marketingResearch")
        .withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "research_brief"))
        .take(100)
    ).find((r) => r.briefId === brief._id);
    if (held) return held._id;
    const findings: Finding[] = brief.findings.slice(0, 10).map((f) => {
      const mapped = BRIEF_BASIS[f.basis];
      return { statement: line(f.statement, 300), basis: mapped.basis, detail: line([mapped.note, f.limitation, f.geography].filter(Boolean).join(" · "), 300) };
    });
    if (!findings.length && brief.summary) for (const text of brief.summary.found.slice(0, 5)) findings.push({ statement: line(text, 300), basis: brief.mode === "web" ? "web" : "record" });
    const now = Date.now();
    const id = await ctx.db.insert("marketingResearch", { companyId: ctx.companyId, kind: "research_brief", title: line(`Research brief: ${brief.question}`, 120), findings, state: findings.length ? "ready" : "unavailable", ...(findings.length ? {} : { note: "The brief found nothing to use." }), briefId: brief._id, untrusted: brief.mode === "web", observedAt: brief.finishedAt ?? brief.createdAt, createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_gathered", actor: byMember(ctx), subject: { table: "marketingResearch", id }, data: { kind: "research_brief" } });
    return id;
  },
});

// ── What the Owner saw or has ────────────────────────────────────────────────────────────────────────

/**
 * Another company's ad, as the Owner saw it in the Meta Ad Library website. The Ad Library shows how long an ad has
 * run, not what it spent or earned: longevity is all it shows, and it is labelled that way.
 */
export const addObservation = managerMutation({
  fullPlan: true,
  args: { advertiser: v.string(), summary: v.string(), startedOn: v.string(), seenOn: v.optional(v.string()), url: v.optional(v.string()), offer: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const advertiser = line(args.advertiser, 120);
    const summary = line(args.summary, 500);
    if (advertiser.length < 2) throw userError("Name the advertiser, as the Ad Library shows it.");
    if (summary.length < 5) throw userError("Say what the ad says or shows, in your words.");
    const today = dayIn(Date.now(), ctx.company.timezone);
    const seenOn = args.seenOn?.trim() || today;
    const valid = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T12:00:00Z`));
    if (!valid(args.startedOn) || !valid(seenOn)) throw userError("Give the days as dates.");
    if (seenOn > today || args.startedOn > seenOn) throw userError("The ad can't have started after you saw it, or be seen in the future.");
    if (args.startedOn < "2015-01-01") throw userError("Check the day it started running.");
    let sourceUrl: string | undefined;
    if (args.url?.trim()) {
      const url = publicHttpsUrl(args.url);
      if (!url || !/(^|\.)facebook\.com$/.test(url.hostname)) throw userError("Paste the ad's link from the Meta Ad Library (facebook.com/ads/library), or leave it empty.");
      sourceUrl = url.toString().slice(0, 500);
    }
    const days = Math.round((Date.parse(`${seenOn}T12:00:00Z`) - Date.parse(`${args.startedOn}T12:00:00Z`)) / DAY);
    const findings: Finding[] = [
      { statement: `${advertiser}'s ad has run since ${args.startedOn}: ${days} day${days === 1 ? "" : "s"} when you saw it on ${seenOn}.`, basis: "observed", detail: "Longevity only. An ad that keeps running has kept running; the Ad Library shows no spend or results, so this isn't evidence that it works.", ...(sourceUrl ? { url: sourceUrl } : {}) },
      { statement: `What it says, as you noted it: ${summary}`, basis: "observed", detail: "Another company's ad: for understanding the market, never for copying its claims." },
    ];
    const offer = line(args.offer ?? "", 200);
    if (offer) findings.push({ statement: `Its offer: ${offer}`, basis: "observed" });
    const now = Date.now();
    const id = await ctx.db.insert("marketingResearch", { companyId: ctx.companyId, kind: "ad_library", title: line(`Ad Library: ${advertiser}`, 120), findings, state: "ready", ...(sourceUrl ? { sourceUrl } : {}), untrusted: true, observedAt: Date.parse(`${seenOn}T12:00:00Z`), createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_gathered", actor: byMember(ctx), subject: { table: "marketingResearch", id }, data: { kind: "ad_library" } });
    return id;
  },
});

export const uploadUrl = managerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireWorkspace(ctx.company);
    return ctx.storage.generateUploadUrl();
  },
});

/** A file the Owner adds (a flyer, a brand guide, a competitor's mailer). Kept as given; Marketing reads only the Owner's note. */
export const addUpload = managerMutation({
  fullPlan: true,
  args: { storageId: v.id("_storage"), title: v.string(), note: v.string() },
  handler: async (ctx, args): Promise<{ id: Id<"marketingResearch"> } | { refused: string }> => {
    requireWorkspace(ctx.company);
    // Only a file just uploaded that no record keeps: never another company's file taken by its id.
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) throw userError("That file didn't finish uploading. Try again.");
    const title = line(args.title, 120);
    if (title.length < 2) throw userError("Give the file a name.");
    if (!UPLOAD_TYPES.has(meta.contentType ?? "") || meta.size > UPLOAD_MAX) {
      // Answered rather than thrown, so that throwing the file away is not rolled back with the refusal.
      await ctx.storage.delete(args.storageId);
      return { refused: "Add a PNG, JPEG, WebP, PDF, text or CSV file of 10 MB or less." };
    }
    const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "document", source: "marketing.research", companyId: ctx.companyId, fromLink: false });
    if ("refused" in admitted) {
      await ctx.storage.delete(args.storageId);
      return { refused: admitted.refused };
    }
    const note = line(args.note, 1000);
    const now = Date.now();
    const id = await ctx.db.insert("marketingResearch", {
      companyId: ctx.companyId,
      kind: "upload",
      title,
      findings: [{ statement: note || `You added "${title}".`, basis: "owner", detail: "Your note on the file. The file is kept as you gave it; Marketing doesn't read its contents." }],
      state: "ready",
      storageId: args.storageId,
      untrusted: true,
      observedAt: now,
      createdBy: ctx.member._id,
      createdAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_gathered", actor: byMember(ctx), subject: { table: "marketingResearch", id }, data: { kind: "upload" } });
    return { id };
  },
});

export const remove = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { researchId: v.id("marketingResearch") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.researchId);
    if (row.storageId) await ctx.storage.delete(row.storageId);
    await ctx.db.delete(row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.research_removed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kind: row.kind } });
    return null;
  },
});

// ── Background research, with visible steps ──────────────────────────────────────────────────────────

/** Ends a research run that won't finish on its own: failed, with why, at the step it had reached. */
async function endRun(ctx: MutationCtx, run: Doc<"marketingRuns">, why: string, now: number) {
  const reached = Math.max(0, run.steps.findIndex((s) => s.state === "running"));
  await ctx.db.patch(run._id, { state: "failed", steps: stepped(run.steps, reached, "failed", now, why), error: why.slice(0, 300), finishedAt: now });
}

/**
 * Each request is its own run, so each counts toward the daily limit: asking again for the same check or the same
 * words is another use of the page fetch or of the shared Google Ads developer token. Asking while the same work is
 * still under way finds that run and starts nothing.
 */
async function startRun(ctx: Ctx, key: string, labels: readonly string[]) {
  const now = Date.now();
  const held = await ctx.db
    .query("marketingRuns")
    .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key))
    .order("desc")
    .first();
  if (held && (held.state === "queued" || held.state === "running")) {
    if (now - (held.startedAt ?? held.queuedAt) < RUN_STALE_MS) return { runId: held._id, repeated: true };
    await endRun(ctx, held, "It stopped without finishing.", now);
  }
  await underCap(ctx, ctx.companyId, now);
  const steps = stepped(waitingSteps(labels, now), 0, "running", now);
  return { runId: await ctx.db.insert("marketingRuns", { companyId: ctx.companyId, kind: "research", key, state: "running", steps, origin: "member", requestedBy: ctx.member._id, attempts: 1, queuedAt: now, startedAt: now }), repeated: false };
}

/**
 * A keyword ideas job that will never run (Google disconnected, its access gone, or given up on) ends its research
 * run as failed, which would otherwise stay running for good. Called where Google jobs are cancelled or fail
 * (google.ts stopConnection, googleWork.ts finish); any other kind of job is left alone.
 */
export async function keywordJobEnded(ctx: MutationCtx, job: Doc<"googleJobs">, why: string | undefined): Promise<void> {
  if (job.kind !== "marketing_keywords") return;
  let runId: unknown;
  try {
    runId = (JSON.parse(job.payload) as { runId?: unknown }).runId;
  } catch {
    return;
  }
  const id = typeof runId === "string" ? ctx.db.normalizeId("marketingRuns", runId) : null;
  const run = id ? await ctx.db.get(id) : null;
  if (!run || run.companyId !== job.companyId || run.kind !== "research" || (run.state !== "queued" && run.state !== "running")) return;
  await endRun(ctx, run, `No keyword ideas came back: ${line(why ?? "Google wasn't asked.", 200)}`, Date.now());
}

/** Checks the company's own website or booking page: one GET per hop, HTTPS on a public name only. */
export const startSiteCheck = managerMutation({
  fullPlan: true,
  args: { url: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireAgent(ctx.company);
    const setup = await setupOf(ctx, ctx.companyId);
    const booking = await bookingPageUrl(ctx, ctx.companyId);
    const target = args.url?.trim() || setup?.website || booking;
    if (!target) throw userError("Add your website in Marketing's Playbook, or give an address to check.");
    const url = publicHttpsUrl(target);
    if (!url) throw userError("Only a public https:// address can be checked, like https://yourcompany.com.");
    const started = await startRun(ctx, `site_check:${url.host}${url.pathname}`.slice(0, 200), SITE_STEPS);
    if (!started.repeated) await ctx.scheduler.runAfter(0, internal.marketingResearch.siteCheck, { runId: started.runId, url: url.toString(), bookingUrl: booking });
    return started;
  },
});

export const siteCheck = internalAction({
  args: { runId: v.id("marketingRuns"), url: v.string(), bookingUrl: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const host = new URL(args.url).host;
    try {
      const out = await checkPage(args.url, { bookingUrl: args.bookingUrl });
      await ctx.runMutation(internal.marketingResearch.finishResearch, { runId: args.runId, kind: "site_check", title: `Website check: ${host}`, findings: out.findings, sourceUrl: args.url, note: null });
    } catch (error) {
      const note = error instanceof SiteCheckError ? error.message : `${host} couldn't be checked just now. Try again later.`;
      await ctx.runMutation(internal.marketingResearch.finishResearch, { runId: args.runId, kind: "site_check", title: `Website check: ${host}`, findings: [], sourceUrl: args.url, note });
    }
    return null;
  },
});

/** Keyword ideas from Google's Keyword Planner, read through the company's Google Ads connection. Changes nothing. */
export const startKeywordIdeas = managerMutation({
  fullPlan: true,
  args: { seeds: v.array(v.string()) },
  handler: async (ctx, args) => {
    requireAgent(ctx.company);
    const seeds = [...new Set(args.seeds.map((s) => line(s, 80).toLowerCase()).filter((s) => s.length >= 2))].slice(0, 10);
    if (!seeds.length) throw userError("Give at least one word or phrase people might search for, like house cleaning.");
    const access = await keywordAccess(ctx, ctx.companyId);
    if (!access.ok) throw userError(access.why);
    const started = await startRun(ctx, `keyword_ideas:${[...seeds].sort().join("|")}`.slice(0, 200), KEYWORD_STEPS);
    if (!started.repeated) await enqueue(ctx, { companyId: ctx.companyId, connectionId: access.connection._id, kind: "marketing_keywords", key: `marketing_keywords:${started.runId}:${Date.now()}`, payload: { runId: started.runId, accountId: access.account.externalId, loginCustomerId: access.account.detail, seeds }, requestedBy: ctx.member._id });
    return started;
  },
});

/** Background research finished: its findings saved as untrusted, or why it couldn't be done. */
export const finishResearch = internalMutation({
  args: { runId: v.id("marketingRuns"), kind: literals(RESEARCH_KINDS), title: v.string(), findings: v.array(findingValidator), sourceUrl: v.union(v.string(), v.null()), note: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "running") return null;
    const now = Date.now();
    const ok = args.note === null;
    const kind: ResearchKind = args.kind;
    const id = await saveResearch(
      ctx,
      { companyId: run.companyId, kind, title: line(args.title, 120), findings: args.findings.slice(0, 50).map((f) => ({ ...f, statement: f.statement.slice(0, 400), ...(f.detail ? { detail: f.detail.slice(0, 300) } : {}) })), state: ok ? "ready" : "unavailable", ...(args.note ? { note: args.note.slice(0, 300) } : {}), ...(args.sourceUrl ? { sourceUrl: args.sourceUrl.slice(0, 500) } : {}), untrusted: true, runId: run._id, observedAt: now, ...(run.requestedBy ? { createdBy: run.requestedBy } : {}), createdAt: now },
      args.sourceUrl ? "source" : "none",
    );
    const last = run.steps.length - 1;
    const steps: Step[] = ok ? stepped(run.steps, last, "done", now, `${args.findings.length} finding${args.findings.length === 1 ? "" : "s"}.`) : stepped(run.steps, Math.max(0, run.steps.findIndex((s) => s.state === "running")), "failed", now, args.note ?? undefined);
    await ctx.db.patch(run._id, { state: ok ? "complete" : "failed", steps, finishedAt: now, ...(ok ? { result: `${args.findings.length} finding${args.findings.length === 1 ? "" : "s"}.` } : { error: args.note!.slice(0, 300) }) });
    await recordEvent(ctx, { companyId: run.companyId, type: "marketing.research_gathered", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingResearch", id }, data: { kind, ok } });
    return null;
  },
});
