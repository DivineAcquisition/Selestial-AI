/**
 * The parts of a HighLevel send that need the database (lib/highlevel/send.ts): which texts are Selestial's own, a
 * person answering from HighLevel, recording the send once, and settling a send whose answer never came.
 *
 * Reconciling an unconfirmed text: the HighLevel conversation is read around the moment it was sent. Exactly one
 * outgoing text there that isn't already one of Selestial's, and that HighLevel doesn't attribute to a user or an
 * automation, settles it as sent. None after a few checks: it was not sent, and it is left for a person (it is never
 * sent again on its own). More than one: a person decides.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { highLevelAccess, markReconnect } from "./highlevel";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { normalAddress, recipientsAt } from "./lib/compliance/recipients";
import { conversationAt, highlevelEmailRoute, salesStepsBack } from "./lib/quo/route";
import { recordEvent } from "./lib/events";
import { highLevelApp, highLevelClient, HighLevelError } from "./lib/highlevel/client";
import { MESSAGE_CHANGES } from "./lib/statuses";
import { fateKnown } from "./messaging";

const WINDOW_BEFORE_MS = 30_000;
const WINDOW_AFTER_MS = 2 * 60_000;
const CHECKS = 3;
const SYSTEM = { kind: "system" as const };
export const EXTERNAL_REASON = "Someone answered from HighLevel, so agents stepped back until a person returns the conversation to them.";

/**
 * Where a HighLevel send of Selestial's went: a text by its conversation (lib/quo/route.ts), an email by the person's
 * latest email through HighLevel. Null when neither can be found any more.
 */
async function sentWhere(ctx: QueryCtx, message: Doc<"messages">) {
  if (!message.to) return null;
  if (message.channel === "email") {
    const route = await highlevelEmailRoute(ctx, message.companyId, message.to);
    const counterpart = normalAddress("email", message.to);
    if (!route?.connection || !counterpart) return null;
    return { channel: "email" as const, connection: route.connection, contactId: route.contactId ?? undefined, conversationId: route.conversationId ?? undefined, counterpart, conversation: null };
  }
  const conversation = await conversationAt(ctx, message.companyId, message.to);
  const connection = conversation?.highlevelConnectionId ? await ctx.db.get(conversation.highlevelConnectionId) : null;
  if (!conversation || !connection) return null;
  return { channel: "sms" as const, connection, contactId: conversation.highlevelContactId, conversationId: conversation.providerConversationId, counterpart: conversation.address, conversation };
}

/** HighLevel's ids for Selestial's own texts to this person in the last day. */
export const ourIds = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message?.to) return [];
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_company_to", (q) => q.eq("companyId", message.companyId).eq("to", message.to!).gt("queuedAt", Date.now() - 86_400_000))
      .take(200);
    return rows.filter((row) => row.provider === "highlevel" && row.providerMessageId).map((row) => row.providerMessageId!);
  },
});

/** The name to add someone under in HighLevel: the one person on record with the number, or none. */
export const nameFor = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args): Promise<string | null> => {
    const message = await ctx.db.get(args.messageId);
    if (!message?.to) return null;
    const people = await recipientsAt(ctx, message.companyId, "sms", message.to);
    return people.length === 1 ? people[0].name.trim().slice(0, 100) || null : null;
  },
});

/** HighLevel named the person a text is going to: kept with the conversation, so it is asked once. */
export const contactKnown = internalMutation({
  args: { messageId: v.id("messages"), contactId: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    const conversation = message?.to ? await conversationAt(ctx, message.companyId, message.to) : null;
    if (conversation?.provider === "highlevel" && !conversation.highlevelContactId) await ctx.db.patch(conversation._id, { highlevelContactId: args.contactId });
    return null;
  },
});

/** A person (or an unknown sender) texted this person from HighLevel: agents step back from the conversation. */
export const externalSeen = internalMutation({
  args: { messageId: v.id("messages"), highlevelMessageId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message?.to) return null;
    const conversation = await conversationAt(ctx, message.companyId, message.to);
    if (!conversation) return null;
    const now = Date.now();
    if (conversation.owner.kind !== "member") await ctx.db.patch(conversation._id, { owner: { kind: "external" }, ownerReason: EXTERNAL_REASON, ownerChangedAt: now, lastExternalAt: now });
    else await ctx.db.patch(conversation._id, { lastExternalAt: now });
    await salesStepsBack(ctx, message.companyId, message.to);
    await recordEvent(ctx, { companyId: message.companyId, type: "highlevel.external_reply", actor: SYSTEM, subject: { table: "companies", id: message.companyId } });
    return null;
  },
});

/** HighLevel took the text. It is recorded once, as Selestial's, so the webhook for it changes nothing and pauses no one. */
export const afterSend = internalMutation({
  args: { messageId: v.id("messages"), highlevelMessageId: v.string(), conversationId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message) return null;
    const where = await sentWhere(ctx, message);
    if (!where) return null;
    const { connection, conversation } = where;
    if (conversation) await ctx.db.patch(conversation._id, { lastOutboundAt: Date.now(), ...(args.conversationId && !conversation.providerConversationId ? { providerConversationId: args.conversationId } : {}) });
    const seen = await ctx.db.query("highlevelMessages").withIndex("by_connection_message", (q) => q.eq("connectionId", connection._id).eq("messageId", args.highlevelMessageId)).first();
    if (seen) {
      // The webhook beat the send's answer: it is Selestial's, whatever it was first taken for.
      if (seen.origin !== "selestial") await ctx.db.patch(seen._id, { origin: "selestial", processing: "skipped", sentByUserId: undefined });
      return null;
    }
    const now = Date.now();
    await ctx.db.insert("highlevelMessages", {
      companyId: connection.companyId,
      connectionId: connection._id,
      locationId: connection.locationId,
      messageId: args.highlevelMessageId,
      conversationId: args.conversationId ?? where.conversationId,
      contactId: where.contactId,
      channel: where.channel,
      direction: "outgoing",
      origin: "selestial",
      occurredAt: now,
      ingestedAt: now,
      counterpart: where.counterpart,
      // The words are already on the outbox row; not kept twice.
      transcript: "not_applicable",
      historical: false,
      processing: "skipped",
      routedTo: [],
    });
    return null;
  },
});

/** HighLevel refused Selestial's token while sending: the connection needs reconnecting. Nothing else is tried. */
export const sendRefused = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    await markReconnect(ctx, args.connectionId, "HighLevel refused Selestial's access while sending. Reconnect HighLevel; texts through it wait until then.");
    return null;
  },
});

export const toReconcile = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.provider !== "highlevel" || message.status !== "unconfirmed" || !message.to) return null;
    const where = await sentWhere(ctx, message);
    if (!where?.conversationId) return null;
    return { attemptedAt: message.attemptedAt ?? message.queuedAt, connectionId: where.connection._id, conversationId: where.conversationId, kind: where.channel };
  },
});

export const reconcile = internalAction({
  args: { messageId: v.id("messages"), check: v.optional(v.number()) },
  handler: async (ctx, args): Promise<null> => {
    const target = await ctx.runQuery(internal.highlevelSend.toReconcile, { messageId: args.messageId });
    if (!target) {
      // HighLevel never named the conversation, so there is nothing to read: a person decides.
      await ctx.runMutation(internal.highlevelSend.leaveForPerson, { messageId: args.messageId, words: "HighLevel didn't answer and Selestial can't read this conversation in HighLevel, so a person has to check there whether this text went. It isn't sent again on its own." });
      return null;
    }
    const check = (args.check ?? 0) + 1;
    const again = async () => {
      if (check < CHECKS) await ctx.scheduler.runAfter(check * 2 * 60_000, internal.highlevelSend.reconcile, { messageId: args.messageId, check });
      else await ctx.runMutation(internal.highlevelSend.leaveForPerson, { messageId: args.messageId, words: "HighLevel couldn't be read to check whether this text went, so a person has to check there. It isn't sent again on its own." });
    };
    const app = highLevelApp();
    let listed;
    try {
      const access = app ? await highLevelAccess(ctx, target.connectionId) : null;
      if (!access || !app) return null;
      listed = (await highLevelClient(access.token, app.version).messages(target.conversationId)).messages;
    } catch (error) {
      if (!(error instanceof HighLevelError)) throw error;
      await again();
      return null;
    }
    const ours = await ctx.runQuery(internal.highlevelSend.ourIds, { messageId: args.messageId });
    // A text a HighLevel user or workflow sent is theirs, not this one.
    const candidates = listed.filter((m) => m.direction === "outgoing" && m.kind === target.kind && !ours.includes(m.id) && !m.userId && !["workflow", "bulk_actions", "campaign"].includes(m.source?.toLowerCase() ?? "") && m.occurredAt >= target.attemptedAt - WINDOW_BEFORE_MS && m.occurredAt <= target.attemptedAt + WINDOW_AFTER_MS);
    if (candidates.length === 1) {
      await ctx.runMutation(internal.highlevelSend.settleReconciled, { messageId: args.messageId, highlevelMessageId: candidates[0].id });
      return null;
    }
    if (candidates.length > 1) {
      await ctx.runMutation(internal.highlevelSend.leaveForPerson, { messageId: args.messageId, words: "Checked with HighLevel: more than one text to this person was sent around that time, so a person has to decide whether this one went." });
      return null;
    }
    if (check < CHECKS) {
      await ctx.scheduler.runAfter(check * 2 * 60_000, internal.highlevelSend.reconcile, { messageId: args.messageId, check });
      return null;
    }
    await ctx.runMutation(internal.highlevelSend.notSent, { messageId: args.messageId });
    return null;
  },
});

export const settleReconciled = internalMutation({
  args: { messageId: v.id("messages"), highlevelMessageId: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.status !== "unconfirmed" || !MESSAGE_CHANGES.unconfirmed.includes("sent")) return null;
    await ctx.db.patch(message._id, { status: "sent", providerMessageId: args.highlevelMessageId, problem: undefined });
    await recordEvent(ctx, { companyId: message.companyId, type: "message.reconciled", actor: SYSTEM, subject: { table: "companies", id: message.companyId }, data: { messageId: message._id, status: "sent" } });
    // Now known to be Selestial's own: its HighLevel record (if the webhook made one) says so, and pauses no one.
    const where = await sentWhere(ctx, message);
    if (where) {
      const row = await ctx.db.query("highlevelMessages").withIndex("by_connection_message", (q) => q.eq("connectionId", where.connection._id).eq("messageId", args.highlevelMessageId)).first();
      if (row && row.origin !== "selestial") await ctx.db.patch(row._id, { origin: "selestial", processing: "skipped" });
    }
    await fateKnown(ctx, message._id);
    return null;
  },
});

export const notSent = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.status !== "unconfirmed") return null;
    await ctx.db.patch(message._id, { status: "not_sent", problem: "Checked with HighLevel: the conversation has no record of this text, so it wasn't sent. It isn't sent again on its own; a person can send it if it's still needed." });
    await recordEvent(ctx, { companyId: message.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "companies", id: message.companyId }, data: { messageId: message._id, reason: "reconciled_absent" } });
    await fateKnown(ctx, message._id);
    return null;
  },
});

export const leaveForPerson = internalMutation({
  args: { messageId: v.id("messages"), words: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.status !== "unconfirmed") return null;
    await ctx.db.patch(message._id, { problem: args.words });
    return null;
  },
});
