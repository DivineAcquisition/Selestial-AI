/**
 * Every change to what Company Knowledge says, and to what agents may retrieve, goes through here. A change
 * that alters what is live (approve, archive, restrict, hold) rebuilds the entry's passages in the same write,
 * so there is never a moment in which withdrawn or restricted words can still be found.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { chunks } from "../ai/knowledge";
import { notFound, userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { isManager, isOwner, type Role } from "../roles";
import { defaultsFor, STARTERS } from "./collections";
import { isTable, tableChunks } from "./table";
import type { AccessLevel, AppliesTo, EntryKind, HoldReason, KnowledgeReader, Origin, ReviewDetail, ReviewKind } from "./schema";

const DAY = 86_400_000;
export const LIMITS = { title: 160, summary: 600, body: 60_000, collections: 40, collectionName: 60 } as const;

// ── Who may do what ─────────────────────────────────────────────────────────────────────────────

const ACCESS_RANK: Record<AccessLevel, number> = { everyone: 0, managers: 1, owner: 2 };
const ROLE_RANK: Record<Role, number> = { supervisor: 0, office: 0, manager: 1, owner: 2 };

export function canRead(role: Role, access: AccessLevel): boolean {
  return ROLE_RANK[role] >= ACCESS_RANK[access];
}

/** Owners and Managers approve; an Owner-only entry is the Owner's (decision of December 6, 2026). */
export function canApprove(role: Role, access: AccessLevel): boolean {
  return access === "owner" ? isOwner(role) : isManager(role);
}

export function accessAtMost(access: AccessLevel, ceiling: AccessLevel): boolean {
  return ACCESS_RANK[access] <= ACCESS_RANK[ceiling];
}

// ── Small helpers ────────────────────────────────────────────────────────────────────────────────

export function fingerprint(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);
}

export function clean(value: string, label: string, max: number, required = true): string {
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  if (required && !trimmed) throw userError(`${label} is required.`);
  if (trimmed.length > max) throw userError(`${label} is too long (at most ${max.toLocaleString("en-US")} characters).`);
  return trimmed;
}

/** A first line of the body, when no summary was given. */
export function summaryFrom(body: string): string {
  const line = body
    .split("\n")
    .map((l) => l.replace(/^#+\s*|^[-*]\s*/, "").trim())
    .find((l) => l.length > 0);
  return (line ?? "").slice(0, 240);
}

export async function loadEntry(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, entryId: string): Promise<Doc<"knowledgeEntries">> {
  const id = ctx.db.normalizeId("knowledgeEntries", entryId);
  const entry = id ? await ctx.db.get(id) : null;
  if (!entry || entry.companyId !== companyId) notFound();
  return entry;
}

/** The entry, if this role may read it; another company's or an unreadable one is "Not found." */
export async function readableEntry(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, role: Role, entryId: string): Promise<Doc<"knowledgeEntries">> {
  const entry = await loadEntry(ctx, companyId, entryId);
  if (!canRead(role, entry.access)) notFound();
  return entry;
}

export async function versionOf(ctx: QueryCtx | MutationCtx, entry: Doc<"knowledgeEntries">, version: number): Promise<Doc<"knowledgeVersions"> | null> {
  return ctx.db
    .query("knowledgeVersions")
    .withIndex("by_company_entry_version", (q) => q.eq("companyId", entry.companyId).eq("entryId", entry._id).eq("version", version))
    .unique();
}

// ── Collections ──────────────────────────────────────────────────────────────────────────────────

/** Seeds the starting collections once, and moves the older confirmed knowledge in. Idempotent. */
export async function ensureWorkspace(ctx: MutationCtx, companyId: Id<"companies">): Promise<boolean> {
  const existing = await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", companyId)).first();
  if (existing) return false;
  const now = Date.now();
  const ids = new Map<string, Id<"knowledgeCollections">>();
  for (const [order, starter] of STARTERS.entries()) {
    ids.set(starter.key, await ctx.db.insert("knowledgeCollections", { companyId, name: starter.name, description: starter.description, starter: starter.key, order, createdAt: now }));
  }
  await migrateLegacy(ctx, companyId, ids.get("policies")!);
  // The old search copies of that knowledge go: from now on it is read only through this workspace.
  await ctx.scheduler.runAfter(0, internal.knowledge.purgeCompanyLegacyChunks, { companyId });
  return true;
}

/**
 * The knowledge confirmed before this workspace existed (companyKnowledge) becomes approved entries in Business
 * policies; proposals waiting for the Owner become entries in review. Each keeps its own words. Rejected ones stay.
 */
async function migrateLegacy(ctx: MutationCtx, companyId: Id<"companies">, collectionId: Id<"knowledgeCollections">) {
  for (const status of ["confirmed", "proposed"] as const) {
    const rows = await ctx.db.query("companyKnowledge").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(300);
    for (const row of rows) {
      const firstLine = summaryFrom(row.text);
      const title = (firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine) || "Company knowledge";
      const entryId = await createEntry(ctx, {
        companyId,
        collectionId,
        title,
        body: row.text.slice(0, LIMITS.body),
        summary: firstLine,
        origin: "legacy",
        author: { kind: "member", memberId: row.proposedBy },
        createdBy: row.proposedBy,
        submit: true,
      });
      if (status === "confirmed") {
        const entry = (await ctx.db.get(entryId))!;
        await approveVersion(ctx, entry, 1, { decidedBy: row.decidedBy ?? row.proposedBy, actor: { kind: "system" }, skipChecks: true });
      }
    }
  }
}

export async function collectionFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, collectionId: string): Promise<Doc<"knowledgeCollections">> {
  const id = ctx.db.normalizeId("knowledgeCollections", collectionId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== companyId || row.archivedAt) throw userError("Choose a collection that is still in use.");
  return row;
}

/** A starting collection by its key, or the first collection, for imports that don't choose one. */
export async function starterCollection(ctx: MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"knowledgeCollections">> {
  await ensureWorkspace(ctx, companyId);
  const rows = await ctx.db.query("knowledgeCollections").withIndex("by_company_order", (q) => q.eq("companyId", companyId)).take(LIMITS.collections);
  const live = rows.filter((row) => !row.archivedAt);
  return live.find((row) => row.starter === key) ?? live[0] ?? rows[0];
}

// ── Entries and versions ─────────────────────────────────────────────────────────────────────────

export type NewEntry = {
  companyId: Id<"companies">;
  collectionId: Id<"knowledgeCollections">;
  title: string;
  summary?: string;
  body: string;
  kind?: EntryKind;
  access?: AccessLevel;
  agents?: KnowledgeReader[];
  external?: boolean;
  appliesTo?: AppliesTo;
  origin: Origin;
  sourceId?: Id<"knowledgeSources">;
  author: Doc<"knowledgeVersions">["author"];
  provenance?: Doc<"knowledgeVersions">["provenance"];
  notes?: Doc<"knowledgeVersions">["notes"];
  template?: string;
  createdBy?: Id<"members">;
  /** Straight into review (an import, a chat proposal); otherwise a draft. */
  submit?: boolean;
};

export async function createEntry(ctx: MutationCtx, input: NewEntry): Promise<Id<"knowledgeEntries">> {
  const collection = await ctx.db.get(input.collectionId);
  if (!collection || collection.companyId !== input.companyId) notFound();
  const defaults = defaultsFor(collection.starter);
  const now = Date.now();
  const title = clean(input.title, "Title", LIMITS.title);
  const body = clean(input.body, "The text", LIMITS.body, false);
  const summary = clean(input.summary ?? summaryFrom(body), "Summary", LIMITS.summary, false);
  const kind = input.kind ?? defaults.kind;
  const appliesTo = normalizeAppliesTo(input.appliesTo ?? {});
  if (kind === "exception" && !appliesTo.customerIds?.length && !appliesTo.propertyIds?.length) throw userError("A client or property exception must name the client or property it applies to.");
  const entryId = await ctx.db.insert("knowledgeEntries", {
    companyId: input.companyId,
    collectionId: collection._id,
    title,
    kind,
    status: input.submit ? "in_review" : "draft",
    access: input.access ?? defaults.access,
    agents: input.agents ?? defaults.agents,
    external: input.external ?? defaults.external,
    appliesTo,
    latestVersion: 1,
    origin: input.origin,
    ...(input.sourceId ? { sourceId: input.sourceId } : {}),
    ...(input.template ? { template: input.template } : {}),
    fingerprint: fingerprint(title),
    ...(input.createdBy ? { createdBy: input.createdBy } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("knowledgeVersions", {
    companyId: input.companyId,
    entryId,
    version: 1,
    title,
    summary,
    body,
    state: input.submit ? "in_review" : "draft",
    author: input.author,
    ...(input.provenance ? { provenance: input.provenance } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  const entry = (await ctx.db.get(entryId))!;
  if (input.submit) await openReview(ctx, { companyId: input.companyId, kind: "proposal", key: `entry:${entryId}`, entryId, sourceId: input.sourceId, detail: { kind: "proposal" }, access: entry.access, createdBy: input.createdBy });
  await recordEvent(ctx, { companyId: input.companyId, type: "knowledge.entry_created", actor: input.createdBy ? { kind: "member", memberId: input.createdBy } : { kind: "system" }, subject: { table: "knowledgeEntries", id: entryId }, data: { origin: input.origin } });
  return entryId;
}

export function normalizeAppliesTo(appliesTo: AppliesTo): AppliesTo {
  const out: AppliesTo = {};
  if (appliesTo.serviceIds?.length) out.serviceIds = [...new Set(appliesTo.serviceIds)].slice(0, 50);
  if (appliesTo.customerIds?.length) out.customerIds = [...new Set(appliesTo.customerIds)].slice(0, 50);
  if (appliesTo.propertyIds?.length) out.propertyIds = [...new Set(appliesTo.propertyIds)].slice(0, 50);
  const areas = (appliesTo.areas ?? []).map((a) => a.trim()).filter(Boolean);
  if (areas.length) out.areas = [...new Set(areas)].slice(0, 50);
  return out;
}

/**
 * Saves the words of the entry's working draft: the latest version if it is not decided yet, otherwise a new
 * version after it. An approved entry keeps serving its live version until the new one is approved. `expected`
 * is the draft's revision on the person's screen: a save from an older screen (or a late chat edit) is refused.
 */
export async function saveDraft(
  ctx: MutationCtx,
  entry: Doc<"knowledgeEntries">,
  input: { title?: string; summary?: string; body?: string; expected?: number; author: Doc<"knowledgeVersions">["author"]; provenance?: Doc<"knowledgeVersions">["provenance"]; notes?: Doc<"knowledgeVersions">["notes"]; note?: string },
): Promise<{ version: number; revision: number }> {
  if (entry.status === "archived") throw userError("Restore this entry before editing it.");
  const latest = await versionOf(ctx, entry, entry.latestVersion);
  if (!latest) notFound();
  const now = Date.now();
  const title = input.title === undefined ? latest.title : clean(input.title, "Title", LIMITS.title);
  const body = input.body === undefined ? latest.body : clean(input.body, "The text", LIMITS.body, false);
  // A summary Selestial wrote from the text follows the text; one a person wrote stays until they change it.
  const derived = latest.summary === summaryFrom(latest.body);
  const summary = input.summary !== undefined ? clean(input.summary, "Summary", LIMITS.summary, false) : derived && input.body !== undefined ? summaryFrom(body) : latest.summary;
  if (latest.state === "draft" || latest.state === "in_review") {
    if (input.expected !== undefined && input.expected !== latest.revision) throw userError("This draft changed since you opened it. Your screen now shows the newest words; make your change again.", "invalid");
    await ctx.db.patch(latest._id, { title, summary, body, revision: latest.revision + 1, updatedAt: now, ...(input.provenance ? { provenance: input.provenance } : {}), ...(input.notes ? { notes: input.notes } : {}), ...(input.note ? { note: input.note } : {}) });
    await ctx.db.patch(entry._id, { title: entry.liveVersion ? entry.title : title, fingerprint: fingerprint(entry.liveVersion ? entry.title : title), updatedAt: now });
    return { version: latest.version, revision: latest.revision + 1 };
  }
  const version = entry.latestVersion + 1;
  await ctx.db.insert("knowledgeVersions", { companyId: entry.companyId, entryId: entry._id, version, title, summary, body, state: "draft", author: input.author, ...(input.provenance ? { provenance: input.provenance } : {}), ...(input.notes ? { notes: input.notes } : {}), ...(input.note ? { note: input.note } : {}), revision: 1, createdAt: now, updatedAt: now });
  await ctx.db.patch(entry._id, { latestVersion: version, ...(entry.liveVersion ? { pendingVersion: version } : {}), status: entry.liveVersion ? entry.status : "draft", updatedAt: now });
  return { version, revision: 1 };
}

/** Sends the working draft for review. An approved entry keeps serving its live version meanwhile. */
export async function submitDraft(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, by: { memberId?: Id<"members">; fromSource?: boolean }): Promise<number> {
  const latest = await versionOf(ctx, entry, entry.latestVersion);
  if (!latest || (latest.state !== "draft" && latest.state !== "in_review")) throw userError("There is no draft to send for review. Edit the entry first.");
  if (!latest.body.trim()) throw userError("Add the text before sending it for review.");
  const now = Date.now();
  await ctx.db.patch(latest._id, { state: "in_review", updatedAt: now });
  await ctx.db.patch(entry._id, { status: entry.liveVersion ? entry.status : "in_review", ...(entry.liveVersion ? { pendingVersion: latest.version } : {}), updatedAt: now });
  if (entry.liveVersion) await openReview(ctx, { companyId: entry.companyId, kind: "revision", key: `entry:${entry._id}`, entryId: entry._id, sourceId: entry.sourceId, detail: { kind: "revision", version: latest.version, ...(by.fromSource ? { from: "source" as const } : {}) }, access: entry.access, createdBy: by.memberId });
  else await openReview(ctx, { companyId: entry.companyId, kind: "proposal", key: `entry:${entry._id}`, entryId: entry._id, sourceId: entry.sourceId, detail: { kind: "proposal" }, access: entry.access, createdBy: by.memberId });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_submitted", actor: by.memberId ? { kind: "member", memberId: by.memberId } : { kind: "system" }, subject: { table: "knowledgeEntries", id: entry._id }, data: { version: latest.version } });
  return latest.version;
}

/**
 * Approves one version: the previous live version is superseded, this one becomes what agents use, and the
 * passages are rebuilt now. Then it is checked against other approved entries for duplicates and conflicts,
 * which become review items: newer is never assumed to win.
 */
export async function approveVersion(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, version: number, by: { decidedBy: Id<"members">; actor: Actor; skipChecks?: boolean; note?: string }): Promise<void> {
  const row = await versionOf(ctx, entry, version);
  if (!row) notFound();
  if (row.state !== "draft" && row.state !== "in_review") throw userError(`Version ${version} was already ${row.state === "approved" ? "approved" : row.state}.`);
  if (!row.body.trim()) throw userError("Add the text before approving it.");
  if (/\[FILL IN/i.test(`${row.title} ${row.summary} ${row.body}`)) throw userError("Replace every [FILL IN] with your own details before approving. A template is a starting point, not your policy.");
  if (entry.status === "archived") throw userError("Restore this entry before approving it.");
  const now = Date.now();
  if (entry.liveVersion) {
    const live = await versionOf(ctx, entry, entry.liveVersion);
    if (live && live.state === "approved") await ctx.db.patch(live._id, { state: "superseded", updatedAt: now });
  }
  // Older drafts below this version are left behind by it.
  for (let older = version - 1; older >= 1 && older > (entry.liveVersion ?? 0); older -= 1) {
    const draft = await versionOf(ctx, entry, older);
    if (draft && (draft.state === "draft" || draft.state === "in_review")) await ctx.db.patch(draft._id, { state: "superseded", updatedAt: now });
  }
  await ctx.db.patch(row._id, { state: "approved", decidedBy: by.decidedBy, decidedAt: now, updatedAt: now, ...(by.note ? { note: by.note } : {}) });
  await ctx.db.patch(entry._id, {
    status: "approved",
    liveVersion: version,
    pendingVersion: version < entry.latestVersion ? entry.pendingVersion : undefined,
    title: row.title,
    fingerprint: fingerprint(row.title),
    template: undefined,
    reviewDueAt: entry.reviewEveryDays ? now + entry.reviewEveryDays * DAY : undefined,
    updatedAt: now,
  });
  const fresh = (await ctx.db.get(entry._id))!;
  await rebuildPassages(ctx, fresh);
  await closeReviews(ctx, entry._id, ["proposal", "revision", "review_due", "correction", "suggestion"], { by: by.decidedBy, resolution: `Version ${version} approved.` });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_approved", actor: by.actor, subject: { table: "knowledgeEntries", id: entry._id }, data: { version } });
  if (!by.skipChecks) await checkAgainstOthers(ctx, fresh, row);
}

/** Sends a version back. A new entry returns to draft; an approved one keeps its live version. */
export async function rejectVersion(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, version: number, by: { memberId: Id<"members">; note?: string }): Promise<void> {
  const row = await versionOf(ctx, entry, version);
  if (!row) notFound();
  if (row.state !== "draft" && row.state !== "in_review") throw userError(`Version ${version} was already decided.`);
  const now = Date.now();
  await ctx.db.patch(row._id, { state: "rejected", decidedBy: by.memberId, decidedAt: now, updatedAt: now, ...(by.note ? { note: by.note.slice(0, 600) } : {}) });
  await ctx.db.patch(entry._id, { status: entry.liveVersion ? entry.status : "draft", pendingVersion: undefined, updatedAt: now });
  await closeReviews(ctx, entry._id, ["proposal", "revision", "correction", "suggestion"], { by: by.memberId, resolution: `Version ${version} sent back.`, dismissed: true });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_rejected", actor: { kind: "member", memberId: by.memberId }, subject: { table: "knowledgeEntries", id: entry._id }, data: { version } });
}

/** Archives an entry: it leaves the index in this same write. With no member, Selestial archived it for a trusted source. */
export async function archiveEntry(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, by: { memberId?: Id<"members">; resolution?: string }): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(entry._id, { status: "archived", updatedAt: now });
  await removePassages(ctx, entry);
  await closeReviews(ctx, entry._id, ["proposal", "revision", "conflict", "duplicate", "review_due", "source_lost", "correction", "suggestion"], { by: by.memberId, resolution: by.resolution ?? "Entry archived.", dismissed: true });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_archived", actor: by.memberId ? { kind: "member", memberId: by.memberId } : { kind: "system" }, subject: { table: "knowledgeEntries", id: entry._id } });
}

export async function restoreEntry(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, by: { memberId: Id<"members"> }): Promise<void> {
  if (entry.status !== "archived") return;
  const now = Date.now();
  await ctx.db.patch(entry._id, { status: entry.liveVersion ? "approved" : "draft", updatedAt: now });
  await rebuildPassages(ctx, (await ctx.db.get(entry._id))!);
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_restored", actor: { kind: "member", memberId: by.memberId }, subject: { table: "knowledgeEntries", id: entry._id } });
}

/**
 * Pauses an entry whose source went away. It leaves the index in this same write; the person then keeps it as
 * Selestial-owned knowledge or archives it (the Owner's decision of December 6, 2026).
 */
export async function holdEntry(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, reason: HoldReason): Promise<void> {
  if (entry.status === "archived") return;
  const now = Date.now();
  if (entry.status !== "approved") {
    // A proposal that never went live has nothing to keep: it is archived with its source.
    await ctx.db.patch(entry._id, { status: "archived", hold: { reason, at: now }, updatedAt: now });
    await removePassages(ctx, entry);
    await closeReviews(ctx, entry._id, ["proposal", "revision"], { resolution: "Its source went away before it was approved.", dismissed: true });
    return;
  }
  await ctx.db.patch(entry._id, { hold: { reason, at: now }, updatedAt: now });
  await removePassages(ctx, entry);
  // A revision prepared from the source cannot be approved any more.
  if (entry.pendingVersion) {
    const pending = await versionOf(ctx, entry, entry.pendingVersion);
    if (pending && pending.author.kind === "source" && (pending.state === "draft" || pending.state === "in_review")) await ctx.db.patch(pending._id, { state: "rejected", note: "Its source went away before it was reviewed.", updatedAt: now });
    await ctx.db.patch(entry._id, { pendingVersion: undefined });
    await closeReviews(ctx, entry._id, ["revision"], { resolution: "Its source went away before it was reviewed.", dismissed: true });
  }
  await openReview(ctx, { companyId: entry.companyId, kind: "source_lost", key: `lost:${entry._id}`, entryId: entry._id, sourceId: entry.sourceId, detail: { kind: "source_lost", reason }, access: entry.access, priority: "normal" });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_held", actor: { kind: "system" }, subject: { table: "knowledgeEntries", id: entry._id }, data: { reason } });
}

/** Keeps a paused entry as Selestial-owned knowledge: it no longer follows any source. */
export async function keepHeld(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, by: { memberId: Id<"members"> }): Promise<void> {
  if (!entry.hold) throw userError("This entry is not paused.");
  const now = Date.now();
  await ctx.db.patch(entry._id, { hold: undefined, detachedAt: now, updatedAt: now });
  await rebuildPassages(ctx, (await ctx.db.get(entry._id))!);
  await closeReviews(ctx, entry._id, ["source_lost"], { by: by.memberId, resolution: "Kept as Selestial's own copy." });
  await recordEvent(ctx, { companyId: entry.companyId, type: "knowledge.entry_kept", actor: { kind: "member", memberId: by.memberId }, subject: { table: "knowledgeEntries", id: entry._id } });
}

// ── The search index of live words ──────────────────────────────────────────────────────────────

/** Whether agents and search may use this entry now. Dates are checked again when read. */
export function isLive(entry: Doc<"knowledgeEntries">): boolean {
  return entry.status === "approved" && entry.liveVersion !== undefined && entry.hold === undefined;
}

export async function removePassages(ctx: MutationCtx, entry: Pick<Doc<"knowledgeEntries">, "_id" | "companyId">): Promise<void> {
  const rows = await ctx.db.query("knowledgePassages").withIndex("by_company_entry", (q) => q.eq("companyId", entry.companyId).eq("entryId", entry._id)).take(500);
  for (const row of rows) await ctx.db.delete(row._id);
  // The embeddings index may hold older passages; they are re-checked before use, and removed here too.
  const vectors = await ctx.db.query("knowledgeChunks").withIndex("by_company_source", (q) => q.eq("companyId", entry.companyId).eq("sourceKey", `entry:${entry._id}`)).take(500);
  for (const row of vectors) await ctx.db.delete(row._id);
  await scheduleRecheck(ctx, entry.companyId);
}

/**
 * What agents can find changed: kept test questions are re-checked a moment later (retrieval only, free). Several
 * changes in a row, such as a Drive sync, are re-checked once.
 */
async function scheduleRecheck(ctx: MutationCtx, companyId: Id<"companies">): Promise<void> {
  const kept = await ctx.db.query("knowledgeEvalQuestions").withIndex("by_company_reader", (q) => q.eq("companyId", companyId)).first();
  if (kept) await ctx.scheduler.runAfter(30_000, internal.knowledgePreview.recheck, { companyId, since: Date.now() });
}

export async function rebuildPassages(ctx: MutationCtx, entry: Doc<"knowledgeEntries">): Promise<void> {
  await removePassages(ctx, entry);
  if (!isLive(entry)) return;
  const live = await versionOf(ctx, entry, entry.liveVersion!);
  if (!live) return;
  // The summary only when it adds something: a summary taken from the body's first lines would repeat them.
  const summary = live.summary && !live.body.trim().startsWith(live.summary.replace(/…$/, "").trim()) ? `${live.summary}\n\n` : "";
  const text = `${live.title}\n\n${summary}${live.body}`;
  // Rows from a spreadsheet are cut between rows, each passage carrying its sheet and columns, so one row is found whole.
  const passages = isTable(live.body) ? tableChunks(live.title, live.body) : chunks(text);
  for (const [position, passage] of passages.entries()) {
    await ctx.db.insert("knowledgePassages", { companyId: entry.companyId, entryId: entry._id, version: live.version, position, text: passage, access: entry.access });
  }
}

// ── Review queue ─────────────────────────────────────────────────────────────────────────────────

export async function openReview(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; kind: ReviewKind; key: string; entryId?: Id<"knowledgeEntries">; sourceId?: Id<"knowledgeSources">; detail: ReviewDetail; access: AccessLevel; priority?: "blocking" | "normal" | "low"; createdBy?: Id<"members"> },
): Promise<Id<"knowledgeReviews">> {
  const now = Date.now();
  const open = (await ctx.db.query("knowledgeReviews").withIndex("by_company_key", (q) => q.eq("companyId", input.companyId).eq("key", input.key)).take(20)).find((row) => row.status === "open" && row.kind === input.kind);
  if (open) {
    await ctx.db.patch(open._id, { detail: input.detail, updatedAt: now, ...(input.priority ? { priority: input.priority } : {}) });
    return open._id;
  }
  return ctx.db.insert("knowledgeReviews", {
    companyId: input.companyId,
    kind: input.kind,
    status: "open",
    key: input.key,
    ...(input.entryId ? { entryId: input.entryId } : {}),
    ...(input.sourceId ? { sourceId: input.sourceId } : {}),
    detail: input.detail,
    priority: input.priority ?? (input.kind === "conflict" ? "normal" : input.kind === "suggestion" || input.kind === "review_due" ? "low" : "normal"),
    access: input.access,
    ...(input.createdBy ? { createdBy: input.createdBy } : {}),
    createdAt: now,
    updatedAt: now,
  });
}

export async function closeReviews(ctx: MutationCtx, entryId: Id<"knowledgeEntries">, kinds: ReviewKind[], how: { by?: Id<"members">; resolution: string; dismissed?: boolean }): Promise<void> {
  const entry = await ctx.db.get(entryId);
  if (!entry) return;
  const rows = await ctx.db.query("knowledgeReviews").withIndex("by_company_entry", (q) => q.eq("companyId", entry.companyId).eq("entryId", entryId)).take(100);
  const now = Date.now();
  for (const row of rows) {
    if (row.status !== "open" || !kinds.includes(row.kind)) continue;
    await ctx.db.patch(row._id, { status: how.dismissed ? "dismissed" : "resolved", resolution: how.resolution, resolvedAt: now, updatedAt: now, ...(how.by ? { resolvedBy: how.by } : {}) });
  }
}

/** Keeps an open review item visible only to those who may read its entry, when the entry's access changes. */
export async function syncReviewAccess(ctx: MutationCtx, entry: Doc<"knowledgeEntries">): Promise<void> {
  const rows = await ctx.db.query("knowledgeReviews").withIndex("by_company_entry", (q) => q.eq("companyId", entry.companyId).eq("entryId", entry._id)).take(100);
  for (const row of rows) if (row.access !== entry.access) await ctx.db.patch(row._id, { access: entry.access });
}

// ── Duplicates and conflicts ────────────────────────────────────────────────────────────────────

const STOP = new Set("a an and are as at be by can do does for from has have how i if in is it its may of on or our the their them they this to us we what when where which who why will with you your".split(" "));

export function terms(text: string): string[] {
  return [...new Set(text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2 && !STOP.has(w)))];
}

/** Figures that change a rule's meaning: hours, days, dollars, percentages. */
export function figures(text: string): string[] {
  const found = text.toLowerCase().match(/\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?(?:%|percent|hours?|hrs?|days?|weeks?|minutes?|mins?)\b/g) ?? [];
  return [...new Set(found.map((f) => f.replace(/\s+/g, "").replace(/hrs?$|hours?$/, "h").replace(/days?$/, "d").replace(/weeks?$/, "w").replace(/minutes?$|mins?$/, "m").replace(/percent$/, "%")))];
}

/**
 * Another approved entry with the same title is a possible duplicate. One that shares the subject and states
 * different figures is a possible conflict. Both are review items: nothing is chosen by date.
 */
async function checkAgainstOthers(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, version: Doc<"knowledgeVersions">): Promise<void> {
  const same = await ctx.db.query("knowledgeEntries").withIndex("by_company_fingerprint", (q) => q.eq("companyId", entry.companyId).eq("fingerprint", entry.fingerprint)).take(10);
  for (const other of same) {
    if (other._id === entry._id || other.status !== "approved") continue;
    if (!sameScope(entry.appliesTo, other.appliesTo)) continue;
    const pair = [entry._id, other._id].sort().join(":");
    await openReview(ctx, { companyId: entry.companyId, kind: "duplicate", key: `duplicate:${pair}`, entryId: entry._id, detail: { kind: "duplicate", otherEntryId: other._id }, access: stricter(entry.access, other.access), priority: "low" });
  }
  const mine = figures(`${version.title} ${version.summary} ${version.body}`);
  const subject = terms(version.title);
  if (!mine.length || !subject.length) return;
  const candidates = await ctx.db
    .query("knowledgePassages")
    .withSearchIndex("search_text", (q) => q.search("text", subject.join(" ")).eq("companyId", entry.companyId))
    .take(20);
  const seen = new Set<string>();
  for (const passage of candidates) {
    if (passage.entryId === entry._id || seen.has(passage.entryId)) continue;
    seen.add(passage.entryId);
    const other = await ctx.db.get(passage.entryId);
    if (!other || !isLive(other) || !sameScope(entry.appliesTo, other.appliesTo)) continue;
    const otherVersion = await versionOf(ctx, other, other.liveVersion!);
    if (!otherVersion) continue;
    const shared = terms(otherVersion.title).filter((t) => subject.includes(t));
    if (shared.length < Math.min(2, subject.length)) continue;
    const theirs = figures(`${otherVersion.title} ${otherVersion.summary} ${otherVersion.body}`);
    const unit = (f: string) => f.replace(/[\d.,$\s]/g, "") || "$";
    const differing = mine.filter((f) => !theirs.includes(f) && theirs.some((t) => unit(t) === unit(f)));
    if (!differing.length) continue;
    const pair = [entry._id, other._id].sort().join(":");
    await openReview(ctx, {
      companyId: entry.companyId,
      kind: "conflict",
      key: `conflict:${pair}`,
      entryId: entry._id,
      detail: { kind: "conflict", otherEntryId: other._id, note: `Both describe ${shared.slice(0, 3).join(", ")}, with different figures (${differing.slice(0, 3).join(", ")} here; ${theirs.filter((t) => differing.some((d) => unit(d) === unit(t))).slice(0, 3).join(", ")} in the other).` },
      access: stricter(entry.access, other.access),
      priority: "normal",
    });
  }
}

export function stricter(a: AccessLevel, b: AccessLevel): AccessLevel {
  return ACCESS_RANK[a] >= ACCESS_RANK[b] ? a : b;
}

function sameScope(a: AppliesTo, b: AppliesTo): boolean {
  const key = (x: AppliesTo) => JSON.stringify([x.serviceIds ?? [], x.customerIds ?? [], x.propertyIds ?? [], x.areas ?? []].map((l) => [...l].sort()));
  return key(a) === key(b);
}
