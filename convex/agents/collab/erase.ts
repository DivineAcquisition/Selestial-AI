/**
 * Taking shared work's words away: with the chat it came from, for one person's erasure request (lib/trust/erase.ts), and
 * past its time (`purge`). Questions, answers and a customer's reported concern can name a person, so they follow the
 * same rules as the records they were written from.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import { cancelConversation } from "./deliver";
import { OPEN_CONVERSATIONS } from "./schema";
import { DAY } from "./settings";
import { continuationsOf, requestsOf } from "./store";

/** Resolved shared work is kept this long: long enough to look back on a season, not for good. */
export const KEEP_DAYS = 400;
export const REMOVED = "Removed at the person's request.";

/** Deletes one conversation and everything under it. The runs stay in the run log. */
export async function eraseConversation(ctx: MutationCtx, id: Id<"agentConversations">): Promise<void> {
  for (;;) {
    const rows = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_conversation_seq", (q) => q.eq("conversationId", id))
      .take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length < 500) break;
  }
  for (const row of await requestsOf(ctx, id)) await ctx.db.delete(row._id);
  for (const row of await continuationsOf(ctx, id)) await ctx.db.delete(row._id);
  for (const row of await watchesOf(ctx, id)) await ctx.db.delete(row._id);
  const links = await ctx.db
    .query("agentConversationLinks")
    .withIndex("by_conversation", (q) => q.eq("conversationId", id))
    .take(100);
  for (const row of links) await ctx.db.delete(row._id);
  await ctx.db.delete(id);
}

/**
 * Removes the words of every conversation about a person's record: what was asked, answered and concluded. That it happened,
 * between which agents and when, stays; a reader sees it was removed. One still going on ends: there is nobody left to ask about.
 */
export async function redactAbout(ctx: MutationCtx, companyId: Id<"companies">, key: string): Promise<number> {
  const links = await ctx.db
    .query("agentConversationLinks")
    .withIndex("by_company_key_last", (q) => q.eq("companyId", companyId).eq("key", key))
    .take(500);
  const now = Date.now();
  for (const link of links) {
    const conversation = await ctx.db.get(link.conversationId);
    if (!conversation) continue;
    if (OPEN_CONVERSATIONS.includes(conversation.status)) await cancelConversation(ctx, conversation, null, "The person's details were erased.");
    const messages = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_conversation_seq", (q) => q.eq("conversationId", conversation._id))
      .take(1000);
    for (const row of messages) if (!row.redactedAt) await ctx.db.patch(row._id, { text: REMOVED, evidence: undefined, findings: undefined, unknowns: undefined, recommendation: undefined, actions: undefined, check: undefined, redactedAt: now });
    for (const request of await requestsOf(ctx, conversation._id)) await ctx.db.patch(request._id, { question: REMOVED, expected: undefined, constraints: [], closedWhy: undefined, ...(request.missing ? { missing: { ...request.missing, question: REMOVED, reason: "" } } : {}) });
    // What was being watched for says why, in words that can name them.
    for (const row of await watchesOf(ctx, conversation._id)) await ctx.db.patch(row._id, { purpose: REMOVED, pending: undefined });
    await ctx.db.patch(conversation._id, { subject: "Removed", preview: REMOVED, ...((await ctx.db.get(conversation._id))?.outcome ? { outcome: REMOVED } : {}) });
  }
  // A watch on the person's own record that no shared work was opened for: it has nothing left to wait for.
  for (const row of await companyWatches(ctx, companyId)) if (row.subject === key && row.purpose !== REMOVED) await ctx.db.patch(row._id, { purpose: REMOVED, pending: undefined, ...(row.status === "active" ? { status: "cancelled" as const, endedWhy: "The person's details were erased." } : {}) });
  return links.length;
}

const WATCH_STATUSES = ["active", "done", "cancelled", "expired"] as const;

async function watchesOf(ctx: MutationCtx, id: Id<"agentConversations">) {
  const rows = [];
  for (const status of WATCH_STATUSES)
    rows.push(
      ...(await ctx.db
        .query("agentSubscriptions")
        .withIndex("by_conversation", (q) => q.eq("conversationId", id).eq("status", status))
        .take(200)),
    );
  return rows;
}

async function companyWatches(ctx: MutationCtx, companyId: Id<"companies">) {
  const rows = [];
  for (const status of WATCH_STATUSES)
    rows.push(
      ...(await ctx.db
        .query("agentSubscriptions")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .order("desc")
        .take(500)),
    );
  return rows;
}

const MAX_SCRUB = 4000;

/** Rewrites every text in the company's shared work with `fix`, for a name that must go. Returns how many rows changed. */
export async function scrubShared(ctx: MutationCtx, companyId: Id<"companies">, fix: (text: string) => string): Promise<number> {
  const deep = <V>(value: V): V => {
    if (typeof value === "string") return fix(value) as V;
    if (Array.isArray(value)) return value.map(deep) as V;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, deep(inner)])) as V;
    return value;
  };
  let changed = 0;
  const messages = await ctx.db
    .query("agentConversationMessages")
    .withIndex("by_company_at", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(MAX_SCRUB);
  for (const row of messages) {
    const before = { text: row.text, evidence: row.evidence, unknowns: row.unknowns, recommendation: row.recommendation, actions: row.actions, check: row.check, findings: row.findings, outdated: row.outdated };
    const after = deep(before);
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    await ctx.db.patch(row._id, after);
    changed++;
  }
  const conversations = await ctx.db
    .query("agentConversations")
    .withIndex("by_company_last", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(1000);
  for (const row of conversations) {
    const before = { subject: row.subject, preview: row.preview, outcome: row.outcome };
    const after = deep(before);
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      await ctx.db.patch(row._id, after);
      changed++;
    }
    for (const request of await requestsOf(ctx, row._id)) {
      const old = { question: request.question, expected: request.expected, constraints: request.constraints, closedWhy: request.closedWhy, missing: request.missing };
      const next = deep(old);
      if (JSON.stringify(next) !== JSON.stringify(old)) {
        await ctx.db.patch(request._id, next);
        changed++;
      }
    }
  }
  for (const row of await companyWatches(ctx, companyId)) {
    const before = { purpose: row.purpose, pending: row.pending, endedWhy: row.endedWhy };
    const after = deep(before);
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    await ctx.db.patch(row._id, after);
    changed++;
  }
  return changed;
}

/** Shared work that ended long ago goes, a bounded batch a day (convex/crons.ts). */
export const purge = internalMutation({
  args: { before: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const before = args.before ?? Date.now() - KEEP_DAYS * DAY;
    let removed = 0;
    for (const status of ["resolved", "cancelled", "blocked"] as const) {
      const rows = await ctx.db
        .query("agentConversations")
        .withIndex("by_status_last", (q) => q.eq("status", status).lt("lastAt", before))
        .take(10);
      for (const row of rows) await eraseConversation(ctx, row._id);
      removed += rows.length;
    }
    if (removed >= 10) await ctx.scheduler.runAfter(0, internal.agents.collab.erase.purge, { before });
    return removed;
  },
});
