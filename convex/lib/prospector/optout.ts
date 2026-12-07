/**
 * Opting out of Prospector's emails (CAN-SPAM; the brief, section 13). Every email says how: reply "unsubscribe",
 * or use the link, which is also in the List-Unsubscribe header so a mail program's own button works (RFC 8058).
 *
 * The link carries the thread's reply key: 128 random bits, stored only on the thread and never exported, so it
 * names one thread and can't be guessed. Opening the link changes nothing; the page asks first. A mail program's
 * one-click POST and the page's button both land in `applyOptOut`, which is idempotent and complete:
 *
 *  - the address goes on the company's suppression list for marketing email, which every Selestial sender honours;
 *  - and on Prospector's own do-not-contact list, so research never finds it again;
 *  - the person is marked opted out, the business is not approached again, and the thread stops with nothing
 *    left queued or waiting for approval.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { addSuppression } from "../compliance/permissions";
import { recordEvent } from "../events";
import { replyAddressFor } from "./replies";

/** The one-click address for a thread, or null when this deployment has no public https address. */
export function optOutUrl(replyKey: string): string | null {
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site && /^https:\/\//.test(site) ? `${site}/prospector/unsubscribe?t=${encodeURIComponent(replyKey)}` : null;
}

/**
 * List-Unsubscribe with the one-click POST, and a mailto as the fallback mail programs use: the thread's reply address
 * when the deployment has one (it names the thread exactly), else the sending mailbox.
 */
export function unsubscribeHeaders(replyKey: string, from: string): Record<string, string> {
  const url = optOutUrl(replyKey);
  const mailto = `<mailto:${replyAddressFor(replyKey) ?? from}?subject=unsubscribe>`;
  return url ? { "List-Unsubscribe": `<${url}>, ${mailto}`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : { "List-Unsubscribe": mailto };
}

export async function sequenceForKey(ctx: Pick<QueryCtx, "db">, key: string): Promise<Doc<"prospectorSequences"> | null> {
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  return ctx.db
    .query("prospectorSequences")
    .withIndex("by_reply_key", (q) => q.eq("replyKey", key))
    .unique();
}

const OPEN_MESSAGE = new Set(["draft", "awaiting_approval", "queued"]);

/** Applies an opt-out for the person this thread wrote to. Safe to repeat. */
export async function applyOptOut(ctx: MutationCtx, sequence: Doc<"prospectorSequences">, how: "link" | "reply"): Promise<{ already: boolean }> {
  const now = Date.now();
  const contact = await ctx.db.get(sequence.contactId);
  const org = await ctx.db.get(sequence.organizationId);
  const address = contact?.email?.toLowerCase();
  const already = contact?.state === "opted_out";

  if (address) {
    await addSuppression(ctx, {
      companyId: sequence.companyId,
      channel: "email",
      address,
      scope: "marketing",
      reason: "unsubscribe",
      note: how === "link" ? "Unsubscribe link in a Prospector email." : "Asked Prospector to stop, by reply.",
      at: now,
      actor: { kind: "system" },
    });
    const listed = await ctx.db
      .query("prospectorExclusions")
      .withIndex("by_company_kind_value", (q) => q.eq("companyId", sequence.companyId).eq("kind", "email").eq("value", address))
      .first();
    if (!listed) await ctx.db.insert("prospectorExclusions", { companyId: sequence.companyId, kind: "email", value: address, reason: "Asked not to be contacted.", addedBy: { kind: how === "link" ? "unsubscribe" : "reply" }, createdAt: now });
  }
  if (contact && contact.state !== "opted_out") await ctx.db.patch(contact._id, { state: "opted_out", updatedAt: now });
  if (org && org.stage !== "handed_off") {
    await ctx.db.patch(org._id, { stage: "do_not_contact", activeContactId: undefined, nextAction: "Asked not to be contacted. Prospector won't write to this business again.", updatedAt: now });
  }

  const messages = await ctx.db
    .query("prospectorMessages")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(20);
  for (const message of messages) if (OPEN_MESSAGE.has(message.state)) await ctx.db.patch(message._id, { state: "cancelled", problem: "The person asked not to be contacted." });
  if (sequence.state !== "stopped" && sequence.state !== "completed") {
    await ctx.db.patch(sequence._id, { state: "stopped", stopReason: "opted_out", nextSendAt: undefined, approvalId: undefined, endedAt: now, updatedAt: now });
  }
  if (!already) await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.opted_out", actor: { kind: "system" }, subject: { table: "prospectorSequences", id: sequence._id }, data: { how } });
  return { already };
}
