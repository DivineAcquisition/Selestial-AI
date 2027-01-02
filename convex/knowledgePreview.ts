/**
 * Test what Selestial knows (docs/knowledge/00-architecture.md, section 9).
 *
 * A person asks a question as Company Chat or as one of the agents would be asked it, and sees the answer that
 * reader would give from approved knowledge only, with the entries it rests on. Office tests Company Chat, which
 * is what they use; Owners and Managers can test every agent.
 *
 * Billing (decision of December 6, 2026): one answer costs the same as a Chat answer (task
 * knowledge_preview_answer, 1 credit). When nothing approved applies, the answer is "nothing approved answers this"
 * without a model call and without a charge. A failed answer is never charged.
 *
 * Questions worth keeping become test questions (knowledgeEvalQuestions). Re-checking them uses retrieval only and
 * is free: it shows whether the entries a good answer needs are still found for that reader, on demand and after
 * knowledge changes.
 *
 * No back door: a stored answer is shown only while every entry it rests on is live, at the version it used, and
 * readable by the person looking. Answers are deleted after 30 days.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { REGISTRY } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { companyMutation, companyQuery, managerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { previewAnswer } from "./lib/knowledge/model";
import { forModel, readerLabel, retrieve, type Reader } from "./lib/knowledge/retrieve";
import { KNOWLEDGE_READERS, type KnowledgeReader } from "./lib/knowledge/schema";
import { canRead, ensureWorkspace, isLive } from "./lib/knowledge/store";
import { consult } from "./lib/knowledge/use";
import { allow } from "./lib/rateLimit";
import { isManager, type Role } from "./lib/roles";
import { literals } from "./lib/statuses";

const QUESTION_MAX = 500;
const KEEP_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const EVAL_LIMIT = 50;
const PAGE = "/app/knowledge/test";

/** Where each agent's words go, as in its own work (Phase 4): the same permissions the test answers with. */
const AUDIENCE: Record<Exclude<KnowledgeReader, "chat">, "external" | "team" | "managers"> = {
  sales: "external",
  recruiter: "external",
  "customer-care": "external",
  marketing: "external",
  dispatch: "team",
  quality: "managers",
  retention: "managers",
};

function readerFor(name: KnowledgeReader, member: { role: Role; memberId: Id<"members"> }): Reader {
  return name === "chat" ? { kind: "member", role: member.role, memberId: member.memberId } : { kind: "agent", agent: name, audience: AUDIENCE[name] };
}

function mayTest(role: Role, reader: KnowledgeReader): boolean {
  return reader === "chat" || isManager(role);
}

// ── Asking ──────────────────────────────────────────────────────────────────────────────────────

export const ask = companyMutation({
  fullPlan: true,
  args: { question: v.string(), reader: literals(KNOWLEDGE_READERS) },
  handler: async (ctx, args) => {
    const question = args.question.trim().slice(0, QUESTION_MAX);
    if (!question) throw userError("Type a question to test.");
    if (!mayTest(ctx.role, args.reader)) throw userError("Only Owners and Managers can test the agents. You can test Company Chat.");
    if (!(await allow(ctx, `knowledge.preview:${ctx.member._id}`, 30, 60 * 60 * 1000))) throw userError("That's a lot of test questions in an hour. Try again later.");
    await ensureWorkspace(ctx, ctx.companyId);
    const reader = readerFor(args.reader, { role: ctx.role, memberId: ctx.member._id });
    // A test records its use (so Agent usage shows tests apart from work) but never opens a gap.
    const found = await consult(ctx, { companyId: ctx.companyId, reader, query: question, purpose: "preview", recordGap: false });
    const base = {
      companyId: ctx.companyId,
      memberId: ctx.member._id,
      reader: args.reader,
      question,
      cited: [],
      found: [...new Set(found.passages.map((p) => p.entryId))],
      playbook: found.playbook.map((f) => `${f.playbook} Playbook: ${f.label}`),
      conflicts: found.conflicts.map((c) => c.note),
      createdAt: Date.now(),
    };
    if (found.missing) {
      const previewId = await ctx.db.insert("knowledgePreviews", { ...base, status: "nothing", charged: 0, note: "Nothing approved answers this. Nothing was charged." });
      return { ok: true as const, previewId, charged: 0 };
    }
    const previewId = await ctx.db.insert("knowledgePreviews", { ...base, status: "answering", charged: 0 });
    const opened = await openExecution(ctx, {
      company: ctx.company,
      key: `knowledge.preview:${previewId}`,
      agent: "knowledge",
      task: "knowledge_preview_answer",
      units: 1,
      autonomous: false,
      memberId: ctx.member._id,
      source: { table: "knowledgePreviews", id: previewId },
      origin: "member",
      link: { label: "Test what Selestial knows", path: PAGE },
    });
    if (!opened.ok) {
      await ctx.db.patch(previewId, { status: "failed", note: opened.message });
      return { ok: false as const, message: opened.message };
    }
    await ctx.db.patch(previewId, { executionId: opened.executionId, charged: opened.credits });
    await ctx.scheduler.runAfter(0, internal.knowledgePreview.answer, { previewId });
    return { ok: true as const, previewId, charged: opened.credits };
  },
});

/** Retrieval again, at answer time, so nothing restricted is kept on the row in between. */
export const toAnswer = internalQuery({
  args: { previewId: v.id("knowledgePreviews") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.previewId);
    if (!row || row.status !== "answering" || !row.executionId) return null;
    const member = await ctx.db.get(row.memberId);
    if (!member || member.companyId !== row.companyId) return null;
    const reader = readerFor(row.reader, { role: member.role, memberId: member._id });
    const found = await retrieve(ctx, { companyId: row.companyId, reader, query: row.question });
    const external = reader.kind === "agent" && reader.audience === "external";
    return {
      executionId: row.executionId,
      question: row.question,
      reader: readerLabel(row.reader),
      external,
      missing: found.missing,
      knowledge: forModel(found, { external }),
      refs: found.passages.map((p) => p.ref),
    };
  },
});

export const answer = internalAction({
  args: { previewId: v.id("knowledgePreviews") },
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runQuery(internal.knowledgePreview.toAnswer, args);
    if (!job) return null;
    if (job.missing) {
      await ctx.runMutation(internal.knowledgePreview.ended, { previewId: args.previewId, note: "Nothing approved answers this any more. Nothing was charged.", nothing: true });
      return null;
    }
    const reserved = await reserveExecution(ctx, job.executionId);
    if (!reserved.ok) {
      await ctx.runMutation(internal.knowledgePreview.ended, { previewId: args.previewId, note: reserved.message });
      return null;
    }
    const outcome = await previewAnswer(paidAi(ctx, { payer: { executionId: job.executionId }, agent: "knowledge", what: "knowledge.preview_answer" }), { question: job.question, reader: job.reader, external: job.external, knowledge: job.knowledge, refs: job.refs });
    if (!outcome.ok) {
      await ctx.runMutation(internal.knowledgePreview.ended, { previewId: args.previewId, note: outcome.note });
      return null;
    }
    await ctx.runMutation(internal.knowledgePreview.answered, { previewId: args.previewId, answer: outcome.preview.answer, cited: outcome.preview.cited, unsure: outcome.preview.unsure, model: outcome.model.model, usage: outcome.usage });
    return null;
  },
});

export const ended = internalMutation({
  args: { previewId: v.id("knowledgePreviews"), note: v.string(), nothing: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.previewId);
    if (!row || row.status !== "answering") return null;
    if (row.executionId) await finishExecution(ctx, row.executionId, { ended: "failed" });
    await ctx.db.patch(row._id, { status: args.nothing ? "nothing" : "failed", note: args.note.slice(0, 400), charged: 0 });
    return null;
  },
});

export const answered = internalMutation({
  args: { previewId: v.id("knowledgePreviews"), answer: v.string(), cited: v.array(v.string()), unsure: v.boolean(), model: v.string(), usage: v.object({ inputTokens: v.number(), outputTokens: v.number() }) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.previewId);
    if (!row || row.status !== "answering" || !row.executionId) return null;
    const entry = REGISTRY.chat.primary;
    await recordUsage(ctx, { companyId: row.companyId, memberId: row.memberId, feature: "knowledge_read", capability: "chat", model: { provider: entry.provider, model: args.model, rates: entry.rates }, units: args.usage, outcome: "ok" });
    // The refs the answer used, mapped to the entries and versions retrieval gives for this reader now.
    const member = await ctx.db.get(row.memberId);
    const reader = readerFor(row.reader, { role: member?.role ?? "office", memberId: row.memberId });
    const found = await retrieve(ctx, { companyId: row.companyId, reader, query: row.question });
    const byRef = new Map(found.passages.map((p) => [p.ref, p]));
    const cited = dedupe(args.cited.map((ref) => byRef.get(ref)).filter((p) => p !== undefined).map((p) => ({ entryId: p.entryId, version: p.version, title: p.title.slice(0, 160) })));
    await finishExecution(ctx, row.executionId, { completedUnits: 1 });
    // What billing took, not what was expected: an answer that comes after its hold ended is free.
    const charged = (await ctx.db.get(row.executionId))?.charged ?? 0;
    await ctx.db.patch(row._id, { status: "answered", charged, answer: args.answer.slice(0, 3000), unsure: args.unsure, cited });
    return null;
  },
});

function dedupe<T extends { entryId: Id<"knowledgeEntries"> }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.entryId) ? false : (seen.add(row.entryId), true)));
}

// ── Reading them back ───────────────────────────────────────────────────────────────────────────

/**
 * Whether a stored answer may still be shown to this person: every entry it rests on is live, at the version it
 * used, and readable by them. Otherwise the words are withheld and they are asked to test again.
 */
async function stillShown(ctx: QueryCtx, row: Doc<"knowledgePreviews">, role: Role): Promise<boolean> {
  for (const item of row.cited) {
    const entry = await ctx.db.get(item.entryId);
    if (!entry || entry.companyId !== row.companyId || !isLive(entry) || entry.liveVersion !== item.version || !canRead(role, entry.access)) return false;
  }
  return true;
}

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("knowledgePreviews")
      .withIndex("by_company_member_created", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .order("desc")
      .take(20);
    const keptQuestions = isManager(ctx.role) ? await ctx.db.query("knowledgeEvalQuestions").withIndex("by_company_reader", (q) => q.eq("companyId", ctx.companyId)).take(EVAL_LIMIT) : [];
    const items = [];
    for (const row of rows) {
      const shown = row.status !== "answered" || (await stillShown(ctx, row, ctx.role));
      items.push({
        id: row._id,
        reader: row.reader,
        readerLabel: readerLabel(row.reader),
        question: row.question,
        status: row.status,
        answer: shown ? (row.answer ?? null) : null,
        withheld: !shown,
        unsure: row.unsure ?? false,
        cited: shown ? row.cited.map((c) => ({ entryId: c.entryId, title: c.title, version: c.version })) : [],
        playbook: row.playbook,
        conflicts: row.conflicts,
        note: row.note ?? null,
        charged: row.charged,
        kept: keptQuestions.some((q) => q.reader === row.reader && q.question === row.question),
        at: row.createdAt,
      });
    }
    return {
      items,
      readers: KNOWLEDGE_READERS.filter((r) => mayTest(ctx.role, r)).map((r) => ({ value: r, label: readerLabel(r) })),
      canKeep: isManager(ctx.role),
    };
  },
});

export const remove = companyMutation({
  args: { previewId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgePreviews", args.previewId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== ctx.companyId || row.memberId !== ctx.member._id) notFound();
    if (row.status === "answering") throw userError("Wait for the answer, then remove it.");
    await ctx.db.delete(row._id);
    return null;
  },
});

/** Answers older than 30 days are deleted, a page at a time. */
export const purgeOld = internalMutation({
  args: {},
  handler: async (ctx) => {
    const before = Date.now() - KEEP_DAYS * DAY;
    const rows = await ctx.db.query("knowledgePreviews").withIndex("by_created", (q) => q.lt("createdAt", before)).take(200);
    for (const row of rows) {
      if (row.status === "answering" && row.executionId) await finishExecution(ctx, row.executionId, { ended: "failed" });
      await ctx.db.delete(row._id);
    }
    if (rows.length === 200) await ctx.scheduler.runAfter(0, internal.knowledgePreview.purgeOld, {});
    return null;
  },
});

// ── Test questions ──────────────────────────────────────────────────────────────────────────────

/** Keeps a tested question: re-checked for free after knowledge changes, against the entries its answer used. */
export const keep = managerMutation({
  args: { previewId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgePreviews", args.previewId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== ctx.companyId || row.memberId !== ctx.member._id) notFound();
    const existing = await ctx.db.query("knowledgeEvalQuestions").withIndex("by_company_reader", (q) => q.eq("companyId", ctx.companyId)).take(EVAL_LIMIT + 1);
    if (existing.some((q) => q.reader === row.reader && q.question === row.question)) return null;
    if (existing.length >= EVAL_LIMIT) throw userError(`You can keep up to ${EVAL_LIMIT} test questions. Remove one first.`);
    const expected = row.cited.length ? row.cited.map((c) => c.entryId) : row.found;
    const now = Date.now();
    await ctx.db.insert("knowledgeEvalQuestions", {
      companyId: ctx.companyId,
      reader: row.reader,
      question: row.question,
      expected,
      last: { at: now, cited: row.found, ok: expected.length ? expected.every((e) => row.found.includes(e)) : row.status === "nothing" },
      createdBy: ctx.member._id,
      createdAt: now,
    });
    return null;
  },
});

export const removeQuestion = managerMutation({
  args: { questionId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgeEvalQuestions", args.questionId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== ctx.companyId) notFound();
    await ctx.db.delete(row._id);
    return null;
  },
});

/** Kept questions, for Owners and Managers, with whether the knowledge they need is still found. */
export const questions = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isManager(ctx.role)) return [];
    const rows = await ctx.db.query("knowledgeEvalQuestions").withIndex("by_company_reader", (q) => q.eq("companyId", ctx.companyId)).take(EVAL_LIMIT);
    const out = [];
    for (const row of rows) {
      const expected = [];
      for (const entryId of row.expected) {
        const entry = await ctx.db.get(entryId);
        if (entry && entry.companyId === ctx.companyId && canRead(ctx.role, entry.access)) expected.push({ entryId, title: entry.title, live: isLive(entry) });
        else expected.push({ entryId: null, title: "An entry you can't see, or one that was deleted", live: false });
      }
      out.push({ id: row._id, reader: row.reader, readerLabel: readerLabel(row.reader), question: row.question, expected, ok: row.last?.ok ?? null, checkedAt: row.last?.at ?? null });
    }
    return out.sort((a, b) => Number(a.ok ?? true) - Number(b.ok ?? true));
  },
});

/**
 * Re-checks kept questions with retrieval only: no model, no charge, no usage record. A question passes when every
 * entry its answer rested on is still found for that reader. A question kept while nothing answered it passes only
 * while nothing is found, so a new entry for it shows up as worth testing again.
 */
async function recheckCompany(ctx: MutationCtx, companyId: Id<"companies">, since: number): Promise<number> {
  const rows = await ctx.db.query("knowledgeEvalQuestions").withIndex("by_company_reader", (q) => q.eq("companyId", companyId)).take(EVAL_LIMIT);
  // Several changes in a row (a Drive sync) schedule several re-checks: the first one does the work.
  if (rows.length && rows.every((r) => (r.last?.at ?? 0) > since)) return 0;
  const now = Date.now();
  for (const row of rows) {
    const member = await ctx.db.get(row.createdBy);
    const reader = readerFor(row.reader, { role: member?.role ?? "manager", memberId: row.createdBy });
    const found = await retrieve(ctx, { companyId, reader, query: row.question, now });
    const ids = [...new Set(found.passages.map((p) => p.entryId))];
    const ok = row.expected.length ? row.expected.every((e) => ids.includes(e)) : found.missing;
    await ctx.db.patch(row._id, { last: { at: now, cited: ids, ok } });
  }
  return rows.length;
}

export const check = managerMutation({
  args: {},
  handler: async (ctx) => ({ checked: await recheckCompany(ctx, ctx.companyId, Number.POSITIVE_INFINITY) }),
});

export const recheck = internalMutation({
  args: { companyId: v.id("companies"), since: v.number() },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) return null;
    await recheckCompany(ctx, args.companyId, args.since);
    return null;
  },
});
