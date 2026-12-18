/**
 * Improving Company Knowledge from work (docs/knowledge/00-architecture.md, section 9).
 *
 * Every path ends in an entry waiting in Needs review: nothing here changes what agents use until an Owner or
 * Manager approves it (decision of December 6, 2026).
 * - A gap answered: the answer to a question Selestial couldn't answer, approved there and then by an approver.
 * - A correction ("Remember this for next time" on a Chat answer): the corrected words, with what Selestial said.
 * - A cleaner's suggestion from a visit ("Suggest an instruction"): their words, from one visit, marked so.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import type { Role } from "../roles";
import { defaultsFor } from "./collections";
import type { AccessLevel, ReviewKind } from "./schema";
import { approveVersion, canApprove, canRead, createEntry, ensureWorkspace, openReview, starterCollection, stricter, type NewEntry } from "./store";

type Detail = Doc<"knowledgeReviews">["detail"];

/**
 * A new entry from work goes to Needs review as what it is (a correction or a suggestion), not as a plain
 * proposal: the item keeps the words that prompted it. Approving, sending back or archiving the entry closes it.
 */
async function retag(ctx: MutationCtx, entry: Doc<"knowledgeEntries">, kind: ReviewKind, detail: Detail, access: AccessLevel, priority: "normal" | "low" = "normal"): Promise<void> {
  const review = (await ctx.db.query("knowledgeReviews").withIndex("by_company_key", (q) => q.eq("companyId", entry.companyId).eq("key", `entry:${entry._id}`)).take(5)).find((r) => r.status === "open");
  if (review) await ctx.db.patch(review._id, { kind, detail, access: stricter(review.access, access), priority, updatedAt: Date.now() });
}

/** The words Selestial gave may hold what only this person's role may read: their correction is seen no wider. */
function roleLevel(role: Role): AccessLevel {
  return role === "owner" ? "owner" : role === "manager" ? "managers" : "everyone";
}

function firstWords(text: string, max = 70): string {
  const line = text.trim().split(/[.\n!?]/)[0].trim() || text.trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

async function collectionFrom(ctx: MutationCtx, companyId: Id<"companies">, role: Role | null, key: string): Promise<Doc<"knowledgeCollections">> {
  const collection = await starterCollection(ctx, companyId, key);
  if (role && !canRead(role, defaultsFor(collection.starter).access)) throw userError(`Only Owners and Managers add to ${collection.name}. Choose another collection.`, "not_allowed");
  return collection;
}

// ── A gap, answered ─────────────────────────────────────────────────────────────────────────────

export async function answerGap(
  ctx: MutationCtx,
  input: { review: Doc<"knowledgeReviews">; role: Role; memberId: Id<"members">; actor: Actor; collection: Doc<"knowledgeCollections">; title: string; body: string; approve: boolean },
): Promise<{ entryId: Id<"knowledgeEntries">; approved: boolean }> {
  const d = input.review.detail;
  if (d.kind !== "gap") throw userError("This item isn't an unanswered question.");
  if (input.review.status !== "open") throw userError("This question was already answered or dismissed.");
  if (!canRead(input.role, defaultsFor(input.collection.starter).access)) throw userError(`Only Owners and Managers add to ${input.collection.name}.`, "not_allowed");
  await ensureWorkspace(ctx, input.review.companyId);
  const entryId = await createEntry(ctx, {
    companyId: input.review.companyId,
    collectionId: input.collection._id,
    title: input.title.trim() || firstWords(d.question),
    body: input.body,
    origin: "gap",
    author: { kind: "member", memberId: input.memberId },
    provenance: { quote: d.question, ...(d.affects[0] ? { record: d.affects[0] } : {}) },
    createdBy: input.memberId,
    submit: true,
  });
  const entry = (await ctx.db.get(entryId))!;
  const approved = input.approve && canApprove(input.role, entry.access);
  if (approved) await approveVersion(ctx, entry, 1, { decidedBy: input.memberId, actor: input.actor, note: "Approved when answering a question Selestial couldn't answer." });
  const now = Date.now();
  await ctx.db.patch(input.review._id, {
    status: "resolved",
    entryId,
    resolvedBy: input.memberId,
    resolvedAt: now,
    resolution: approved ? `Answered in "${entry.title}". Agents use it now.` : `Answered in "${entry.title}", waiting for approval.`,
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: input.review.companyId, type: "knowledge.gap_answered", actor: input.actor, subject: { table: "knowledgeEntries", id: entryId }, data: { approved } });
  return { entryId, approved };
}

// ── A correction from Chat ──────────────────────────────────────────────────────────────────────

export async function saveCorrection(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    role: Role;
    memberId: Id<"members">;
    original: string;
    corrected: string;
    title?: string;
    collectionKey?: string;
    record: { table: string; id: string; label: string };
    /** A correction for one customer stays scoped to them as a client exception (lib/learning: decision review). */
    customerId?: Id<"customers">;
    agents?: NewEntry["agents"];
  },
): Promise<Id<"knowledgeEntries">> {
  const corrected = input.corrected.trim();
  if (!corrected) throw userError("Write what Selestial should say instead.");
  if (corrected.length > 4000) throw userError("Keep the correction under 4,000 characters, or write an entry in Company knowledge.");
  await ensureWorkspace(ctx, input.companyId);
  const collection = await collectionFrom(ctx, input.companyId, input.role, input.collectionKey ?? "policies");
  const original = input.original.trim().slice(0, 600);
  const entryId = await createEntry(ctx, {
    companyId: input.companyId,
    collectionId: collection._id,
    title: input.title?.trim() || firstWords(corrected),
    body: corrected,
    origin: "correction",
    author: { kind: "member", memberId: input.memberId },
    provenance: { record: input.record, quote: original },
    createdBy: input.memberId,
    submit: true,
    ...(input.customerId ? { kind: "exception" as const, appliesTo: { customerIds: [input.customerId] } } : {}),
    ...(input.agents ? { agents: input.agents } : {}),
  });
  const entry = (await ctx.db.get(entryId))!;
  await retag(ctx, entry, "correction", { kind: "correction", original, corrected: corrected.slice(0, 600), context: `From ${input.record.label}.` }, roleLevel(input.role));
  await recordEvent(ctx, { companyId: input.companyId, type: "knowledge.correction_saved", actor: { kind: "member", memberId: input.memberId }, subject: { table: "knowledgeEntries", id: entryId } });
  return entryId;
}

// ── A cleaner's suggestion from a visit ─────────────────────────────────────────────────────────

export async function suggestInstruction(
  ctx: MutationCtx,
  input: { job: Doc<"jobs">; cleaner: Doc<"cleaners">; text: string; actor: Actor },
): Promise<{ status: "sent" }> {
  const text = input.text.trim();
  if (text.length < 8) throw userError("Say a little more about what the crew should know.");
  if (text.length > 1000) throw userError("Keep it under 1,000 characters.");
  await ensureWorkspace(ctx, input.job.companyId);
  const collection = await collectionFrom(ctx, input.job.companyId, null, "standards");
  const service = input.job.serviceSnapshot?.name ?? input.job.serviceType;
  const first = input.cleaner.name.trim().split(/\s+/)[0] || "A cleaner";
  const record = { table: "jobs", id: input.job._id, label: `${service} visit` };
  const entryId = await createEntry(ctx, {
    companyId: input.job.companyId,
    collectionId: collection._id,
    title: firstWords(text),
    body: text,
    origin: "field",
    author: { kind: "cleaner", cleanerId: input.cleaner._id },
    provenance: { record, quote: text },
    // From one place: it starts as this property's. Widen it under Applies to if it holds everywhere.
    appliesTo: { propertyIds: [input.job.propertyId] },
    notes: { missing: ["Suggested from one visit, so it applies to this property only. Check it, and widen Applies to if it holds for every visit or this service."], conflicts: [] },
    submit: true,
  });
  const entry = (await ctx.db.get(entryId))!;
  await retag(ctx, entry, "suggestion", { kind: "suggestion", from: `${first}, a cleaner`, text, evidence: [record], uncertainty: "From one visit." }, "everyone", "low");
  await recordEvent(ctx, { companyId: input.job.companyId, type: "knowledge.suggestion_received", actor: input.actor, subject: { table: "knowledgeEntries", id: entryId } });
  return { status: "sent" };
}

// ── A person's reply to a client, for a question Selestial couldn't answer ──────────────────────

const RECENT_GAP_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Someone at the company wrote to a client while a question from that client's work is waiting in Needs review as
 * unanswered. Their reply may be the answer: it is offered beside the question as a suggestion, for Owners and
 * Managers only (it was written to one client). Nothing is drafted or used until an approver chooses to.
 */
export async function suggestFromReply(ctx: MutationCtx, input: { companyId: Id<"companies">; customerId: Id<"customers">; memberName: string; body: string; messageId: Id<"messages">; customerName: string }): Promise<boolean> {
  const since = Date.now() - RECENT_GAP_MS;
  const open = await ctx.db.query("knowledgeReviews").withIndex("by_company_status_updated", (q) => q.eq("companyId", input.companyId).eq("status", "open").gte("updatedAt", since)).order("desc").take(100);
  for (const gap of open) {
    const d = gap.detail;
    if (gap.kind !== "gap" || d.kind !== "gap") continue;
    let forThisClient = false;
    for (const record of d.affects) {
      if (record.table === "customers" && record.id === input.customerId) forThisClient = true;
      if (record.table === "careRequests") {
        const id = ctx.db.normalizeId("careRequests", record.id);
        const request = id ? await ctx.db.get(id) : null;
        if (request && request.companyId === input.companyId && request.customerId === input.customerId) forThisClient = true;
      }
      if (forThisClient) break;
    }
    if (!forThisClient) continue;
    await openReview(ctx, {
      companyId: input.companyId,
      kind: "suggestion",
      key: `reply:${gap._id}`,
      detail: {
        kind: "suggestion",
        from: `${input.memberName}, replying to ${input.customerName}`,
        text: input.body.trim().slice(0, 1200),
        evidence: [{ table: "messages", id: input.messageId, label: `Reply to ${input.customerName}`.slice(0, 120) }, { table: "knowledgeReviews", id: gap._id, label: d.question.slice(0, 120) }],
        uncertainty: `May answer "${d.question.slice(0, 160)}". It was written to one client: check it before it becomes the company's answer.`,
      },
      access: "managers",
      priority: "low",
    });
    return true;
  }
  return false;
}

/**
 * "Use as the answer": a suggestion from a reply becomes an entry in review, in the approver's words once they edit
 * it, and the question it answers is resolved and linked to it.
 */
export async function adoptSuggestion(ctx: MutationCtx, input: { review: Doc<"knowledgeReviews">; role: Role; memberId: Id<"members">; actor: Actor; collection: Doc<"knowledgeCollections"> }): Promise<Id<"knowledgeEntries">> {
  const d = input.review.detail;
  if (input.review.kind !== "suggestion" || d.kind !== "suggestion" || input.review.entryId) throw userError("This item can't be used as an answer.");
  if (input.review.status !== "open") throw userError("This suggestion was already decided.");
  if (!canRead(input.role, defaultsFor(input.collection.starter).access)) throw userError(`Only Owners and Managers add to ${input.collection.name}.`, "not_allowed");
  const gapRef = d.evidence.find((e) => e.table === "knowledgeReviews");
  const gapId = gapRef ? ctx.db.normalizeId("knowledgeReviews", gapRef.id) : null;
  const gap = gapId ? await ctx.db.get(gapId) : null;
  const question = gap?.detail.kind === "gap" ? gap.detail.question : null;
  await ensureWorkspace(ctx, input.review.companyId);
  const entryId = await createEntry(ctx, {
    companyId: input.review.companyId,
    collectionId: input.collection._id,
    title: question ? firstWords(question) : firstWords(d.text),
    body: d.text,
    origin: "suggestion",
    author: { kind: "member", memberId: input.memberId },
    provenance: { quote: question ?? d.text.slice(0, 300), record: d.evidence[0] },
    notes: { missing: ["Written to one client: take out their name, address or anything only about them, and keep only what holds for every client."], conflicts: [] },
    createdBy: input.memberId,
    submit: true,
  });
  const now = Date.now();
  await ctx.db.patch(input.review._id, { status: "resolved", entryId, resolvedBy: input.memberId, resolvedAt: now, resolution: "Used as an answer, waiting for approval.", updatedAt: now });
  if (gap && gap.companyId === input.review.companyId && gap.status === "open") await ctx.db.patch(gap._id, { status: "resolved", entryId, resolvedBy: input.memberId, resolvedAt: now, resolution: "Answered from a reply to a client, waiting for approval.", updatedAt: now });
  await recordEvent(ctx, { companyId: input.review.companyId, type: "knowledge.gap_answered", actor: input.actor, subject: { table: "knowledgeEntries", id: entryId }, data: { approved: false, from: "reply" } });
  return entryId;
}
