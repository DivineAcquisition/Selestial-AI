/**
 * A web page as a Company Knowledge source (docs/knowledge/00-architecture.md, section 10).
 *
 * An Owner or Manager gives the address of one public page (their own FAQ, a policy page). Selestial reads that one
 * page, as text, through the same safe reader setup uses (lib/web/fetchPublic.ts): https only, every DNS answer
 * public, redirects only within the same site, HTML only, size and time limits. Nothing on the page is followed or
 * obeyed. Reading is free; drafting entries from it costs what drafting from any document costs.
 *
 * "Read again" re-reads it: unchanged text changes nothing; changed text is handled like a changed Drive file; a
 * page that is gone (404 or 410) stops the source like a deleted file, holding the approved entries made from it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { managerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { htmlToText } from "./lib/knowledge/extract";
import { SOURCE_GONE } from "./lib/knowledge/schema";
import { collectionFor, ensureWorkspace } from "./lib/knowledge/store";
import { normalizePage } from "./lib/knowledge/web";
import { allow } from "./lib/rateLimit";
import { fetchPublicPage, type Fetcher } from "./lib/web/fetchPublic";
import { applyPlain, askGoAhead, releaseHolds, saveReady, stopSource } from "./knowledgeSources";

const USER_AGENT = "SelestialKnowledge/1.0 (reads one page a company chose to teach from)";
const MIN_TEXT = 40;
const MAX_TEXT = 200_000;

let fetcher: Fetcher | null = null;
/** Tests only: every request the reader makes goes here instead of the network. */
export function setKnowledgeWebFetchForTests(next: Fetcher | null) {
  fetcher = next;
}
const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const add = managerMutation({
  fullPlan: true,
  args: { url: v.string(), collectionId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = normalizePage(args.url);
    if (!page.ok) throw userError(page.words);
    await ensureWorkspace(ctx, ctx.companyId);
    const collection = args.collectionId ? await collectionFor(ctx, ctx.companyId, args.collectionId) : null;
    const key = `web:${page.url}`;
    const same = (await ctx.db.query("knowledgeSources").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).take(10)).find((row) => !SOURCE_GONE.includes(row.status));
    if (same) return { sourceId: same._id, duplicate: true };
    if (!(await allow(ctx, `knowledge.web:${ctx.companyId}`, 30, 60 * 60 * 1000))) throw userError("That's a lot of pages in an hour. Try again later.");
    const now = Date.now();
    const sourceId = await ctx.db.insert("knowledgeSources", { companyId: ctx.companyId, kind: "web", label: page.label, status: "queued", key, url: page.url, contentType: "text/html", keepOriginal: false, collectionId: collection?._id, addedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.source_added", actor: byMember(ctx), subject: { table: "knowledgeSources", id: sourceId }, data: { kind: "web" } });
    await ctx.scheduler.runAfter(0, internal.knowledgeWeb.read, { sourceId });
    return { sourceId, duplicate: false };
  },
});

/** Reads the page again. Free; unchanged text changes nothing. */
export const readAgain = managerMutation({
  fullPlan: true,
  args: { sourceId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgeSources", args.sourceId);
    const source = id ? await ctx.db.get(id) : null;
    if (!source || source.companyId !== ctx.companyId || source.kind !== "web") notFound();
    if (source.status === "removed") throw userError("This page was removed from Company knowledge. Add it again to read it.");
    if (source.status === "queued" || source.status === "processing") return null;
    if (!(await allow(ctx, `knowledge.web:${ctx.companyId}`, 30, 60 * 60 * 1000))) throw userError("That's a lot of pages in an hour. Try again later.");
    await ctx.db.patch(source._id, { status: "queued", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.knowledgeWeb.read, { sourceId: source._id });
    return null;
  },
});

export const toRead = internalQuery({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.kind !== "web" || source.status !== "queued" || !source.url) return null;
    return { url: source.url, host: new URL(source.url).hostname };
  },
});

export const read = internalAction({
  args: { sourceId: v.id("knowledgeSources") },
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runQuery(internal.knowledgeWeb.toRead, args);
    if (!job) return null;
    if (!(await ctx.runMutation(internal.knowledgeSources.markProcessing, args))) return null;
    try {
      await readPage(ctx, args.sourceId, job);
    } catch {
      // A body that stops mid-way, or a malformed redirect: the page is tried again later, never left "processing".
      await ctx.runMutation(internal.knowledgeWeb.notRead, { sourceId: args.sourceId, note: "The page couldn't be read just now. Try again later.", gone: false });
    }
    return null;
  },
});

async function readPage(ctx: ActionCtx, sourceId: Id<"knowledgeSources">, job: { url: string; host: string }): Promise<void> {
  const result = await fetchPublicPage(go, new URL(job.url), { site: job.host, userAgent: USER_AGENT });
  if (!result.ok) {
    await ctx.runMutation(internal.knowledgeWeb.notRead, { sourceId, note: result.note, gone: result.status === 404 || result.status === 410 });
    return;
  }
  const { text, title } = htmlToText(result.html);
  const clean = text.trim();
  if (clean.length < MIN_TEXT) {
    await ctx.runMutation(internal.knowledgeWeb.notRead, { sourceId, note: "The page has almost no text Selestial can read. It may build its words with JavaScript: copy its text and paste it instead.", gone: false, unsupported: true });
    return;
  }
  const cut = clean.length > MAX_TEXT;
  const body = clean.slice(0, MAX_TEXT);
  await ctx.runMutation(internal.knowledgeWeb.pageRead, { sourceId, text: body, title: title ?? null, revision: await sha256(body), warnings: cut ? ["The page was long, so only its first part was read."] : [] });
}

export const notRead = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), note: v.string(), gone: v.boolean(), unsupported: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "processing") return null;
    const readBefore = (await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).take(5)).length > 0;
    // Gone from the web: stopped like a deleted file. Approved entries from it wait for a person to keep or archive.
    if (args.gone && readBefore) {
      await stopSource(ctx, source, "deleted", "source_deleted");
      await ctx.db.patch(source._id, { statusNote: "The page is gone from the website. Entries from it were paused." });
      await recordEvent(ctx, { companyId: source.companyId, type: "knowledge.source_lost", actor: { kind: "system" }, subject: { table: "knowledgeSources", id: source._id }, data: { kind: "web" } });
      return null;
    }
    // A page read before that can't be reached now keeps its entries as they are; the person can try again.
    const status = args.unsupported ? "unsupported" : readBefore ? "temporary_error" : "failed";
    await ctx.db.patch(source._id, { status, statusNote: `${args.note}${readBefore && !args.unsupported ? " What was read before is kept." : ""}`.slice(0, 400), updatedAt: Date.now() });
    return null;
  },
});

export const pageRead = internalMutation({
  args: { sourceId: v.id("knowledgeSources"), text: v.string(), title: v.union(v.string(), v.null()), revision: v.string(), warnings: v.array(v.string()) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId);
    if (!source || source.status !== "processing") return null;
    const previous = await ctx.db.query("knowledgeExtractions").withIndex("by_company_source", (q) => q.eq("companyId", source.companyId).eq("sourceId", source._id)).order("desc").first();
    const now = Date.now();
    if (previous && previous.revision === args.revision && previous.status === "ready" && previous.text !== undefined) {
      await ctx.db.patch(source._id, { status: "ready", statusNote: undefined, syncedAt: now, updatedAt: now });
      const released = await releaseHolds(ctx, (await ctx.db.get(source._id))!);
      await recordEvent(ctx, { companyId: source.companyId, type: "knowledge.source_synced", actor: { kind: "system" }, subject: { table: "knowledgeSources", id: source._id }, data: { changed: false, released } });
      return null;
    }
    const changed = previous !== null && previous.revision !== args.revision;
    const extractionId: Id<"knowledgeExtractions"> = await saveReady(ctx, source, { revision: args.revision, method: "html", text: args.text, sections: [], warnings: args.warnings, byModel: false, uncertain: false });
    await ctx.db.patch(source._id, { revision: args.revision, modifiedAt: now, ...(args.title && !previous ? { label: `${args.title.trim().slice(0, 120)} (${new URL(source.url!).hostname})` } : {}) });
    const released = await releaseHolds(ctx, (await ctx.db.get(source._id))!);
    if (changed && previous?.drafted === "plain") await applyPlain(ctx, (await ctx.db.get(source._id))!, (await ctx.db.get(extractionId))!, {});
    else if (changed && previous?.drafted === "selestial") {
      await ctx.db.patch(source._id, { statusNote: "The page changed since its drafts were made. Draft again to prepare the changes; approved entries keep their current words until you approve the new versions." });
      await askGoAhead(ctx, (await ctx.db.get(source._id))!, { needs: "drafting", credits: 1, revision: args.revision });
    }
    await recordEvent(ctx, { companyId: source.companyId, type: "knowledge.source_synced", actor: { kind: "system" }, subject: { table: "knowledgeSources", id: source._id }, data: { changed, released } });
    return null;
  },
});
