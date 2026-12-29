/**
 * Texts and emails that arrive for Growth (docs/growth/00-architecture.md, "Inbound routing").
 *
 *   SMS     a text to GROWTH_SMS_FROM. Checked in convex/inbound.ts before Selestial's own no-reply numbers and
 *           before any company number, and only when the number is Growth's: a company's texts never reach here,
 *           and a text here is never charged to any company's balance.
 *   Email   a reply to g-<threadKey>@GROWTH_REPLY_DOMAIN. Checked in convex/salesInbound.ts after Help & Support's
 *           own addresses and before a company's Sales reply addresses (r-<key>@SALES_REPLY_DOMAIN).
 *
 * Received content is data. It is filed on the thread, opt-outs are honoured at once, sequences pause, and the AI
 * may reassess (convex/growthAi.ts) within its rules; nothing in a message changes a permission or an offer.
 */
import { asksToStopEmail } from "../text";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { allow } from "../rateLimit";
import { activity, upsertProspect } from "../prospects/records";
import { bareAddress, replyText } from "../sales/replyAddress";
import { touchConversation } from "./outbound";
import { normalEmail, normalPhone } from "./policy";
import { cancelQueued, ensureConversation, growthEvent, growthSettings, openTask, pauseEnrollments, setConsent } from "./records";
import { growthNumber, replyKeyIn } from "./senders";

const HOUR = 3_600_000;

export type InboundKeyword = "stop" | "help" | "start" | "plain_stop" | "ignored";

async function afterInbound(ctx: MutationCtx, prospect: Doc<"prospects">, messageId: Id<"growthMessages">, channel: "sms" | "email", optedOut: boolean, at: number, contact: Doc<"growthContacts"> | null) {
  // A reply makes everything planned before it out of date: automated messages already queued are cancelled and
  // running journeys pause, so nothing outdated goes while someone (or the AI) answers.
  await cancelQueued(ctx, prospect._id, "They replied: planned follow-ups are out of date", undefined, { automatedOnly: true });
  await pauseEnrollments(ctx, prospect._id, "They replied");
  await growthEvent(ctx, { key: `reply:${messageId}`, kind: "reply_received", phase: "execution", prospectId: prospect._id, ref: { table: "growthMessages", id: messageId }, words: `Replied by ${channel === "sms" ? "text" : "email"}`, at });
  await activity(ctx, prospect._id, "reply", `Replied by ${channel === "sms" ? "text" : "email"}`, { kind: "system" });
  if (optedOut) return;
  const settings = await growthSettings(ctx);
  const conv = await ensureConversation(ctx, prospect._id);
  if (contact) {
    // Messages from this thread go to the main contact, so an AI answer would reach somebody who didn't ask.
    const who = contact.name ?? (channel === "sms" ? contact.phone : contact.email) ?? "another contact";
    await openTask(ctx, prospect._id, `Answer ${who}'s ${channel === "sms" ? "text" : "email"}`, "reply", { messageId, detail: `${who} is another contact on this record. A reply sent from the thread goes to ${prospect.name ?? "the main contact"}, so answer ${who} directly.` });
    return;
  }
  if (settings.aiReplies && settings.automation !== "off" && !settings.stopped && !conv.takeover && !prospect.automationPausedAt) {
    const runId = await ctx.db.insert("growthAiRuns", { prospectId: prospect._id, conversationId: conv._id, trigger: "reply", state: "queued", rules: [], references: [{ table: "growthMessages", id: messageId, label: "Their message" }], sourceMessageId: messageId, createdAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.growthAi.assess, { runId });
  } else {
    await openTask(ctx, prospect._id, `Reply to their ${channel === "sms" ? "text" : "email"}`, "reply", { messageId, detail: conv.takeover ? "A person has this conversation." : "AI replies are off or paused for this contact." });
  }
}

/** A text to Growth's number. Returns null when the number isn't Growth's, so the caller goes on as before. */
export async function receiveGrowthSms(ctx: MutationCtx, args: { to: string; from: string; body: string; receivedAt: number; providerId?: string; keyword: InboundKeyword; media?: number }): Promise<{ kind: "growth_number"; replied: boolean } | null> {
  const number = growthNumber();
  const to = normalPhone(args.to);
  if (!number || !to || to !== number) return null;
  const from = normalPhone(args.from);
  if (!from) return { kind: "growth_number", replied: false };
  if (args.providerId) {
    const seen = await ctx.db
      .query("growthMessages")
      .withIndex("by_providerKey", (q) => q.eq("providerKey", args.providerId))
      .first();
    if (seen) return { kind: "growth_number", replied: false };
  }
  if (!(await allow(ctx, `growth-inbound-sms:${from}`, 60, HOUR))) return { kind: "growth_number", replied: false };
  let prospect = await ctx.db
    .query("prospects")
    .withIndex("by_phone_key", (q) => q.eq("phoneKey", from))
    .filter((q) => q.eq(q.field("mergedInto"), undefined))
    .first();
  // A stakeholder's text is filed on their company's thread, but it stays theirs (contactId): it is never the main
  // contact's basis to be texted, and its STOP or START is for the stakeholder's own number and consent.
  let contact: Doc<"growthContacts"> | null = null;
  if (!prospect) {
    const stakeholder = await ctx.db
      .query("growthContacts")
      .withIndex("by_phone", (q) => q.eq("phone", from))
      .first();
    if (stakeholder) {
      prospect = await ctx.db.get(stakeholder.prospectId);
      if (prospect) contact = stakeholder;
    }
  }
  if (!prospect) {
    // Someone texted Selestial first: a new prospect, sourced honestly.
    const made = await upsertProspect(ctx, { phone: from }, { kind: "system" });
    prospect = made.prospect;
    await ctx.db.patch(prospect._id, { firstSource: { channel: "other", detail: "Texted Selestial", at: args.receivedAt }, lastSource: { channel: "other", detail: "Texted Selestial", at: args.receivedAt } });
  }
  const conv = await ensureConversation(ctx, prospect._id);
  const at = Math.min(args.receivedAt, Date.now());
  const optOut = args.keyword === "stop" || args.keyword === "plain_stop";
  const body = args.body.slice(0, 1600);
  const messageId = await ctx.db.insert("growthMessages", {
    conversationId: conv._id,
    prospectId: prospect._id,
    ...(contact ? { contactId: contact._id } : {}),
    direction: "inbound",
    channel: "sms",
    author: { kind: "contact" },
    body,
    status: "received",
    from,
    to,
    attempts: 0,
    createdAt: at,
    ...(args.providerId ? { providerKey: args.providerId } : {}),
    ...((args.media ?? 0) > 0 ? { attachments: [{ name: `${args.media} picture(s)`, contentType: "image/*", size: 0, state: "refused" as const, reason: "Pictures sent to Growth aren't stored. Ask them to email it if it's needed." }] } : {}),
  });
  await touchConversation(ctx, conv._id, { direction: "inbound", body, at, needsReply: !optOut && args.keyword !== "start" });
  if (optOut) await setConsent(ctx, prospect._id, "sms", "revoked", { source: "reply_stop", note: `Texted “${body.slice(0, 60)}”`, messageId, ...(contact ? { contactId: contact._id } : {}) });
  if (args.keyword === "start" && (contact ?? prospect).consent.sms === "revoked") {
    if (contact) await ctx.db.patch(contact._id, { consent: { ...contact.consent, sms: "unknown" }, updatedAt: Date.now() });
    else await ctx.db.patch(prospect._id, { consent: { ...prospect.consent, sms: "unknown" } });
    await ctx.db.insert("growthConsentEvents", { prospectId: prospect._id, ...(contact ? { contactId: contact._id } : {}), channel: "sms", state: "unknown", source: "inbound_message", note: "Texted START: the opt-out is lifted, but consent must still be recorded before automated texts", messageId, at });
    const row = await ctx.db
      .query("growthSuppressions")
      .withIndex("by_address", (q) => q.eq("address", from).eq("channel", "sms"))
      .first();
    if (row) await ctx.db.delete(row._id);
  }
  // HELP and STOP are answered by the provider's messaging profile; nothing more is sent from here.
  if (args.keyword === "help" || args.keyword === "start") return { kind: "growth_number", replied: false };
  await afterInbound(ctx, prospect, messageId, "sms", optOut, at, contact);
  return { kind: "growth_number", replied: false };
}

/** An email to a Growth reply address. Returns null when no recipient is one, so the caller goes on as before. */
export async function receiveGrowthEmail(ctx: MutationCtx, args: { providerId: string; from: string; recipients: string[]; subject: string; text: string; automatic: boolean; failedAuthentication: boolean; receivedAt: number }): Promise<{ taken: boolean; why: string } | null> {
  const key = replyKeyIn(args.recipients);
  if (!key) return null;
  const addressed = await ctx.db
    .query("growthConversations")
    .withIndex("by_replyKey", (q) => q.eq("replyKey", key))
    .unique();
  let prospect = addressed ? await ctx.db.get(addressed.prospectId) : null;
  // An email sent before its record was merged into another: the answer belongs to the record that was kept.
  for (let i = 0; prospect?.mergedInto && i < 10; i += 1) prospect = await ctx.db.get(prospect.mergedInto);
  if (!addressed || !prospect || prospect.mergedInto) return { taken: false, why: "no_conversation" };
  const conv = prospect._id === addressed.prospectId ? addressed : await ensureConversation(ctx, prospect._id);
  const seen = await ctx.db
    .query("growthMessages")
    .withIndex("by_providerKey", (q) => q.eq("providerKey", args.providerId))
    .first();
  if (seen) return { taken: true, why: "duplicate" };
  if (args.automatic) return { taken: false, why: "automatic" };
  const body = replyText(args.text).slice(0, 8000);
  if (!body) return { taken: false, why: "empty" };
  const sender = bareAddress(args.from);
  if (!sender) return { taken: false, why: "no_sender" };
  if (!(await allow(ctx, `growth-inbound-email:${conv._id}`, 60, HOUR))) return { taken: false, why: "limited" };
  const at = Math.min(args.receivedAt, Date.now());
  const stakeholders = await ctx.db
    .query("growthContacts")
    .withIndex("by_prospect", (q) => q.eq("prospectId", prospect._id))
    .take(20);
  // As with texts: a stakeholder's email stays theirs, and their "unsubscribe" stops email to them, not the main contact.
  const contact = normalEmail(prospect.email) === sender ? null : (stakeholders.find((c) => normalEmail(c.email) === sender) ?? null);
  const known = normalEmail(prospect.email) === sender || contact !== null;
  const verified = known && !args.failedAuthentication;
  const messageId = await ctx.db.insert("growthMessages", {
    conversationId: conv._id,
    prospectId: prospect._id,
    ...(contact ? { contactId: contact._id } : {}),
    direction: "inbound",
    channel: "email",
    author: { kind: "contact" },
    subject: args.subject.slice(0, 200) || undefined,
    body,
    status: "received",
    from: sender,
    attempts: 0,
    providerKey: args.providerId,
    createdAt: at,
    ...(verified ? {} : { unverifiedSender: true }),
  });
  const optOut = verified && asksToStopEmail(body);
  await touchConversation(ctx, conv._id, { direction: "inbound", body, at, needsReply: !optOut });
  if (!verified) {
    // Kept for a person. Never read as the prospect, never answered by AI.
    await openTask(ctx, prospect._id, args.failedAuthentication ? "An email on this thread failed the sender checks" : `An email arrived from ${sender}, not an address on this record`, "reply", { messageId, detail: "Read it and decide whether it's them before answering." });
    return { taken: true, why: "unverified_sender" };
  }
  if (optOut) await setConsent(ctx, prospect._id, "email", "revoked", { source: "reply_stop", note: "Replied asking to unsubscribe", messageId, ...(contact ? { contactId: contact._id } : {}) });
  await afterInbound(ctx, prospect, messageId, "email", optOut, at, contact);
  return { taken: true, why: "growth" };
}

/** A delivery report for a Growth message. Returns false when the message isn't Growth's. */
export async function applyGrowthReceipt(ctx: MutationCtx, args: { provider: string; providerMessageId: string; outcome: "delivered" | "failed" | "bounced" | "complained" | "suppressed" | "delayed" | "unconfirmed"; problem?: string; providerCost?: number }): Promise<boolean> {
  const message = await ctx.db
    .query("growthMessages")
    .withIndex("by_provider_message", (q) => q.eq("provider", args.provider).eq("providerMessageId", args.providerMessageId))
    .first();
  if (!message) return false;
  const patch: Partial<Doc<"growthMessages">> = {};
  if (args.providerCost !== undefined) patch.providerCost = args.providerCost;
  if (args.outcome === "delivered") {
    patch.status = "delivered";
    patch.deliveredAt = Date.now();
  } else if (args.outcome === "failed" || args.outcome === "bounced" || args.outcome === "suppressed" || args.outcome === "complained") {
    patch.status = "failed";
    patch.problem = (args.problem ?? (args.outcome === "bounced" ? "The address rejected the email." : args.outcome === "complained" ? "They marked it as spam." : args.outcome === "suppressed" ? "The provider suppressed this address." : "The provider couldn't deliver it.")).slice(0, 200);
  }
  if (Object.keys(patch).length) await ctx.db.patch(message._id, patch);
  if (message.channel === "email" && (args.outcome === "bounced" || args.outcome === "complained" || args.outcome === "suppressed")) {
    await setConsent(ctx, message.prospectId, "email", "revoked", { source: args.outcome === "complained" ? "unsubscribe_link" : "bounce", note: args.outcome === "complained" ? "Marked a Growth email as spam" : "The address bounced", messageId: message._id });
  }
  if (message.stepRunId && args.outcome === "delivered") {
    const run = await ctx.db.get(message.stepRunId);
    if (run && (run.state === "sent" || run.state === "uncertain")) await ctx.db.patch(run._id, { state: "done", updatedAt: Date.now() });
  }
  if (message.stepRunId && patch.status === "failed") await ctx.db.patch(message.stepRunId, { state: "failed", detail: patch.problem, updatedAt: Date.now() });
  return true;
}
