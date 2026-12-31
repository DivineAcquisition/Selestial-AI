/**
 * Reading the owner's own website during setup (lib/setup/website.ts holds the rules).
 *
 * The Owner starts a read; a background action finds every page of that one site (its sitemaps, and the links on each
 * page it reads: lib/setup/crawl.ts), reads them several at a time and records them as it goes, then the rules (and the
 * model, when available) suggest facts. The most useful pages also become drafts in Company Knowledge once the
 * workspace is built: an agent uses none of them until a person approves it. Suggestions are saved as found,
 * never as confirmed; the owner confirms them in setup. The first completed read is free and is the only
 * one offered in setup; a read that failed or was stopped does not count.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { companyQuery, ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { foundFact, stateFact } from "./lib/setup/facts";
import { kindOf, MAX_TAUGHT, MAX_TAUGHT_CHARS, repeatedLines, TEACHING, withoutLines } from "./lib/setup/crawl";
import { readSite } from "./lib/setup/readSite";
import { extract, sameSite, startOf, type Extraction, type Page } from "./lib/setup/website";
import { isFullPlan } from "./lib/billing/catalog";
import { verifiedPlan } from "./lib/billing/access";
import { createEntry, starterCollection } from "./lib/knowledge/store";
import { saveReady } from "./knowledgeSources";
import type { Fetcher } from "./lib/web/fetchPublic";
import { readWithModel } from "./lib/setup/websiteModel";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";

let fetcher: Fetcher | null = null;

/** Tests only: every request the reader makes goes here instead of the network. */
export function setWebsiteFetchForTests(next: Fetcher | null) {
  fetcher = next;
}
const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);

async function latest(ctx: { db: import("./_generated/server").QueryCtx["db"] }, companyId: Id<"companies">) {
  return ctx.db
    .query("websiteReads")
    .withIndex("by_company_started", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
}

/** The latest read of the company's website, as the setup screen shows it. */
export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const row = await latest(ctx, ctx.companyId);
    if (!row) return null;
    const read = row.pages.filter((page) => page.ok).length;
    return {
      readId: row._id,
      host: row.host,
      status: row.status,
      /** The newest few, for the screen to show the read happening; the counts say the rest. */
      pages: row.pages.slice(-6),
      read,
      known: Math.max(row.known ?? 0, row.pages.length),
      unread: row.pages.filter((page) => !page.ok).slice(0, 10),
      left: row.left ?? null,
      taught: row.taught?.pages ?? null,
      services: row.services, found: row.found, reader: row.reader, free: row.free, problem: row.problem ?? null, startedAt: row.startedAt,
      finishedAt: row.finishedAt ?? null,
    };
  },
});

/** How many completed reads setup allows a company: the first, and two corrections. */
export const MAX_COMPLETED_READS = 3;

/**
 * Starts reading the owner's site. Asking again while a read runs, or after one finished for the same
 * site, finds it. Reading a different site after a finished read replaces it, but only when the owner
 * confirmed that (`replace`), and at most MAX_COMPLETED_READS times. Replacing clears suggestions that
 * came from the old site and were never confirmed; anything the owner confirmed or typed is kept.
 */
export const start = ownerMutation({
  args: { url: v.string(), replace: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const site = startOf(args.url);
    if (!site.ok) throw userError(site.words);
    const previous = await latest(ctx, ctx.companyId);
    if (previous && (previous.status === "queued" || previous.status === "reading")) {
      if (sameSite(previous.host, site.label)) return { readId: previous._id, already: true, confirm: null };
      if (!args.replace) return { readId: null, already: false, confirm: { current: previous.host } };
      await ctx.db.patch(previous._id, { status: "stopped", finishedAt: Date.now(), problem: "Replaced by another address." });
    }
    if (previous && previous.status === "ready") {
      if (sameSite(previous.host, site.label)) return { readId: previous._id, already: true, confirm: null };
      if (!args.replace) return { readId: null, already: false, confirm: { current: previous.host } };
      const reads = await ctx.db
        .query("websiteReads")
        .withIndex("by_company_started", (q) => q.eq("companyId", ctx.companyId))
        .take(50);
      if (reads.filter((row) => row.status === "ready").length >= MAX_COMPLETED_READS) throw userError(`Setup has read ${MAX_COMPLETED_READS} websites for this company, which is the limit. Enter the rest of your details yourself.`);
      await clearWebsiteSuggestions(ctx, ctx.companyId);
    }
    // The address the owner typed is theirs to state.
    await stateFact(ctx, ctx.companyId, ctx.member._id, "company.website", site.label);
    await stateFact(ctx, ctx.companyId, ctx.member._id, "company.has_website", "");
    const readId = await ctx.db.insert("websiteReads", { companyId: ctx.companyId, host: site.label, start: site.start, within: site.within, status: "queued", pages: [], services: [], found: 0, reader: "rules", free: true, requestedBy: ctx.member._id, startedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.setupWebsite.run, { readId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: previous && args.replace ? "setup.website_replaced" : "setup.website_read_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { host: site.host } });
    return { readId, already: false, confirm: null };
  },
});

/**
 * The Owner has no website. A read still running stops, suggestions nobody confirmed go with it, and the answer is kept
 * so nothing asks again; giving an address later takes it back.
 */
export const none = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const previous = await latest(ctx, ctx.companyId);
    if (previous && (previous.status === "queued" || previous.status === "reading")) await ctx.db.patch(previous._id, { status: "stopped", finishedAt: Date.now(), problem: "Stopped by you." });
    await clearWebsiteSuggestions(ctx, ctx.companyId);
    await stateFact(ctx, ctx.companyId, ctx.member._id, "company.website", "");
    await stateFact(ctx, ctx.companyId, ctx.member._id, "company.has_website", "no");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.website_none", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/** Suggestions from a website the owner is replacing: unconfirmed ones go, and conflicts it raised close. Confirmed facts stay. */
async function clearWebsiteSuggestions(ctx: MutationCtx, companyId: Id<"companies">) {
  const rows = await ctx.db
    .query("companyFacts")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId))
    .take(200);
  for (const row of rows) {
    if (row.state === "found" && row.source === "website") await ctx.db.delete(row._id);
    else if (row.conflict?.source === "website") await ctx.db.patch(row._id, { conflict: undefined, updatedAt: Date.now() });
  }
}

/** Stops a read between pages. What was already read is kept. */
export const stop = ownerMutation({
  args: { readId: v.id("websiteReads") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (row.status === "queued" || row.status === "reading") await ctx.db.patch(row._id, { status: "stopped", finishedAt: Date.now(), problem: "Stopped by you." });
    return null;
  },
});

export const context = internalQuery({
  args: { readId: v.id("websiteReads") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readId);
    return row ? { companyId: row.companyId, start: row.start ?? `https://${row.host}/`, within: row.within ?? "/", status: row.status } : null;
  },
});

const pageValidator = v.object({ url: v.string(), title: v.string(), ok: v.boolean(), note: v.optional(v.string()) });

/** Records the pages just read together, and how many are known, unless the read was stopped. Returns whether to go on. */
export const pages = internalMutation({
  args: { readId: v.id("websiteReads"), pages: v.array(pageValidator), known: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readId);
    if (!row || (row.status !== "queued" && row.status !== "reading")) return false;
    const at = Date.now();
    await ctx.db.patch(row._id, { status: "reading", known: args.known, pages: [...row.pages, ...args.pages.map((page) => ({ ...page, title: page.title.slice(0, 200), at }))] });
    return true;
  },
});

const findingValidator = v.object({ key: v.string(), value: v.union(v.string(), v.array(v.string())), sourceRef: v.string() });
const serviceValidator = v.object({ name: v.string(), category: v.union(v.string(), v.null()), advertised: v.union(v.string(), v.null()), sourceRef: v.string() });

/** Saves what the read found: facts as found suggestions, services as the pages named them. */
export const finish = internalMutation({
  args: { readId: v.id("websiteReads"), ok: v.boolean(), problem: v.optional(v.string()), findings: v.array(findingValidator), services: v.array(serviceValidator), reader: v.union(v.literal("rules"), v.literal("rules_and_model")), left: v.optional(v.object({ limit: v.number(), robots: v.number() })), words: v.optional(v.array(v.object({ url: v.string(), title: v.string(), kind: v.string(), text: v.string() }))) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.readId);
    if (!row || (row.status !== "queued" && row.status !== "reading")) return null;
    let found = 0;
    if (args.ok) {
      for (const finding of args.findings) {
        const result = await foundFact(ctx, row.companyId, finding.key as Parameters<typeof foundFact>[2], finding.value, "website", finding.sourceRef);
        if (result !== "same") found += 1;
      }
    }
    await ctx.db.patch(row._id, { status: args.ok ? "ready" : "failed", services: args.ok ? args.services : [], found, reader: args.reader, ...(args.problem ? { problem: args.problem } : {}), ...(args.left ? { left: args.left } : {}), finishedAt: Date.now() });
    if (args.ok) await keepWords(ctx, row.companyId, row._id, args.words ?? []);
    await recordEvent(ctx, { companyId: row.companyId, type: args.ok ? "setup.website_read" : "setup.website_read_failed", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { host: row.host, pages: row.pages.filter((p) => p.ok).length, found } });
    return null;
  },
});

/** Keeps the useful pages' words for Company Knowledge. Those of an earlier read go: they were another website, or older. */
async function keepWords(ctx: MutationCtx, companyId: Id<"companies">, readId: Id<"websiteReads">, words: { url: string; title: string; kind: string; text: string }[]) {
  for (const old of await ctx.db.query("websitePages").withIndex("by_company_read", (q) => q.eq("companyId", companyId)).take(100)) await ctx.db.delete(old._id);
  for (const page of words.slice(0, MAX_TAUGHT)) await ctx.db.insert("websitePages", { companyId, readId, ...page, at: Date.now() });
  // The workspace is already built (the site was given, or read, afterwards): its pages follow on now.
  const setup = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
  if (setup?.build) await teachFromWebsite(ctx, companyId);
}

/**
 * Hands the website's useful pages to Company Knowledge: each becomes a source that can be read again, and one draft
 * waiting for review. No agent reads a draft; a person approves the words first. Free, once for each read, and only
 * where the plan includes Company Knowledge.
 */
export async function teachFromWebsite(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const company = await ctx.db.get(companyId);
  const read = await latest(ctx, companyId);
  if (!company || !read || read.status !== "ready" || read.taught) return 0;
  const plan = verifiedPlan(company);
  if (plan && !isFullPlan(plan)) return 0;
  const words = await ctx.db.query("websitePages").withIndex("by_company_read", (q) => q.eq("companyId", companyId).eq("readId", read._id)).take(MAX_TAUGHT);
  let made = 0;
  const now = Date.now();
  for (const page of words) {
    const key = `web:${page.url}`;
    const known = await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key)).first();
    if (known) continue;
    const label = `${page.title || "Page"} (${new URL(page.url).hostname})`.slice(0, 200);
    const sourceId = await ctx.db.insert("knowledgeSources", { companyId, kind: "web", label, status: "processing", key, url: page.url, contentType: "text/html", keepOriginal: false, addedBy: read.requestedBy, createdAt: now, updatedAt: now });
    const source = (await ctx.db.get(sourceId))!;
    const revision = await sha256(page.text);
    const extractionId = await saveReady(ctx, source, { revision, method: "html", text: page.text, sections: [], warnings: [], byModel: false, uncertain: false });
    await ctx.db.patch(sourceId, { revision, modifiedAt: now });
    const collection = await starterCollection(ctx, companyId, page.kind === "policy" ? "policies" : page.kind === "service" || page.kind === "pricing" ? "services" : page.kind === "faq" ? "communication" : "company");
    await createEntry(ctx, { companyId, collectionId: collection._id, title: (page.title || "From your website").slice(0, 100), body: page.text, origin: "web", sourceId, author: { kind: "source", sourceId }, provenance: { sourceId, extractionId, revision }, createdBy: read.requestedBy, submit: true });
    await ctx.db.patch(extractionId, { drafted: "plain", updatedAt: now });
    made += 1;
  }
  for (const page of words) await ctx.db.delete(page._id);
  await ctx.db.patch(read._id, { taught: { at: now, pages: made } });
  return made;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The pages the model reads: the home page, then the ones that say what the company does. */
function forModel(pages: Page[]): Page[] {
  const rank = (page: Page) => TEACHING.indexOf(kindOf(page.url) as (typeof TEACHING)[number]);
  const rest = pages.slice(1).map((page) => ({ page, at: kindOf(page.url) === "contact" ? 0 : rank(page) })).filter((row) => row.at >= 0);
  return [pages[0], ...rest.sort((a, b) => a.at - b.at).map((row) => row.page)].slice(0, 12);
}

function merge(rules: Extraction, model: Extraction | null): Extraction {
  if (!model) return rules;
  const findings = [...rules.findings];
  for (const finding of model.findings) if (!findings.some((row) => row.key === finding.key)) findings.push(finding);
  const services = [...rules.services];
  for (const service of model.services) if (!services.some((row) => row.name.toLowerCase() === service.name.toLowerCase())) services.push(service);
  return { findings, services: services.slice(0, 12) };
}

export const run = internalAction({
  args: { readId: v.id("websiteReads") },
  handler: async (ctx, args) => {
    const job = await ctx.runQuery(internal.setupWebsite.context, { readId: args.readId });
    if (!job || job.status !== "queued") return null;
    const fail = (problem: string) => ctx.runMutation(internal.setupWebsite.finish, { readId: args.readId, ok: false, problem, findings: [], services: [], reader: "rules" });
    const site = await readSite(go, job, (rows, known) => ctx.runMutation(internal.setupWebsite.pages, { readId: args.readId, pages: rows, known }));
    if (!site.ok) {
      if (!site.stopped) await fail(`We couldn't read your home page. ${site.note} You can enter your details yourself.`);
      return null;
    }
    const { pages, left } = site;
    const rules = extract(pages, site.host);
    const meter = usageMeter(paidAi(ctx, { payer: { companyId: job.companyId }, agent: "setup", what: "setup.website_read" }));
    const model = await readWithModel(forModel(pages), meter);
    await recordMeter(ctx, meter, { companyId: job.companyId, agent: "setup", task: "setup.website_read", feature: "setup_read" });
    const merged = merge(rules, model);
    if (merged.findings.length === 0 && merged.services.length === 0 && pages.reduce((n, page) => n + page.text.length, 0) < 400) {
      await fail("Your website builds its words inside the browser, so there was nothing here for us to read. You can enter your details yourself.");
      return null;
    }
    const repeated = repeatedLines(pages.map((page) => page.text));
    const words = pages
      .map((page) => ({ url: page.url, title: page.title, kind: kindOf(page.url), text: withoutLines(page.text, repeated).slice(0, MAX_TAUGHT_CHARS) }))
      .filter((page) => (TEACHING as readonly string[]).includes(page.kind) && page.text.length > 200)
      .sort((a, b) => TEACHING.indexOf(a.kind as (typeof TEACHING)[number]) - TEACHING.indexOf(b.kind as (typeof TEACHING)[number]))
      .slice(0, MAX_TAUGHT);
    await ctx.runMutation(internal.setupWebsite.finish, { readId: args.readId, ok: true, findings: merged.findings, services: merged.services, reader: model ? "rules_and_model" : "rules", words, ...(left.limit || left.robots ? { left } : {}) });
    return null;
  },
});
