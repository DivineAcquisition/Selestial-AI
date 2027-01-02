/**
 * Sending one text or email through the company's HighLevel sub-account, from the outbox's deliver step (convex/messaging.ts).
 * The policy has already checked the route, the agent's permission, the install's grant, the conversation's owner,
 * consent, quiet hours and pauses at claim time (lib/quo/route.ts `highlevelGaps`).
 *
 * Immediately before an agent's conversational text goes, HighLevel is asked about the conversation since the text was
 * written: a person (or an unknown sender) answering from HighLevel wins, and agents step back. HighLevel's own
 * workflows, bulk actions and campaigns don't pause anyone (the Owner's choice); a newer reply from the person means
 * the agent reads it first. Standardized operational texts skip this, as with Quo.
 *
 * HighLevel has no idempotency key. A send that gets no clear answer is left unconfirmed and checked against the
 * conversation before anything is sent again (convex/highlevelSend.ts); it is never resent blindly, and never through
 * another provider or number. HighLevel's phone system carries and bills the text: Selestial charges nothing for it.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { highLevelAccess } from "../../highlevel";
import type { SendResult } from "../messaging/provider";
import { highLevelApp, highLevelClient, HighLevelError } from "./client";
import { originOf } from "./ingest";

/** HighLevel's clock and Selestial's can differ a little: a reply counts as newer only past this margin. */
const SKEW_MS = 5_000;

export type HighLevelClaim = {
  connectionId: Id<"highlevelConnections">;
  /** Null: HighLevel hasn't named them to Selestial yet. Found by number, or added, before the text goes. */
  contactId: string | null;
  /** The sub-account's number this conversation uses, when it is known to be one of its own. */
  fromNumber?: string | null;
  conversationId: string | null;
  queuedAt: number;
  agentWritten: boolean;
  operational: boolean;
  /** The phone number (or email) the policy checked. A text is sent to this number, not whichever HighLevel prefers. */
  to: string;
  body: string;
  /** An email, in the thread of the person's latest email through HighLevel. Without it, a text. */
  email?: { subject: string; replyMessageId: string };
};

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The plain words as simple HTML: escaped, line breaks kept. Nothing the words say is read as markup. */
export const emailHtml = (text: string) => `<div>${escapeHtml(text).replace(/\r?\n/g, "<br>")}</div>`;

export async function sendThroughHighLevel(ctx: ActionCtx, messageId: Id<"messages">, claim: HighLevelClaim): Promise<SendResult> {
  const app = highLevelApp();
  let access: Awaited<ReturnType<typeof highLevelAccess>>;
  try {
    access = app ? await highLevelAccess(ctx, claim.connectionId) : null;
  } catch (error) {
    if (!(error instanceof HighLevelError)) throw error;
    if (error.kind === "unauthorized") {
      await ctx.runMutation(internal.highlevelSend.sendRefused, { connectionId: claim.connectionId });
      return { ok: false, retryable: false, problem: "HighLevel ended Selestial's access, so nothing was sent. The Owner has to reconnect HighLevel." };
    }
    return { ok: false, retryable: true, problem: "HighLevel couldn't be reached to send this, so it is tried again." };
  }
  if (!access || !app) return { ok: false, retryable: false, problem: "The HighLevel connection isn't available. The Owner can reconnect it in Settings › Connected apps › HighLevel." };
  const api = highLevelClient(access.token, app.version);

  if (claim.agentWritten && !claim.operational && claim.conversationId) {
    let recent;
    try {
      recent = (await api.messages(claim.conversationId)).messages;
    } catch (error) {
      if (!(error instanceof HighLevelError)) throw error;
      if (error.kind === "unauthorized") await ctx.runMutation(internal.highlevelSend.sendRefused, { connectionId: claim.connectionId });
      // Without the recheck, an agent's reply is not sent: it is tried again later, when HighLevel can answer.
      return { ok: false, retryable: error.kind !== "unauthorized", problem: `Selestial couldn't check the conversation in HighLevel before sending: ${error.message}` };
    }
    const ours = await ctx.runQuery(internal.highlevelSend.ourIds, { messageId });
    const since = recent.filter((m) => m.occurredAt > claim.queuedAt && m.kind !== "other");
    const person = since.find((m) => m.direction === "outgoing" && !ours.includes(m.id) && originOf(m) !== "highlevel_automation");
    if (person) {
      await ctx.runMutation(internal.highlevelSend.externalSeen, { messageId, highlevelMessageId: person.id });
      return { ok: false, retryable: false, problem: "Someone answered this conversation from HighLevel after this was written, so it wasn't sent. Agents stepped back until a person returns the conversation to them." };
    }
    if (since.some((m) => m.direction === "incoming" && m.occurredAt > claim.queuedAt + SKEW_MS)) return { ok: false, retryable: false, problem: "A newer reply arrived after this was written, so it wasn't sent. The agent reads the reply first." };
  }

  let contactId = claim.contactId;
  if (!contactId) {
    // Nothing has gone yet, so every failure here is safe to try again except HighLevel saying no.
    try {
      const phone = claim.to;
      const name = await ctx.runQuery(internal.highlevelSend.nameFor, { messageId });
      contactId = (await api.findContact(access.locationId, phone)) ?? (await api.addContact(access.locationId, { phone, ...(name ? { name } : {}) }));
    } catch (error) {
      if (!(error instanceof HighLevelError)) throw error;
      if (error.kind === "unauthorized") await ctx.runMutation(internal.highlevelSend.sendRefused, { connectionId: claim.connectionId });
      return { ok: false, retryable: error.kind === "unavailable" || error.kind === "rate_limited", problem: `Selestial couldn't find or add this person in HighLevel, so nothing was sent: ${error.message}` };
    }
    if (!contactId) return { ok: false, retryable: false, problem: "HighLevel didn't say who this contact is, so nothing was sent." };
    await ctx.runMutation(internal.highlevelSend.contactKnown, { messageId, contactId });
  }

  const sent = claim.email ? await api.sendEmail(contactId, { subject: claim.email.subject, html: emailHtml(claim.body), text: claim.body, emailTo: claim.to, replyMessageId: claim.email.replyMessageId }) : await api.sendText(contactId, claim.body, claim.to || undefined, ...(claim.fromNumber ? [claim.fromNumber] : []));
  if (sent.ok) {
    await ctx.runMutation(internal.highlevelSend.afterSend, { messageId, highlevelMessageId: sent.messageId, ...(sent.conversationId ? { conversationId: sent.conversationId } : {}) });
    // Taken by HighLevel. Whether the phone got it is HighLevel's to report; Selestial doesn't claim delivery.
    return { ok: true, providerMessageId: sent.messageId, delivered: false };
  }
  if (sent.kind === "uncertain") return { ok: false, retryable: false, uncertain: true, problem: `${sent.words} It is checked with HighLevel before anything is sent again.` };
  if (sent.kind === "unauthorized") await ctx.runMutation(internal.highlevelSend.sendRefused, { connectionId: claim.connectionId });
  return { ok: false, retryable: sent.kind === "rate_limited", problem: sent.words };
}
