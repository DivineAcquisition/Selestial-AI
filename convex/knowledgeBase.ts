/**
 * Company Knowledge: the Library, entries and their versions, collections and the Needs review queue
 * (docs/knowledge/00-architecture.md). Every read is filtered by the person's role before it leaves Convex;
 * an entry they may not read is "Not found.", the same as one that does not exist.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { companyMutation, companyQuery, managerMutation } from "./lib/builders";
import { notAllowed, notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, type Role } from "./lib/roles";
import { clientsNamed } from "./lib/clients/directory";
import { SERVICE_STATUS } from "./lib/services/schema";
import { literals } from "./lib/statuses";
import { ACCESS_LABELS, defaultsFor, KIND_LABELS, READER_LABELS } from "./lib/knowledge/collections";
import { ACCESS_LEVELS, appliesToValidator, ENTRY_KINDS, KNOWLEDGE_READERS, type AccessLevel } from "./lib/knowledge/schema";
import {
  approveVersion,
  archiveEntry,
  canApprove,
  canRead,
  clean,
  collectionFor,
  createEntry,
  ensureWorkspace,
  isLive,
  keepHeld,
  LIMITS,
  normalizeAppliesTo,
  readableEntry,
  rebuildPassages,
  rejectVersion,
  restoreEntry,
  saveDraft,
  stricter,
  submitDraft,
  syncReviewAccess,
  versionOf,
} from "./lib/knowledge/store";
import { TEMPLATES } from "./lib/knowledge/templates";

type Ctx = QueryCtx & { companyId: Id<"companies">; role: Role };

/**
 * Review items that keep someone's own words, which the version made from them repeats as its quote: what Selestial
 * answered the person who corrected it (at their role's level, lib/knowledge/improve.ts), a client's unanswered
 * question, a reply to a client or a cleaner's suggestion.
 */
const QUOTED: readonly Doc<"knowledgeReviews">["kind"][] = ["correction", "gap", "suggestion"];

async function collections(ctx: Ctx) {
  return (await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", ctx.companyId)).take(LIMITS.collections)).sort((a, b) => a.order - b.order);
}

async function scopeLabels(ctx: QueryCtx, entry: Doc<"knowledgeEntries">) {
  const out: string[] = [];
  for (const id of entry.appliesTo.serviceIds ?? []) out.push((await ctx.db.get(id))?.name ?? "A removed service");
  for (const id of entry.appliesTo.customerIds ?? []) out.push((await ctx.db.get(id))?.name ?? "A removed client");
  for (const id of entry.appliesTo.propertyIds ?? []) {
    const property = await ctx.db.get(id);
    out.push(property ? (property.label ?? property.address.line1) : "A removed property");
  }
  for (const area of entry.appliesTo.areas ?? []) out.push(area);
  return out;
}

function stateOf(entry: Doc<"knowledgeEntries">): { key: string; label: string; tone: "success" | "warning" | "info" | "neutral" | "error" } {
  if (entry.status === "archived") return { key: "archived", label: "Archived", tone: "neutral" };
  if (entry.hold) return { key: "paused", label: "Paused: source unavailable", tone: "error" };
  if (entry.status === "approved" && entry.pendingVersion) return { key: "changes", label: "Approved, changes in review", tone: "warning" };
  if (entry.status === "approved") {
    if (entry.effectiveUntil !== undefined && entry.effectiveUntil <= Date.now()) return { key: "expired", label: "Expired", tone: "neutral" };
    if (entry.effectiveFrom !== undefined && entry.effectiveFrom > Date.now()) return { key: "scheduled", label: "Approved, starts later", tone: "info" };
    return { key: "approved", label: "Approved", tone: "success" };
  }
  if (entry.status === "in_review") return { key: "in_review", label: "In review", tone: "warning" };
  return { key: "draft", label: entry.template ? "Starting point, not approved" : "Draft", tone: "info" };
}

async function row(ctx: QueryCtx, entry: Doc<"knowledgeEntries">, names: Map<string, string>) {
  const shown = await versionOf(ctx, entry, entry.liveVersion ?? entry.latestVersion);
  return {
    id: entry._id,
    title: entry.title,
    summary: shown?.summary ?? "",
    collectionId: entry.collectionId,
    collection: names.get(entry.collectionId) ?? "",
    kind: entry.kind,
    kindLabel: KIND_LABELS[entry.kind],
    state: stateOf(entry),
    access: entry.access,
    accessLabel: ACCESS_LABELS[entry.access],
    agents: entry.agents,
    external: entry.external,
    scope: await scopeLabels(ctx, entry),
    origin: entry.origin,
    template: entry.template ?? null,
    updatedAt: entry.updatedAt,
  };
}

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────

/** The workspace frame: collections with counts, what needs review, and what this person may do. */
export const workspace = companyQuery({
  args: {},
  handler: async (ctx) => {
    const list = await collections(ctx);
    const counts = new Map<string, number>();
    const entries: Doc<"knowledgeEntries">[] = [];
    for (const status of ["approved", "draft", "in_review"] as const) entries.push(...(await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(1000)));
    let approved = 0;
    for (const entry of entries) {
      if (!canRead(ctx.role, entry.access)) continue;
      counts.set(entry.collectionId, (counts.get(entry.collectionId) ?? 0) + 1);
      if (isLive(entry)) approved += 1;
    }
    const reviews = (await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).take(500)).filter((r) => canRead(ctx.role, r.access));
    return {
      started: list.length > 0,
      collections: list.filter((c) => !c.archivedAt).map((c) => ({ id: c._id, name: c.name, description: c.description ?? "", starter: c.starter ?? null, count: counts.get(c._id) ?? 0 })),
      archivedCollections: list.filter((c) => c.archivedAt).map((c) => ({ id: c._id, name: c.name })),
      approved,
      total: [...counts.values()].reduce((a, b) => a + b, 0),
      needsReview: reviews.length,
      blocking: reviews.filter((r) => r.priority === "blocking").length,
      canApprove: isManager(ctx.role),
      canManageSources: isManager(ctx.role),
      role: ctx.role,
      readers: KNOWLEDGE_READERS.map((id) => ({ id, label: READER_LABELS[id] })),
      kinds: ENTRY_KINDS.map((id) => ({ id, label: KIND_LABELS[id] })),
      accessLevels: ACCESS_LEVELS.filter((level) => canRead(ctx.role, level)).map((id) => ({ id, label: ACCESS_LABELS[id] })),
    };
  },
});

/** The Library: entries this person may read, filtered by collection, state and words. */
export const library = companyQuery({
  args: {
    collectionId: v.optional(v.string()),
    state: v.optional(v.union(v.literal("all"), v.literal("approved"), v.literal("draft"), v.literal("in_review"), v.literal("attention"), v.literal("archived"))),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const names = new Map((await collections(ctx)).map((c) => [c._id as string, c.name]));
    const words = args.search?.trim().slice(0, 200) ?? "";
    let rows: Doc<"knowledgeEntries">[];
    if (words) {
      // Titles first, then passages of live words; drafts are found by their title.
      const byTitle = await ctx.db.query("knowledgeEntries").withSearchIndex("search_title", (q) => q.search("title", words).eq("companyId", ctx.companyId)).take(60);
      const byText = [];
      for (const access of ACCESS_LEVELS.filter((level) => canRead(ctx.role, level))) {
        for (const passage of await ctx.db.query("knowledgePassages").withSearchIndex("search_text", (q) => q.search("text", words).eq("companyId", ctx.companyId).eq("access", access)).take(40)) {
          const entry = await ctx.db.get(passage.entryId);
          if (entry) byText.push(entry);
        }
      }
      const seen = new Set<string>();
      rows = [...byTitle, ...byText].filter((e) => (seen.has(e._id) ? false : (seen.add(e._id), true)));
    } else {
      // Only what this view can show: entries put away long ago must not stand in front of the ones in use.
      rows = [];
      for (const status of args.state === "archived" ? (["archived"] as const) : (["approved", "draft", "in_review"] as const)) rows.push(...(await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).order("desc").take(1000)));
      rows.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    const state = args.state ?? "all";
    const out = [];
    for (const entry of rows) {
      if (!canRead(ctx.role, entry.access)) continue;
      if (args.collectionId && entry.collectionId !== args.collectionId) continue;
      if (state === "archived" ? entry.status !== "archived" : entry.status === "archived") continue;
      if (state === "approved" && !(entry.status === "approved" && !entry.hold)) continue;
      if (state === "draft" && entry.status !== "draft") continue;
      if (state === "in_review" && !(entry.status === "in_review" || entry.pendingVersion)) continue;
      if (state === "attention" && !(entry.hold || entry.pendingVersion || entry.status === "in_review")) continue;
      out.push(await row(ctx, entry, names));
      if (out.length >= 300) break;
    }
    return out;
  },
});

/**
 * One entry: its live words, its working draft, its versions, source, reviews and recent use. The source (its label,
 * kind, status, link and revision) is the Owner's and Managers' only: below Manager it is null.
 */
export const entry = companyQuery({
  args: { entryId: v.string() },
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    const names = new Map((await collections(ctx)).map((c) => [c._id as string, c.name]));
    const versions = await ctx.db.query("knowledgeVersions").withIndex("by_company_entry_version", (q) => q.eq("companyId", ctx.companyId).eq("entryId", entry._id)).order("desc").take(50);
    const live = entry.liveVersion ? versions.find((x) => x.version === entry.liveVersion) ?? null : null;
    const latest = versions.find((x) => x.version === entry.latestVersion) ?? null;
    const working = latest && (latest.state === "draft" || latest.state === "in_review") ? latest : null;
    // Sources are the Owner's and Managers': others see none (knowledgeSources.list), here too.
    const manager = isManager(ctx.role);
    const found = manager && entry.sourceId ? await ctx.db.get(entry.sourceId) : null;
    const source = found && found.companyId === ctx.companyId ? found : null;
    const items = await ctx.db.query("knowledgeReviews").withIndex("by_company_entry", (q) => q.eq("companyId", ctx.companyId).eq("entryId", entry._id)).take(50);
    const open = items.filter((r) => r.status === "open");
    // A review can be stricter than its entry ("Remember this" keeps Selestial's original answer to the Owner), so
    // each one is shown only to who may read it, and the draft's quote is held back while one is hidden. A quote
    // copied from an item that keeps someone's words stays at that item's level for good: approving or sending the
    // entry back closes the item, but the words are no less theirs.
    const reviews = open.filter((r) => canRead(ctx.role, r.access));
    const quoteHidden = reviews.length !== open.length || items.some((r) => QUOTED.includes(r.kind) && !canRead(ctx.role, r.access));
    const uses = await ctx.db.query("knowledgeUses").withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(400);
    const cited = uses.filter((u) => u.cited.some((c) => c.entryId === entry._id));
    const memberName = async (id: Id<"members"> | undefined) => (id ? ((await ctx.db.get(id))?.name ?? "A former member") : null);
    const author = async (a: Doc<"knowledgeVersions">["author"]) => (a.kind === "member" ? await memberName(a.memberId) : a.kind === "selestial" ? "Selestial" : a.kind === "cleaner" ? "A cleaner's suggestion" : "From its source");
    const shape = async (x: Doc<"knowledgeVersions">) => ({ version: x.version, title: x.title, summary: x.summary, body: x.body, state: x.state, revision: x.revision, author: await author(x.author), notes: x.notes ?? null, note: x.note ?? null, decidedBy: await memberName(x.decidedBy), decidedAt: x.decidedAt ?? null, createdAt: x.createdAt, provenance: x.provenance ? { revision: manager ? (x.provenance.revision ?? null) : null, quote: quoteHidden ? null : (x.provenance.quote ?? null), record: x.provenance.record ?? null } : null });
    const mayApprove = canApprove(ctx.role, entry.access);
    return {
      ...(await row(ctx, entry, names)),
      appliesTo: entry.appliesTo,
      /** Labels for the chosen clients and properties, which are not in the scope choices until searched. */
      chosen: [
        ...(await Promise.all((entry.appliesTo.customerIds ?? []).map(async (id) => ({ value: id as string, label: (await ctx.db.get(id))?.name ?? "A removed client" })))),
        ...(await Promise.all((entry.appliesTo.propertyIds ?? []).map(async (id) => { const p = await ctx.db.get(id); return { value: id as string, label: p ? (p.label ?? p.address.line1) : "A removed property" }; }))),
      ],
      effectiveFrom: entry.effectiveFrom ?? null,
      effectiveUntil: entry.effectiveUntil ?? null,
      reviewEveryDays: entry.reviewEveryDays ?? null,
      reviewDueAt: entry.reviewDueAt ?? null,
      hold: entry.hold ?? null,
      detached: entry.detachedAt !== undefined,
      live: live ? await shape(live) : null,
      working: working ? await shape(working) : null,
      versions: await Promise.all(versions.map(async (x) => ({ version: x.version, state: x.state, title: x.title, author: await author(x.author), decidedBy: await memberName(x.decidedBy), decidedAt: x.decidedAt ?? null, createdAt: x.createdAt }))),
      source: source
        ? { id: source._id, kind: source.kind, label: source.label, status: source.status, link: source.drive?.link ?? source.url ?? null, revision: source.revision ?? null, syncedAt: source.syncedAt ?? null, keepOriginal: source.keepOriginal }
        : null,
      reviews: reviews.map((r) => ({ id: r._id, kind: r.kind, detail: r.detail })),
      usage: { count: cited.length, readers: [...new Set(cited.map((u) => u.reader))].map((r) => READER_LABELS[r]), lastAt: cited[0]?.at ?? null },
      can: { edit: entry.status !== "archived", approve: mayApprove, settings: mayApprove, archive: mayApprove },
      createdBy: await memberName(entry.createdBy),
      createdAt: entry.createdAt,
    };
  },
});

/** One version's words, to read or compare. */
export const version = companyQuery({
  args: { entryId: v.string(), version: v.number() },
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    const row = await versionOf(ctx, entry, args.version);
    if (!row) notFound();
    return { version: row.version, title: row.title, summary: row.summary, body: row.body, state: row.state, createdAt: row.createdAt };
  },
});

const REVIEW_TITLES: Record<Doc<"knowledgeReviews">["kind"], string> = {
  proposal: "New entry to approve",
  revision: "Changes to an approved entry",
  source_lost: "Its source is gone",
  conflict: "Two entries disagree",
  duplicate: "Possible duplicate",
  gap: "Selestial couldn't answer",
  policy_proposal: "A document differs from a Playbook",
  correction: "A correction to remember",
  suggestion: "A suggested instruction",
  review_due: "Due for review",
  source_changed: "A source changed: go-ahead needed",
};

/** Items settled by deciding their entry (approve, send back, keep or archive), not by resolving the item. */
const ENTRY_DECIDES = (r: Doc<"knowledgeReviews">) => r.kind === "proposal" || r.kind === "revision" || r.kind === "source_lost" || ((r.kind === "correction" || r.kind === "suggestion") && r.entryId !== undefined);

const HOLD_WORDS: Record<NonNullable<Doc<"knowledgeEntries">["hold"]>["reason"], string> = {
  source_deleted: "The file was deleted from its source.",
  source_access_lost: "Selestial lost access to the file.",
  source_disconnected: "The connection to its source was turned off.",
  source_removed: "Someone removed the source from Company knowledge.",
};

/** Needs review: open items this person may see, blocking first. Closed items for the record, words already redacted by access. */
export const reviews = companyQuery({
  args: { status: v.optional(v.union(v.literal("open"), v.literal("closed"))), kind: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const status = args.status ?? "open";
    const rows =
      status === "open"
        ? await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).order("desc").take(500)
        : [
            ...(await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", ctx.companyId).eq("status", "resolved")).order("desc").take(60)),
            ...(await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", ctx.companyId).eq("status", "dismissed")).order("desc").take(60)),
          ].sort((a, b) => b.updatedAt - a.updatedAt);
    const rank = { blocking: 0, normal: 1, low: 2 } as const;
    const visible = rows.filter((r) => canRead(ctx.role, r.access) && (!args.kind || r.kind === args.kind));
    if (status === "open") visible.sort((a, b) => rank[a.priority] - rank[b.priority] || b.updatedAt - a.updatedAt);
    const entryCache = new Map<string, Doc<"knowledgeEntries"> | null>();
    const readable = async (id: Id<"knowledgeEntries"> | undefined) => {
      if (!id) return null;
      if (!entryCache.has(id)) entryCache.set(id, await ctx.db.get(id));
      const e = entryCache.get(id);
      return e && e.companyId === ctx.companyId && canRead(ctx.role, e.access) ? e : null;
    };
    const out = [];
    for (const r of visible.slice(0, 200)) {
      const entry = await readable(r.entryId);
      const source = r.sourceId ? await ctx.db.get(r.sourceId) : null;
      const d = r.detail;
      const other = d.kind === "conflict" || d.kind === "duplicate" ? await readable(d.otherEntryId) : null;
      // A conflict or duplicate with an entry this person cannot read is someone else's to settle.
      if ((d.kind === "conflict" || d.kind === "duplicate") && !other) continue;
      let line = "";
      if (d.kind === "proposal") line = entry ? `"${entry.title}" is waiting for approval before Selestial uses it.` : "";
      else if (d.kind === "revision") line = d.from === "source" ? "Its source changed. The approved words keep working until the new version is approved." : "Edited. The approved words keep working until this version is approved.";
      else if (d.kind === "source_lost") line = `${HOLD_WORDS[d.reason]} Agents stopped using it. Keep it as written, or archive it.`;
      else if (d.kind === "conflict") line = d.note || `Answers the same question as "${other?.title}" differently.`;
      else if (d.kind === "duplicate") line = `Looks like "${other?.title}".`;
      else if (d.kind === "gap") line = d.question;
      else if (d.kind === "policy_proposal") line = `${d.label}: the Playbook says ${d.current}; the document says ${d.proposed}.`;
      else if (d.kind === "correction") line = d.corrected;
      else if (d.kind === "suggestion") line = d.text;
      else if (d.kind === "review_due") line = d.expired ? "Its \"effective until\" date has passed, so agents stopped using it. Change the dates, or archive it." : "Its review date has passed. Agents still use it. Confirm it is still right, or change it.";
      else if (d.kind === "source_changed") {
        const cost = `${d.credits} credit${d.credits === 1 ? "" : "s"}`;
        line =
          d.needs === "drafting"
            ? `It changed since Selestial drafted entries from it. Drafting the changes uses ${cost}; or split it into drafts yourself for free. The approved words keep working until you approve new versions.`
            : d.needs === "transcribing"
              ? `It needs transcribing before Selestial can use it. Transcribing it uses ${cost}.`
              : `It has no text Selestial can read itself. Reading it with AI uses ${cost}.`;
      }
      out.push({
        id: r._id,
        kind: r.kind,
        title: REVIEW_TITLES[r.kind],
        line,
        priority: r.priority,
        status: r.status,
        resolution: r.resolution ?? null,
        entry: entry ? { id: entry._id, title: entry.title, state: stateOf(entry) } : null,
        other: other ? { id: other._id, title: other.title } : null,
        source: source && source.companyId === ctx.companyId && isManager(ctx.role) ? { id: source._id, label: source.label } : null,
        detail: d,
        can: { resolve: canApprove(ctx.role, r.access) && !ENTRY_DECIDES(r), approve: canApprove(ctx.role, r.access) },
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      });
    }
    return out;
  },
});

/** Agent usage: which approved knowledge each agent and Chat leaned on, and where they found nothing. */
export const usage = companyQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const days = Math.min(Math.max(Math.round(args.days ?? 30), 1), 90);
    const since = Date.now() - days * 86_400_000;
    const uses = await ctx.db.query("knowledgeUses").withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId).gte("at", since)).order("desc").take(3000);
    const entries = new Map<string, Doc<"knowledgeEntries"> | null>();
    const readable = async (id: Id<"knowledgeEntries">) => {
      if (!entries.has(id)) entries.set(id, await ctx.db.get(id));
      const e = entries.get(id);
      return e && e.companyId === ctx.companyId && canRead(ctx.role, e.access) ? e : null;
    };
    const byReader = new Map<string, { supported: number; missing: number; conflict: number; lastAt: number }>();
    const byEntry = new Map<string, { count: number; readers: Set<string>; lastAt: number }>();
    for (const u of uses) {
      const r = byReader.get(u.reader) ?? { supported: 0, missing: 0, conflict: 0, lastAt: 0 };
      r[u.outcome] += 1;
      r.lastAt = Math.max(r.lastAt, u.at);
      byReader.set(u.reader, r);
      for (const c of u.cited) {
        const e = byEntry.get(c.entryId) ?? { count: 0, readers: new Set<string>(), lastAt: 0 };
        e.count += 1;
        e.readers.add(u.reader);
        e.lastAt = Math.max(e.lastAt, u.at);
        byEntry.set(c.entryId, e);
      }
    }
    const top = [];
    for (const [id, e] of [...byEntry].sort((a, b) => b[1].count - a[1].count)) {
      const entry = await readable(id as Id<"knowledgeEntries">);
      if (!entry) continue;
      top.push({ id: entry._id, title: entry.title, count: e.count, readers: [...e.readers].map((x) => READER_LABELS[x as keyof typeof READER_LABELS]), lastAt: e.lastAt, state: stateOf(entry) });
      if (top.length >= 25) break;
    }
    const recent = [];
    for (const u of uses.slice(0, 40)) {
      const cited = [];
      let hidden = 0;
      for (const c of u.cited) {
        const entry = await readable(c.entryId);
        if (entry) cited.push({ id: entry._id, title: entry.title, version: c.version });
        else hidden += 1;
      }
      recent.push({ id: u._id, reader: READER_LABELS[u.reader], purpose: u.purpose === "preview" ? "Test what Selestial knows" : u.purpose, outcome: u.outcome, cited, hidden, record: isManager(ctx.role) ? (u.record ?? null) : null, at: u.at });
    }
    const gaps = (await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).take(500)).filter((r) => r.kind === "gap" && canRead(ctx.role, r.access)).length;
    return {
      days,
      total: uses.length,
      readers: KNOWLEDGE_READERS.map((id) => ({ id, label: READER_LABELS[id], ...(byReader.get(id) ?? { supported: 0, missing: 0, conflict: 0, lastAt: 0 }) })),
      top,
      recent,
      openGaps: gaps,
      unused: (await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "approved")).take(1000)).filter((e) => canRead(ctx.role, e.access) && !e.hold && !byEntry.has(e._id)).length,
    };
  },
});

/** Choices for "Applies to": published services, service areas, and clients matching the words typed. */
export const scopeChoices = companyQuery({
  args: { search: v.optional(v.string()), customerId: v.optional(v.id("customers")) },
  handler: async (ctx, args) => {
    const offered = await Promise.all(SERVICE_STATUS.filter((status) => status !== "archived").map((status) => ctx.db.query("services").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(300)));
    const services = offered.flat().filter((s) => s.publishedVersion !== undefined).map((s) => ({ id: s._id, label: s.name }));
    const areas = (ctx.company.businessSettings?.serviceAreas ?? []).slice(0, 100);
    const words = args.search?.trim().toLowerCase() ?? "";
    const customers = words ? (await clientsNamed(ctx, ctx.companyId, words)).filter((c) => c.status === "active").slice(0, 10).map((c) => ({ id: c._id, label: c.name })) : [];
    const properties = args.customerId ? (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", args.customerId!)).take(20)).map((p) => ({ id: p._id, label: p.label ?? p.address.line1 })) : [];
    return { services, areas, customers, properties };
  },
});

/** Industry templates: starting points, never company policy until a person approves them. */
export const templates = companyQuery({
  args: {},
  handler: async () => TEMPLATES.map((t) => ({ key: t.key, title: t.title, collection: t.collection, summary: t.summary, sensitive: t.sensitive ?? null })),
});

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────

/** Opens the workspace: the starting collections, and the older confirmed knowledge moved in. */
export const start = companyMutation({
  anyArea: true,
  args: {},
  fullPlan: true,
  handler: async (ctx) => ({ created: await ensureWorkspace(ctx, ctx.companyId) }),
});

export const create = companyMutation({
  args: { collectionId: v.string(), title: v.string(), summary: v.optional(v.string()), body: v.string(), kind: v.optional(literals(ENTRY_KINDS)), appliesTo: v.optional(appliesToValidator), submit: v.optional(v.boolean()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    await ensureWorkspace(ctx, ctx.companyId);
    const collection = await collectionFor(ctx, ctx.companyId, args.collectionId);
    if (!canRead(ctx.role, defaultsFor(collection.starter).access)) throw userError("Only Owners and Managers add to this collection.", "not_allowed");
    await checkScope(ctx, args.appliesTo);
    const entryId = await createEntry(ctx, { companyId: ctx.companyId, collectionId: collection._id, title: args.title, summary: args.summary, body: args.body, kind: args.kind, appliesTo: args.appliesTo, origin: "manual", author: { kind: "member", memberId: ctx.member._id }, createdBy: ctx.member._id, submit: args.submit });
    return { entryId };
  },
});

/** Saves the working draft. Chat edits and direct edits go to the same draft; an older screen is refused. */
export const save = companyMutation({
  args: { entryId: v.string(), title: v.optional(v.string()), summary: v.optional(v.string()), body: v.optional(v.string()), expected: v.optional(v.number()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    return saveDraft(ctx, entry, { title: args.title, summary: args.summary, body: args.body, expected: args.expected, author: { kind: "member", memberId: ctx.member._id } });
  },
});

export const submit = companyMutation({
  args: { entryId: v.string() },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    return { version: await submitDraft(ctx, entry, { memberId: ctx.member._id }) };
  },
});

async function approvable(ctx: Ctx & { member: Doc<"members"> }, entryId: string) {
  const entry = await readableEntry(ctx, ctx.companyId, ctx.role, entryId);
  if (!canApprove(ctx.role, entry.access)) throw userError(entry.access === "owner" ? "Only the Owner approves Owner-only knowledge." : "Owners and Managers approve knowledge.", "not_allowed");
  return entry;
}

/** Refused when the version's words changed after the person deciding last saw them (`revision`). */
async function sameWords(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, version: number, revision: number | undefined) {
  if (revision === undefined) return;
  const row = await ctx.db.query("knowledgeVersions").withIndex("by_company_entry_version", (q) => q.eq("companyId", entry.companyId).eq("entryId", entry._id).eq("version", version)).first();
  if (row && row.revision !== revision) throw userError("These words changed since you opened them. Your screen now shows the newest version; read it again before deciding.", "invalid");
}

export const approve = companyMutation({
  args: { entryId: v.string(), version: v.number(), revision: v.optional(v.number()), note: v.optional(v.string()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await approvable(ctx, args.entryId);
    await sameWords(ctx, entry, args.version, args.revision);
    await approveVersion(ctx, entry, args.version, { decidedBy: ctx.member._id, actor: byMember(ctx), note: args.note?.slice(0, 600) });
    return null;
  },
});

export const reject = companyMutation({
  args: { entryId: v.string(), version: v.number(), revision: v.optional(v.number()), note: v.optional(v.string()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await approvable(ctx, args.entryId);
    await sameWords(ctx, entry, args.version, args.revision);
    await rejectVersion(ctx, entry, args.version, { memberId: ctx.member._id, note: args.note });
    return null;
  },
});

export const archive = companyMutation({
  args: { entryId: v.string() },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    // A person may discard their own draft that never went live; anything approved is an approver's.
    const ownDraft = !entry.liveVersion && entry.createdBy === ctx.member._id;
    if (!ownDraft && !canApprove(ctx.role, entry.access)) notAllowed();
    await archiveEntry(ctx, entry, { memberId: ctx.member._id });
    return null;
  },
});

export const restore = companyMutation({
  args: { entryId: v.string() },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await approvable(ctx, args.entryId);
    await restoreEntry(ctx, entry, { memberId: ctx.member._id });
    return null;
  },
});

/** Keeps a paused entry, whose source went away, as Selestial's own copy. */
export const keep = companyMutation({
  args: { entryId: v.string() },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await approvable(ctx, args.entryId);
    await keepHeld(ctx, entry, { memberId: ctx.member._id });
    return null;
  },
});

async function checkScope(ctx: Ctx, appliesTo: Doc<"knowledgeEntries">["appliesTo"] | undefined) {
  for (const id of appliesTo?.serviceIds ?? []) if ((await ctx.db.get(id))?.companyId !== ctx.companyId) notFound();
  for (const id of appliesTo?.customerIds ?? []) if ((await ctx.db.get(id))?.companyId !== ctx.companyId) notFound();
  for (const id of appliesTo?.propertyIds ?? []) if ((await ctx.db.get(id))?.companyId !== ctx.companyId) notFound();
}

/**
 * Collection, kind, applicability, access, agents, outside use, dates and review interval. Access and agents
 * are an approver's; the author of a draft that never went live may organize and scope it. A restriction takes
 * effect in this write: the passages are rebuilt with the new access before anything else can read them.
 */
export const settings = companyMutation({
  args: {
    entryId: v.string(),
    collectionId: v.optional(v.string()),
    kind: v.optional(literals(ENTRY_KINDS)),
    access: v.optional(literals(ACCESS_LEVELS)),
    agents: v.optional(v.array(literals(KNOWLEDGE_READERS))),
    external: v.optional(v.boolean()),
    appliesTo: v.optional(appliesToValidator),
    effectiveFrom: v.optional(v.union(v.number(), v.null())),
    effectiveUntil: v.optional(v.union(v.number(), v.null())),
    reviewEveryDays: v.optional(v.union(v.number(), v.null())),
  },
  fullPlan: true,
  handler: async (ctx, args) => {
    const entry = await readableEntry(ctx, ctx.companyId, ctx.role, args.entryId);
    const approver = canApprove(ctx.role, entry.access);
    const authorOfDraft = !entry.liveVersion && entry.createdBy === ctx.member._id;
    const governing = args.access !== undefined || args.agents !== undefined || args.external !== undefined;
    if (governing ? !approver : !(approver || authorOfDraft)) throw userError("Owners and Managers decide who may use knowledge.", "not_allowed");
    if (args.access && !canApprove(ctx.role, args.access as AccessLevel)) throw userError("Only the Owner makes knowledge Owner-only.", "not_allowed");
    const patch: Partial<Doc<"knowledgeEntries">> = { updatedAt: Date.now() };
    if (args.collectionId) patch.collectionId = (await collectionFor(ctx, ctx.companyId, args.collectionId))._id;
    if (args.kind) patch.kind = args.kind;
    if (args.access) patch.access = args.access;
    if (args.agents) patch.agents = [...new Set(args.agents)];
    if (args.external !== undefined) patch.external = args.external;
    if (args.appliesTo) {
      await checkScope(ctx, args.appliesTo);
      patch.appliesTo = normalizeAppliesTo(args.appliesTo);
    }
    if (args.effectiveFrom !== undefined) patch.effectiveFrom = args.effectiveFrom ?? undefined;
    if (args.effectiveUntil !== undefined) patch.effectiveUntil = args.effectiveUntil ?? undefined;
    const from = args.effectiveFrom !== undefined ? args.effectiveFrom : entry.effectiveFrom;
    const until = args.effectiveUntil !== undefined ? args.effectiveUntil : entry.effectiveUntil;
    if (from != null && until != null && until <= from) throw userError("The end date must be after the start date.");
    if (args.reviewEveryDays !== undefined) {
      if (args.reviewEveryDays !== null && (!Number.isInteger(args.reviewEveryDays) || args.reviewEveryDays < 7 || args.reviewEveryDays > 1095)) throw userError("Review every 7 to 1,095 days.");
      patch.reviewEveryDays = args.reviewEveryDays ?? undefined;
      patch.reviewDueAt = args.reviewEveryDays ? Date.now() + args.reviewEveryDays * 86_400_000 : undefined;
    }
    const kind = patch.kind ?? entry.kind;
    const scope = patch.appliesTo ?? entry.appliesTo;
    if (kind === "exception" && !scope.customerIds?.length && !scope.propertyIds?.length) throw userError("A client or property exception must name the client or property it applies to.");
    await ctx.db.patch(entry._id, patch);
    const fresh = (await ctx.db.get(entry._id))!;
    await rebuildPassages(ctx, fresh);
    if (fresh.access !== entry.access) {
      // A correction's item is at least as strict as the role of the person who corrected it, and nothing else
      // records that level: whatever the entry becomes, the item (and so the original answer) is never opened wider.
      const corrections = (await ctx.db.query("knowledgeReviews").withIndex("by_company_entry", (q) => q.eq("companyId", ctx.companyId).eq("entryId", entry._id)).take(100)).filter((r) => r.kind === "correction");
      await syncReviewAccess(ctx, fresh);
      for (const r of corrections) if (stricter(r.access, fresh.access) !== fresh.access) await ctx.db.patch(r._id, { access: r.access });
    }
    if (governing) await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.entry_access_changed", actor: byMember(ctx), subject: { table: "knowledgeEntries", id: entry._id }, data: { access: fresh.access, external: fresh.external, agents: fresh.agents.join(",") } });
    return null;
  },
});

/** Dismisses or resolves a review item that needs no other action (a duplicate that is fine, a conflict settled by editing). */
export const resolveReview = companyMutation({
  args: { reviewId: v.id("knowledgeReviews"), outcome: v.union(v.literal("resolved"), v.literal("dismissed")), note: v.optional(v.string()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    const review = await ctx.db.get(args.reviewId);
    if (!review || review.companyId !== ctx.companyId || !canRead(ctx.role, review.access)) notFound();
    if (!canApprove(ctx.role, review.access)) throw userError("Owners and Managers resolve review items.", "not_allowed");
    if (review.status !== "open") return null;
    if (ENTRY_DECIDES(review)) throw userError("Approve, send back, keep or archive the entry itself.");
    // "Still right": the next review is due one period from now.
    if (review.kind === "review_due" && args.outcome === "resolved" && review.entryId) {
      const entry = await ctx.db.get(review.entryId);
      if (entry && entry.reviewEveryDays) await ctx.db.patch(entry._id, { reviewDueAt: Date.now() + entry.reviewEveryDays * 24 * 60 * 60 * 1000, updatedAt: Date.now() });
    }
    await ctx.db.patch(review._id, { status: args.outcome, resolvedBy: ctx.member._id, resolvedAt: Date.now(), resolution: args.note?.slice(0, 600) ?? (args.outcome === "dismissed" ? "Dismissed." : "Resolved."), updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.review_resolved", actor: byMember(ctx), subject: { table: "knowledgeReviews", id: review._id }, data: { kind: review.kind, outcome: args.outcome } });
    return null;
  },
});

/** Starts draft entries from industry templates. Each is labelled a starting point until a person approves it. */
export const useTemplates = companyMutation({
  args: { keys: v.array(v.string()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    await ensureWorkspace(ctx, ctx.companyId);
    const list = await collections(ctx);
    const created: Id<"knowledgeEntries">[] = [];
    for (const key of args.keys.slice(0, 20)) {
      const template = TEMPLATES.find((t) => t.key === key);
      if (!template) continue;
      const collection = list.find((c) => c.starter === template.collection && !c.archivedAt) ?? list.find((c) => !c.archivedAt);
      if (!collection || !canRead(ctx.role, defaultsFor(collection.starter).access)) continue;
      created.push(await createEntry(ctx, { companyId: ctx.companyId, collectionId: collection._id, title: template.title, summary: template.summary, body: template.body, kind: template.kind, origin: "template", template: key, author: { kind: "selestial" }, createdBy: ctx.member._id, notes: { missing: template.fillIn, conflicts: [] } }));
    }
    return { created };
  },
});

// ── Collections ──────────────────────────────────────────────────────────────────────────────────

export const createCollection = managerMutation({
  args: { name: v.string(), description: v.optional(v.string()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    await ensureWorkspace(ctx, ctx.companyId);
    const list = await collections(ctx);
    if (list.length >= LIMITS.collections) throw userError(`A company can have ${LIMITS.collections} collections.`, "limit");
    const name = clean(args.name, "Name", LIMITS.collectionName);
    if (list.some((c) => !c.archivedAt && c.name.toLowerCase() === name.toLowerCase())) throw userError("A collection with this name already exists.");
    const id = await ctx.db.insert("knowledgeCollections", { companyId: ctx.companyId, name, ...(args.description?.trim() ? { description: args.description.trim().slice(0, 300) } : {}), order: Math.max(-1, ...list.map((c) => c.order)) + 1, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.collection_changed", actor: byMember(ctx), subject: { table: "knowledgeCollections", id } });
    return { collectionId: id };
  },
});

export const updateCollection = managerMutation({
  args: { collectionId: v.id("knowledgeCollections"), name: v.optional(v.string()), description: v.optional(v.string()), move: v.optional(v.union(v.literal("up"), v.literal("down"))), archived: v.optional(v.boolean()) },
  fullPlan: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.collectionId);
    if (!row || row.companyId !== ctx.companyId) notFound();
    const list = await collections(ctx);
    if (args.name !== undefined) {
      const name = clean(args.name, "Name", LIMITS.collectionName);
      if (list.some((c) => c._id !== row._id && !c.archivedAt && c.name.toLowerCase() === name.toLowerCase())) throw userError("A collection with this name already exists.");
      await ctx.db.patch(row._id, { name });
    }
    if (args.description !== undefined) await ctx.db.patch(row._id, { description: args.description.trim().slice(0, 300) || undefined });
    if (args.move) {
      const live = list.filter((c) => !c.archivedAt);
      const index = live.findIndex((c) => c._id === row._id);
      const other = live[args.move === "up" ? index - 1 : index + 1];
      if (index >= 0 && other) {
        await ctx.db.patch(row._id, { order: other.order });
        await ctx.db.patch(other._id, { order: row.order });
      }
    }
    if (args.archived !== undefined) {
      if (args.archived) {
        const inside = (await ctx.db.query("knowledgeEntries").withIndex("by_company_collection", (q) => q.eq("companyId", ctx.companyId).eq("collectionId", row._id)).take(500)).filter((e) => e.status !== "archived");
        if (inside.length) throw userError(`Move or archive its ${inside.length} entr${inside.length === 1 ? "y" : "ies"} first.`);
        if (list.filter((c) => !c.archivedAt).length <= 1) throw userError("Keep at least one collection.");
      }
      await ctx.db.patch(row._id, { archivedAt: args.archived ? Date.now() : undefined });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "knowledge.collection_changed", actor: byMember(ctx), subject: { table: "knowledgeCollections", id: row._id } });
    return null;
  },
});


