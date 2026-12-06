/**
 * Improving Company Knowledge from work: answering a question Selestial couldn't, and "Remember this for next
 * time" on a Chat answer. Each makes an entry that agents use only once an Owner or Manager approves it.
 * A cleaner's "Suggest an instruction" is in links.ts and myWork.ts, through the same library.
 */
import { v } from "convex/values";

import { companyMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember } from "./lib/events";
import { adoptSuggestion, answerGap as answer, saveCorrection } from "./lib/knowledge/improve";
import { canApprove, canRead, collectionFor } from "./lib/knowledge/store";

/** Answers an open gap with a new entry; an approver may approve it at once, so agents can use it now. */
export const answerGap = companyMutation({
  fullPlan: true,
  args: { reviewId: v.string(), collectionId: v.string(), title: v.string(), body: v.string(), approve: v.boolean() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgeReviews", args.reviewId);
    const review = id ? await ctx.db.get(id) : null;
    if (!review || review.companyId !== ctx.companyId || !canRead(ctx.role, review.access)) notFound();
    if (!canApprove(ctx.role, review.access)) throw userError("Owners and Managers answer these questions.", "not_allowed");
    if (!args.body.trim()) throw userError("Write the answer.");
    const collection = await collectionFor(ctx, ctx.companyId, args.collectionId);
    return answer(ctx, { review, role: ctx.role, memberId: ctx.member._id, actor: byMember(ctx), collection, title: args.title, body: args.body, approve: args.approve });
  },
});

/**
 * "Remember this for next time" on one of Selestial's answers in Company Chat: the corrected words become an entry
 * in Needs review, with what Selestial said beside them. Only the person whose chat it is can correct it.
 */
export const correct = companyMutation({
  fullPlan: true,
  args: { messageId: v.string(), corrected: v.string(), title: v.optional(v.string()), collection: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("chatMessages", args.messageId);
    const message = id ? await ctx.db.get(id) : null;
    if (!message || message.companyId !== ctx.companyId || message.role !== "assistant") notFound();
    const conversation = await ctx.db.get(message.conversationId);
    if (!conversation || conversation.companyId !== ctx.companyId || conversation.createdBy !== ctx.member._id || conversation.deletedAt !== undefined) notFound();
    const original = [message.text ?? "", ...(message.parts ?? []).map((p) => (p.kind === "text" ? p.text : ""))].join("\n").trim();
    const entryId = await saveCorrection(ctx, {
      companyId: ctx.companyId,
      role: ctx.role,
      memberId: ctx.member._id,
      original,
      corrected: args.corrected,
      title: args.title,
      collectionKey: args.collection,
      record: { table: "conversations", id: conversation._id, label: "Company Chat" },
    });
    return { entryId };
  },
});

/** "Use as the answer" on a suggestion made from a reply to a client: an entry in review, for an approver to edit. */
export const useSuggestion = companyMutation({
  fullPlan: true,
  args: { reviewId: v.string(), collectionId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("knowledgeReviews", args.reviewId);
    const review = id ? await ctx.db.get(id) : null;
    if (!review || review.companyId !== ctx.companyId || !canRead(ctx.role, review.access)) notFound();
    if (!canApprove(ctx.role, review.access)) throw userError("Owners and Managers decide suggestions.", "not_allowed");
    const collection = await collectionFor(ctx, ctx.companyId, args.collectionId);
    const entryId = await adoptSuggestion(ctx, { review, role: ctx.role, memberId: ctx.member._id, actor: byMember(ctx), collection });
    return { entryId };
  },
});
