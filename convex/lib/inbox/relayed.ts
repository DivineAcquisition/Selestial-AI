/**
 * What was said through the company's HighLevel that Selestial didn't send or take in itself: the team's own texts, its
 * workflows', calls, and the history read when it was connected. The Inbox shows it, and whatever reads a client's
 * conversation for an agent reads it here too, so nobody answers a client without what they already said.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { callOutcome } from "../highlevel/calls";

type Ctx = QueryCtx | MutationCtx;
type Relayed = Doc<"highlevelMessages">;

/** What HighLevel recorded with this number, newest first: texts and calls, leaving out Selestial's own sends. */
export async function highlevelAt(ctx: Ctx, companyId: Id<"companies">, address: string, limit: number): Promise<Relayed[]> {
  return (await recordedAt(ctx, companyId, address, limit + 20)).filter((m) => m.channel !== "email").slice(0, limit);
}

/** The same with emails, and with what Selestial took in itself. HighLevel keeps the whole text where Selestial's own row has its start. */
export async function recordedAt(ctx: Ctx, companyId: Id<"companies">, address: string, limit: number): Promise<Relayed[]> {
  const rows = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", companyId).eq("counterpart", address))
    .order("desc")
    .take(limit);
  return rows.filter((m) => m.origin !== "selestial");
}

/** What HighLevel recorded as one client's, newest first: from any phone or email HighLevel has for them, their record's or not. */
export async function recordedFor(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">, limit: number): Promise<Relayed[]> {
  const rows = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .order("desc")
    .take(limit);
  return rows.filter((m) => m.origin !== "selestial");
}

/**
 * The same, without what the thread already has as Selestial's own rows, and each message once: a sub-account that was
 * disconnected and connected again is read a second time under its new connection.
 */
const onceEach = (rows: Relayed[], own: readonly { providerMessageId?: string }[]): Relayed[] => {
  const seen = new Set(own.map((m) => m.providerMessageId));
  return rows.filter((m) => !seen.has(m.messageId) && seen.add(m.messageId));
};

export async function relayedAt(ctx: Ctx, companyId: Id<"companies">, address: string, own: readonly { providerMessageId?: string }[], limit: number): Promise<Relayed[]> {
  return onceEach(await highlevelAt(ctx, companyId, address, limit), own);
}

/** Those of `rows` the thread doesn't have as Selestial's own, each once. */
export const relayedOnly = (rows: Relayed[], own: readonly { providerMessageId?: string }[]): Relayed[] => onceEach(rows, own);

/** The sub-accounts the company still has connected. History from any other is shown to people and read by no AI. */
export async function openLocations(ctx: Ctx, companyId: Id<"companies">): Promise<Set<string>> {
  const connections = await ctx.db
    .query("highlevelConnections")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(50);
  return new Set(connections.filter((c) => c.status !== "disconnected" && c.status !== "reconnect_required").map((c) => c.locationId));
}

/**
 * Which of those an AI may read: only from a sub-account the company still has connected, and not another HighLevel
 * contact's who shares the number. A thread names its contact as one sub-account knows them, so a message from another
 * sub-account (the company connected a new one) is read when it was matched to one person on record instead.
 * The thread goes on showing the rest, as the record of what was said.
 */
export async function readableByAi(ctx: Ctx, companyId: Id<"companies">, thread: Pick<Doc<"smsConversations">, "highlevelContactId" | "highlevelConnectionId"> | null): Promise<(m: Relayed) => boolean> {
  const open = await openLocations(ctx, companyId);
  const contact = thread?.highlevelContactId;
  const home = contact && thread?.highlevelConnectionId ? (await ctx.db.get(thread.highlevelConnectionId))?.locationId : undefined;
  return (m) => {
    if (!open.has(m.locationId)) return false;
    if (!contact || !m.contactId || m.contactId === contact) return true;
    return home !== undefined && m.locationId !== home && Boolean(m.customerId ?? m.cleanerId ?? m.applicantId);
  };
}

/** What a HighLevel message says in the thread: the words, or the call in words. */
export const relayedWords = (m: Relayed): string => (m.channel === "sms" || m.channel === "email" ? (m.body ?? "") : callWords(m));

/** A HighLevel call in words: what happened, how long, and what a voicemail said when HighLevel wrote it out. */
function callWords(m: Relayed): string {
  const outcome = callOutcome(m);
  const minutes = m.callDurationSec ? ` · ${m.callDurationSec < 60 ? `${Math.round(m.callDurationSec)} sec` : `${Math.round(m.callDurationSec / 60)} min`}` : "";
  if (outcome === "voicemail") return m.direction === "incoming" ? `Left a voicemail${m.transcriptText ? `: “${m.transcriptText.slice(0, 600)}”` : ""}` : "Called and left a voicemail";
  if (outcome === "answered") return `${m.direction === "incoming" ? "Called in" : "Called them"}${minutes}`;
  return m.direction === "incoming" ? "Missed call" : "Called them, no answer";
}
