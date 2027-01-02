/**
 * One HighLevel message, recorded once with where it came from, and the Selestial records it concerns.
 *
 * - Kept once per HighLevel message id (a webhook, a sync and the history import can all bring the same message).
 * - The contact is matched only on one clear phone or email match. None, or more than one, waits for review; a
 *   person's choice is kept for that HighLevel contact and never re-asked.
 * - History (before activation) is context only: recorded, never routed, never queued as work.
 * - Content is untrusted. It is stored as text and shown as text; nothing in it is an instruction.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { agentVerdict } from "../billing/access";
import { normalAddress, recipientRecord, recipientsAt, type RecipientRecord } from "../compliance/recipients";
import { recordEvent } from "../events";
import { ingestHighLevel } from "../quality/comms/ingest";
import { qualitySettings } from "../quality/settings";
import { classify, receiveSms } from "../../inbound";
import { receive as careReceive } from "../clientCare/intake";
import { activeSuppressions, addSuppression, currentPermission, excerpt, lastAsked, liftSuppression, setPermission, withdrawChannel } from "../compliance/permissions";
import { CATEGORIES } from "../compliance/schema";
import { allow } from "../rateLimit";
import { enqueueRun as enqueueRetention } from "../retention/runs";
import { isAutomatic, replyText } from "../retention/mail";
import { load } from "../sales/agentOpportunity";
import { belongsToCare, salesOptedOut } from "../sales/inbound";
import { openOpportunityFor, recordInbound } from "../sales/intake";
import { enqueueRun as enqueueSales } from "../sales/runs";
import type { Agent } from "../statuses";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { conversationAt, ensureConversation, highlevelEmailRoute, salesStepsBack } from "../quo/route";
import { readProfile } from "../compliance/profile";
import { queueMissedCallReply } from "../messaging/outbox";
import { knownFirstName } from "../greeting";
import type { HighLevelMessage, HighLevelSentence } from "./client";
import type { ORIGINS } from "./schema";

const MINUTE = 60_000;
const SYSTEM = { kind: "system" as const };
/** When to look again for a call's transcription: HighLevel writes it some time after the call ends. */
export const TRANSCRIPT_CHECKS = [5, 20, 60, 180, 720];
const BODY_LIMIT = { sms: 1600, email: 8000 } as const;
/** A HighLevel event for a text of Selestial's still in flight is taken as that text, not as a person stepping in. */
const RACE_MS = 2 * 60_000;
/** A held text released by a person's decision still reaches the agents if it is this recent; older ones stay context. */
export const RELEASE_ROUTE_MS = 24 * 60 * MINUTE;

type Connection = Doc<"highlevelConnections">;
type Origin = (typeof ORIGINS)[number];

/** How long someone at the company answering a number from HighLevel keeps Sales out of it, as for emails. */
const PERSON_HAS_MS = 30 * 24 * 60 * MINUTE;

/**
 * Whether people have this number's conversation: someone took it or answered from HighLevel, or (with no conversation in
 * Selestial yet, so only HighLevel's history to go by) texted or spoke with them from HighLevel in the last 30 days.
 * Workflow and campaign texts don't count.
 */
export async function personHas(ctx: MutationCtx, companyId: Id<"companies">, address: string): Promise<boolean> {
  const conversation = await conversationAt(ctx, companyId, address);
  if (conversation && (conversation.owner.kind === "member" || conversation.owner.kind === "external" || conversation.agentsPausedAt !== undefined)) return true;
  if (conversation?.owner.kind === "agents") return false;
  const recent = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", companyId).eq("counterpart", address).gt("occurredAt", Date.now() - PERSON_HAS_MS))
    .order("desc")
    .take(200);
  return recent.some((m) => m.direction === "outgoing" && (m.origin === "highlevel_user" || m.origin === "unknown") && (m.channel === "sms" || (m.channel === "call" && callOutcome(m) === "answered")));
}

/**
 * Puts an incoming text no agent takes in Selestial's Inbox, for a person: a contact on no record, or on several. The
 * words themselves are read from HighLevel's record (convex/inbox.ts), so nothing is kept twice. A conversation someone
 * already has only learns that they wrote.
 */
export async function relayText(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">): Promise<void> {
  if (row.channel !== "sms" || row.direction !== "incoming" || row.historical || row.processing !== "held_for_review" || !row.counterpart) return;
  const conversation = await ensureConversation(ctx, connection.companyId, row.counterpart, { provider: "highlevel", sender: connection.locationPhone ?? `highlevel:${connection.locationId}`, highlevelConnectionId: connection._id, highlevelContactId: row.contactId, providerConversationId: row.conversationId });
  await ctx.db.patch(conversation._id, {
    lastInboundAt: Math.max(conversation.lastInboundAt ?? 0, row.occurredAt),
    ...(conversation.owner.kind === "agents" ? { owner: { kind: "review" as const }, ownerReason: "A HighLevel text from someone Selestial can't match to one record. A person decides who it is and who answers.", ownerChangedAt: Date.now() } : {}),
  });
}

/** Workflow, bulk action and campaign sends are automation; a named user or the app is a person. Never guessed. */
export function originOf(message: Pick<HighLevelMessage, "direction" | "source" | "userId">): Origin {
  if (message.direction === "incoming") return "contact";
  const source = message.source?.toLowerCase();
  if (source === "workflow" || source === "bulk_actions" || source === "campaign") return "highlevel_automation";
  if (message.userId || source === "app") return "highlevel_user";
  return "unknown";
}

const channelOf = (kind: HighLevelMessage["kind"]) => (kind === "email" ? "email" : kind === "call" ? "call" : kind === "voicemail" ? "voicemail" : "sms");

type Match = { state: "matched" | "review"; customerId?: Id<"customers">; applicantId?: Id<"applicants">; cleanerId?: Id<"cleaners">; why?: string };

/** One clear record per kind, or review. A person with the same number as two customers is not guessed between. */
export function decideMatch(found: RecipientRecord[]): Match {
  const unique = new Map(found.map((r) => [`${r.kind}:${r.id}`, r]));
  const byKind = { customer: [] as string[], applicant: [] as string[], cleaner: [] as string[] };
  for (const r of unique.values()) byKind[r.kind].push(r.id);
  if (!unique.size) return { state: "review", why: "No customer, applicant or cleaner in Selestial has this phone number or email." };
  const several = (Object.keys(byKind) as (keyof typeof byKind)[]).filter((k) => byKind[k].length > 1);
  if (several.length) return { state: "review", why: `More than one ${several[0]} in Selestial has this phone number or email.` };
  return {
    state: "matched",
    ...(byKind.customer[0] ? { customerId: byKind.customer[0] as Id<"customers"> } : {}),
    ...(byKind.applicant[0] ? { applicantId: byKind.applicant[0] as Id<"applicants"> } : {}),
    ...(byKind.cleaner[0] ? { cleanerId: byKind.cleaner[0] as Id<"cleaners"> } : {}),
  };
}

/** The contact's mapping, made or updated from the addresses seen. A confirmed or dismissed contact is left as decided. */
export async function contactFor(ctx: MutationCtx, connection: Connection, contactId: string | undefined, address: { channel: "sms" | "email"; value: string } | null, at: number): Promise<Doc<"highlevelContacts"> | null> {
  const key = contactId ?? (address ? `address:${address.value}` : null);
  if (!key) return null;
  const now = Date.now();
  const row = await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).eq("contactId", key)).first();
  if (row) {
    const phones = address?.channel === "sms" && !row.phones.includes(address.value) ? [...row.phones, address.value].slice(0, 5) : row.phones;
    const emails = address?.channel === "email" && !row.emails.includes(address.value) ? [...row.emails, address.value].slice(0, 5) : row.emails;
    const patch: Partial<Doc<"highlevelContacts">> = { lastMessageAt: Math.max(row.lastMessageAt ?? 0, at), updatedAt: now, phones, emails };
    // Matched again on every message while it waits: a new address may settle it, and so may a client added or imported
    // since it was first seen. A person's decision is never revisited.
    if (row.state === "review" && row.method !== "confirmed") Object.assign(patch, await matchAddresses(ctx, connection.companyId, phones, emails));
    await ctx.db.patch(row._id, patch);
    return (await ctx.db.get(row._id))!;
  }
  const phones = address?.channel === "sms" ? [address.value] : [];
  const emails = address?.channel === "email" ? [address.value] : [];
  const match = await matchAddresses(ctx, connection.companyId, phones, emails);
  const id = await ctx.db.insert("highlevelContacts", { companyId: connection.companyId, connectionId: connection._id, contactId: key, phones, emails, lastMessageAt: at, updatedAt: now, ...match });
  // HighLevel may know the contact's other numbers and email, which can settle it without a person.
  if (match.state === "review" && contactId) await ctx.scheduler.runAfter(0, internal.highlevelContacts.lookup, { contact: id, connectionId: connection._id, contactId });
  return (await ctx.db.get(id))!;
}

async function matchAddresses(ctx: MutationCtx, companyId: Id<"companies">, phones: string[], emails: string[]) {
  const found: RecipientRecord[] = [];
  for (const p of phones) found.push(...(await recipientsAt(ctx, companyId, "sms", p)));
  for (const e of emails) found.push(...(await recipientsAt(ctx, companyId, "email", e)));
  const match = decideMatch(found);
  return { state: match.state, customerId: match.customerId, applicantId: match.applicantId, cleanerId: match.cleanerId, why: match.why, method: match.state === "matched" ? ("matched_address" as const) : undefined };
}

/** Quality's row for this connection, when Quality reads HighLevel and its reading setting is on. */
async function qualityReader(ctx: MutationCtx, connection: Connection) {
  if (!connection.setup.agents.includes("quality")) return null;
  const company = await ctx.db.get(connection.companyId);
  if (!company || !qualitySettings(company).readPhonePlatform) return null;
  const rows = await ctx.db.query("qualityConnections").withIndex("by_highlevel_connection", (q) => q.eq("highlevelConnectionId", connection._id)).take(5);
  return rows.find((r) => r.status !== "disconnected") ?? null;
}

/**
 * The sub-account's number, learned from the first text or call that came in to it when HighLevel hasn't given one (an
 * install not granted `locations.readonly`). Without a number, held texts and missed calls reach no agent.
 */
async function withPhone(ctx: MutationCtx, connection: Connection, message: HighLevelMessage): Promise<Connection> {
  if (connection.locationPhone || message.direction !== "incoming" || message.kind === "email") return connection;
  const locationPhone = normalAddress("sms", message.to);
  if (!locationPhone) return connection;
  await ctx.db.patch(connection._id, { locationPhone });
  return { ...connection, locationPhone };
}

export type Recorded = { message: Doc<"highlevelMessages">; created: boolean };

/**
 * Records a message. Returns null for what is never read: before the read window, before activation, or a kind
 * Selestial doesn't handle. A message seen again only fills in what was missing (a call's final duration).
 */
export async function recordMessage(ctx: MutationCtx, current: Connection, message: HighLevelMessage): Promise<Recorded | null> {
  const activatedAt = current.setup.activatedAt;
  if (activatedAt === undefined || message.kind === "other" || message.occurredAt < current.readFrom) return null;
  const connection = await withPhone(ctx, current, message);
  const existing = await ctx.db.query("highlevelMessages").withIndex("by_connection_message", (q) => q.eq("connectionId", connection._id).eq("messageId", message.id)).first();
  if (existing) {
    const patch: Partial<Doc<"highlevelMessages">> = {};
    // Deliveries can come late and out of order: a call only moves forward. The longer duration stands, and a call
    // with its outcome (answered, missed, voicemail, failed) never goes back to "pending" or ringing.
    if (message.callDuration !== undefined && message.callDuration > (existing.callDurationSec ?? -1)) patch.callDurationSec = message.callDuration;
    if (message.callStatus && message.callStatus !== existing.callStatus && (!callStatusFinal(existing.callStatus) || callStatusFinal(message.callStatus))) patch.callStatus = message.callStatus;
    // A send Selestial made keeps "selestial"; anything else learns who sent it once HighLevel says.
    if (existing.origin === "unknown") {
      const origin = originOf(message);
      if (origin !== "unknown") Object.assign(patch, { origin, sentByUserId: message.userId, providerSource: message.source });
    }
    // A call first reported "pending" and answered after: its transcription is looked for from now on, exactly as for
    // a call first seen answered. Decided once: a call already waiting, or with its answer, is left as it is.
    const isCall = existing.channel === "call" || existing.channel === "voicemail";
    if (isCall && existing.transcript === "not_applicable" && (patch.callDurationSec ?? existing.callDurationSec ?? 0) > 0) {
      Object.assign(patch, connection.capabilities.transcripts === "unavailable" ? { transcript: "unavailable" } : { transcript: "waiting", transcriptCheckAt: Date.now() + TRANSCRIPT_CHECKS[0] * MINUTE, transcriptChecks: 0 });
    }
    if (Object.keys(patch).length) await ctx.db.patch(existing._id, patch);
    // Quality's copy learns the call's outcome too (its transcription follows the shared one, convex/highlevelSync.ts).
    if (existing.qualityCommId && (patch.callStatus || patch.callDurationSec !== undefined)) {
      const reader = await qualityReader(ctx, connection);
      if (reader) await ingestHighLevel(ctx, reader, message, { contextOnly: existing.historical });
    }
    const updated = (await ctx.db.get(existing._id))!;
    // HighLevel sends a call first as "pending", then its outcome: it is routed once that is known.
    if (patch.callStatus || patch.callDurationSec !== undefined) await routeCall(ctx, connection, updated);
    return { message: updated, created: false };
  }

  const channel = channelOf(message.kind);
  const addressChannel = channel === "email" ? "email" : "sms";
  const counterpart = normalAddress(addressChannel, message.direction === "incoming" ? message.from : message.to) ?? undefined;
  const historical = message.occurredAt < activatedAt;
  // A contact first seen now is looked up by contactFor; one seen before is looked up again below.
  const seenBefore = message.contactId ? await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).eq("contactId", message.contactId!)).first() : null;
  const contact = await contactFor(ctx, connection, message.contactId, counterpart ? { channel: addressChannel, value: counterpart } : null, message.occurredAt);
  const isCall = channel === "call" || channel === "voicemail";
  const answered = isCall && (message.callDuration ?? 0) > 0;
  const transcriptsOff = connection.capabilities.transcripts === "unavailable";
  const now = Date.now();
  const origin = originOf(message);
  const id = await ctx.db.insert("highlevelMessages", {
    companyId: connection.companyId,
    connectionId: connection._id,
    locationId: connection.locationId,
    messageId: message.id,
    conversationId: message.conversationId,
    contactId: message.contactId,
    channel,
    direction: message.direction,
    origin,
    ...(origin === "highlevel_user" && message.userId ? { sentByUserId: message.userId } : {}),
    ...(message.source ? { providerSource: message.source } : {}),
    occurredAt: message.occurredAt,
    ingestedAt: now,
    counterpart,
    ...(message.subject ? { subject: message.subject } : {}),
    ...(isCall ? {} : { body: message.body.slice(0, BODY_LIMIT[addressChannel]) }),
    callDurationSec: message.callDuration,
    callStatus: message.callStatus,
    transcript: !answered ? "not_applicable" : transcriptsOff ? "unavailable" : "waiting",
    ...(answered && !transcriptsOff ? { transcriptCheckAt: now + TRANSCRIPT_CHECKS[0] * MINUTE, transcriptChecks: 0 } : {}),
    historical,
    // History never becomes work. A contact nobody could match waits for a person before any agent acts on it.
    processing: historical ? "context_only" : contact && contact.state !== "matched" ? "held_for_review" : "received",
    routedTo: [],
    ...(contact?.state === "matched" ? { customerId: contact.customerId, applicantId: contact.applicantId, cleanerId: contact.cleanerId } : {}),
  });
  await recordEvent(ctx, { companyId: connection.companyId, type: "highlevel.message_received", actor: SYSTEM, subject: { table: "highlevelMessages", id }, data: { channel, direction: message.direction, origin, historical } });

  // Quality reads through the shared connection: history as evidence only (no run, so no case and no contact).
  const reader = await qualityReader(ctx, connection);
  if (reader) {
    const comm = await ingestHighLevel(ctx, reader, message, { contextOnly: historical });
    if (comm) await ctx.db.patch(id, { qualityCommId: comm.comm._id });
  }
  const row = (await ctx.db.get(id))!;
  // A STOP or START that won't reach the router below (held for review, or history) still decides for its number.
  if (channel === "sms" && message.direction === "incoming") await honourKeyword(ctx, connection, row);
  if (!historical && channel === "sms") {
    if (message.direction === "incoming") await routeText(ctx, connection, row, message.to);
    else if (origin === "highlevel_user" || origin === "unknown") await stepBack(ctx, connection, row);
    // Still nobody's: HighLevel is asked for their other numbers, and if that settles nothing either, a text goes to
    // Sales as a new inquiry (convex/highlevelContacts.ts offerToSales).
    // With no contact named there is nobody to ask about: straight to the Inbox.
    if (!message.contactId) await relayText(ctx, connection, row);
    if (seenBefore && message.direction === "incoming" && row.processing === "held_for_review" && contact?.state === "review") await ctx.scheduler.runAfter(0, internal.highlevelContacts.lookup, { contact: contact._id, connectionId: connection._id, contactId: contact.contactId });
  }
  if (!historical && channel === "email" && message.direction === "incoming") await routeEmail(ctx, connection, row);
  if (!historical && isCall) await routeCall(ctx, connection, row);
  return { message: (await ctx.db.get(id))!, created: true };
}

const STOP_REASONS = ["stop_keyword", "natural_language", "provider_block"];

/**
 * Whether a later choice about texts to this number is already known: a STOP or START through HighLevel after this
 * one, a keyword through any route in the number's conversation, or a stop made or lifted since (by the person, a
 * provider or a person at the company). The newest choice decides, so an older keyword then changes nothing.
 */
export async function laterChoice(ctx: MutationCtx, companyId: Id<"companies">, address: string, at: number): Promise<boolean> {
  const later = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", companyId).eq("counterpart", address).gt("occurredAt", at))
    .take(200);
  if (later.some((m) => m.channel === "sms" && m.direction === "incoming" && ["stop", "plain_stop", "start"].includes(classify(m.body ?? "")))) return true;
  const conversation = await conversationAt(ctx, companyId, address);
  if (conversation) {
    const received = await ctx.db
      .query("smsInbound")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id).gt("receivedAt", at))
      .take(200);
    if (received.some((r) => r.routedTo === "stop" || r.routedTo === "start" || r.routedTo === "opt_out_review")) return true;
  }
  const stops = await ctx.db
    .query("suppressions")
    .withIndex("by_company_channel_address", (q) => q.eq("companyId", companyId).eq("channel", "sms").eq("address", address))
    .take(50);
  return stops.some((row) => lastAsked(row) > at || (row.liftedAt ?? 0) > at);
}

/**
 * A STOP or START through HighLevel that the router (convex/inbound.ts) won't see: a text held for review (its
 * number is on no record, or on several) and history from before activation. Opting out is per number, so it needs
 * no match. Nothing is sent: HighLevel's own phone system answers keywords, and history is never answered. Only the
 * newest choice per number counts (`laterChoice`), and a permission given after the STOP stands.
 */
async function honourKeyword(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">) {
  if (row.channel !== "sms" || row.direction !== "incoming" || !row.counterpart) return;
  if (row.processing !== "held_for_review" && row.processing !== "context_only") return;
  const kind = classify(row.body ?? "");
  if (kind !== "stop" && kind !== "plain_stop" && kind !== "start") return;
  const companyId = connection.companyId;
  const address = row.counterpart;
  const at = row.occurredAt;
  if (await laterChoice(ctx, companyId, address, at)) return;
  const people = await recipientsAt(ctx, companyId, "sms", address);
  const byRecipient = { kind: "recipient" as const };
  const where = row.historical ? "in HighLevel, before Selestial connected" : "through HighLevel";
  if (kind === "start") {
    // START means something only after a STOP, and gives back only what the STOP withdrew.
    const stops = (await activeSuppressions(ctx, companyId, "sms", address)).filter((s) => STOP_REASONS.includes(s.reason));
    if (stops.length === 0) return;
    for (const stop of stops) await liftSuppression(ctx, stop, { liftedBy: byRecipient, note: `Replied START ${where}.`, actor: SYSTEM });
    for (const person of people) {
      const recipient = { kind: person.kind, id: person.id };
      for (const category of CATEGORIES) {
        const permission = await currentPermission(ctx, companyId, recipient, "sms", category);
        if (!permission || permission.status !== "withdrawn" || !permission.stopKeyword || permission.at > at) continue;
        await setPermission(ctx, { companyId, recipient, channel: "sms", category, status: "granted", source: "text_reply", evidence: "Replied START.", recordedBy: byRecipient, at, actor: SYSTEM });
      }
    }
    return;
  }
  await addSuppression(ctx, { companyId, channel: "sms", address, scope: "all", reason: kind === "stop" ? "stop_keyword" : "natural_language", sourceMessage: excerpt(row.body ?? ""), note: `Asked to stop texts ${where}.`, at, actor: SYSTEM });
  for (const person of people) {
    const recipient = { kind: person.kind, id: person.id };
    const categories: (typeof CATEGORIES)[number][] = [];
    for (const category of CATEGORIES) {
      const permission = await currentPermission(ctx, companyId, recipient, "sms", category);
      if (permission && permission.status === "granted" && permission.at <= at) categories.push(category);
    }
    if (categories.length) await withdrawChannel(ctx, { companyId, recipient, channel: "sms", categories, source: "text_reply", recordedBy: byRecipient, stopKeyword: true, evidence: kind === "stop" ? "Replied STOP." : "Asked in their own words to stop texts.", actor: SYSTEM, at });
  }
  // Open Sales conversations by text close, as for a STOP that reaches the router. History leaves today's deals alone:
  // its suppression already stops their texts.
  if (!row.historical) await salesOptedOut(ctx, companyId, people, kind === "stop" ? undefined : row.body);
}

/**
 * A text from a matched contact, handed to the same router as every other text (convex/inbound.ts), as a HighLevel
 * conversation: replies go back through HighLevel. Only the agents the Owner allowed take it.
 */
export async function routeText(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">, locationNumber?: string) {
  if (row.processing !== "received" || row.channel !== "sms" || row.direction !== "incoming" || !row.counterpart) return;
  const to = normalAddress("sms", locationNumber) ?? connection.locationPhone;
  // Without the location's own number the conversation can't be told apart from a native one: kept, not routed.
  if (!to) return;
  const who = row.customerId ? { kind: "customer" as const, id: row.customerId } : row.applicantId ? { kind: "applicant" as const, id: row.applicantId } : row.cleanerId ? { kind: "cleaner" as const, id: row.cleanerId } : null;
  const person = who ? await recipientRecord(ctx, connection.companyId, who) : null;
  if (person) {
    // It waited for a person only to learn who this is. Now that is known, the agents answer again.
    const waiting = await conversationAt(ctx, connection.companyId, row.counterpart);
    if (waiting?.provider === "highlevel" && waiting.owner.kind === "review") await ctx.db.patch(waiting._id, { owner: { kind: "agents" }, ownerReason: `Matched to ${person.name}: agents answer in their own workflows.`, ownerChangedAt: Date.now() });
  }
  await receiveSms(ctx, {
    companyId: connection.companyId,
    provider: "highlevel",
    to,
    from: row.counterpart,
    body: row.body ?? "",
    receivedAt: row.occurredAt,
    providerId: `highlevel:${row.messageId}`,
    highlevel: { connectionId: connection._id, contactId: row.contactId, providerConversationId: row.conversationId, providerMessageId: row.messageId, agents: connection.setup.agents, ...(person ? { person } : {}) },
  });
  await ctx.db.patch(row._id, { processing: "routed", routedTo: connection.setup.agents });
}

const HOUR = 60 * MINUTE;

/**
 * An email from a matched contact, through the company's HighLevel. Only the agents the Owner allowed take it; their
 * replies go back through HighLevel, in the same thread (lib/quo/route.ts `highlevelEmailRoute`).
 *
 *  - A client: Sales, if they have an open quote and the email isn't about service they already have; otherwise Care;
 *    otherwise Retention reads it. If none of those may, a person gets a task.
 *  - An applicant or a cleaner (or a contact on more than one kind of record): a task for a person, as with their texts.
 *  - Someone at the company already emailed them from HighLevel: people have the conversation, and no agent takes it.
 *  - Out-of-office answers, bounces and no-reply senders are kept and never routed.
 *
 * What they wrote is untrusted: it is read as their words, never obeyed.
 */
export async function routeEmail(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">) {
  if (row.processing !== "received" || row.channel !== "email" || row.direction !== "incoming" || !row.counterpart) return;
  const text = replyText(row.body ?? "", 4000);
  if (!text || isAutomatic({ from: row.counterpart, subject: row.subject ?? "" })) {
    await ctx.db.patch(row._id, { processing: "skipped" });
    return;
  }
  const companyId = connection.companyId;
  const allowed = (agent: Agent) => (connection.setup.agents as readonly string[]).includes(agent);
  const done = async (routedTo: Agent[]) => ctx.db.patch(row._id, { processing: "routed", routedTo: routedTo.filter((agent): agent is Doc<"highlevelMessages">["routedTo"][number] => (connection.setup.agents as readonly string[]).includes(agent)) });
  const route = await highlevelEmailRoute(ctx, companyId, row.counterpart);
  if (route?.personAnswered) {
    await ctx.db.patch(row._id, { processing: "skipped" });
    return;
  }
  const providerKey = `highlevel:${row.messageId}`;
  const clientOnly = row.customerId && !row.applicantId && !row.cleanerId ? row.customerId : null;
  if (clientOnly) {
    const customer = await ctx.db.get(clientOnly);
    // Sales: their open quote, unless the email is about the service they already have (then it's Care's).
    if (customer && !customer.conversationHeld && allowed("sales")) {
      const opportunity = await openOpportunityFor(ctx, companyId, clientOnly);
      if (opportunity && !(await belongsToCare(ctx, opportunity, clientOnly, text, row.occurredAt))) {
        if (await allow(ctx, `sales-reply-email:${opportunity._id}:customer`, 30, HOUR)) {
          const { message, created } = await recordInbound(ctx, opportunity, { channel: "email", body: text, subject: row.subject?.slice(0, 200), providerId: providerKey, at: Math.min(row.occurredAt, Date.now()) });
          const fresh = await load(ctx, opportunity._id);
          if (created && !fresh.agent.takeover && fresh.agent.stage !== "won" && fresh.agent.stage !== "closed_lost") await enqueueSales(ctx, fresh, { trigger: "reply", key: `reply:${message._id}`, messageId: message._id });
        }
        await done(["sales"]);
        return;
      }
    }
    if (allowed("customer-care")) {
      const care = await careReceive(ctx, { companyId, channel: "email", from: row.counterpart, text, receivedAt: row.occurredAt, providerKey });
      if (care.taken) {
        await done(["customer-care"]);
        return;
      }
    }
    if (allowed("retention") && (await allow(ctx, `retention-email:${companyId}:${clientOnly}`, 6, HOUR))) {
      const runId = await enqueueRetention(ctx, { companyId, kind: "customer_email", key: `email:highlevel:${row.messageId}`, customerId: clientOnly, payload: text });
      if (runId !== null) {
        await done(["retention"]);
        return;
      }
    }
  }
  await emailTask(ctx, row, text);
  await done([]);
}

/** A person reads it and answers in HighLevel. One open task per address; a later email updates it. */
async function emailTask(ctx: MutationCtx, row: Doc<"highlevelMessages">, text: string) {
  const companyId = row.companyId;
  const key = `highlevel.email:${row.counterpart}`;
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const applicant = row.applicantId ? await ctx.db.get(row.applicantId) : null;
  const cleaner = row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  const who = customer?.name ?? cleaner?.name ?? applicant?.name ?? row.counterpart ?? "A contact";
  const question = `${who} emailed the company through HighLevel: "${excerpt(text)}". Read it in HighLevel and answer there.`.slice(0, 1000);
  const at = row.occurredAt;
  const existing = await liveTaskByKey(ctx, companyId, key);
  if (existing) {
    await setTaskState(ctx, existing, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: existing.withPersonSince ?? Date.now() }, SYSTEM, { sameStatus: true });
    return;
  }
  if (!(await allow(ctx, `highlevel-email-task:${companyId}:${row.counterpart}`, 5, HOUR))) return;
  const agent: Agent = applicant ? "recruiter" : cleaner ? "dispatch" : "customer-care";
  const taskId = await openTask(ctx, {
    companyId,
    agent,
    title: `Email from ${who}`,
    nextAction: "Read the email in HighLevel and answer it there",
    dueAt: at + HOUR,
    completionCondition: "A person read the email and dealt with it",
    about: cleaner ? { table: "cleaners", id: cleaner._id } : customer ? { table: "customers", id: customer._id } : undefined,
    key,
    actor: SYSTEM,
  });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: Date.now() }, SYSTEM);
}

/** HighLevel's call outcomes (spec: pending, completed, answered, busy, no-answer, failed, canceled, voicemail). */
const MISSED = ["no-answer", "busy", "canceled"];
const ANSWERED = ["completed", "answered"];

/** Whether HighLevel has given the call's outcome; anything else (pending, ringing) is still on its way to one. */
function callStatusFinal(status: string | undefined): boolean {
  const s = status?.toLowerCase();
  return !!s && (MISSED.includes(s) || ANSWERED.includes(s) || s === "failed" || s === "voicemail");
}

/** What a call through HighLevel was, once HighLevel says. `pending` (or no status yet): not known, nothing done. */
export function callOutcome(row: Pick<Doc<"highlevelMessages">, "channel" | "callStatus" | "callDurationSec">): "voicemail" | "missed" | "answered" | "failed" | "pending" {
  const status = row.callStatus?.toLowerCase();
  if (row.channel === "voicemail" || status === "voicemail") return "voicemail";
  if (status && MISSED.includes(status)) return "missed";
  if (status === "failed") return "failed";
  if ((status && ANSWERED.includes(status)) || (row.callDurationSec ?? 0) > 0) return "answered";
  return "pending";
}

const callKey = (counterpart: string) => `highlevel.call:${counterpart}`;

/**
 * A call through the company's HighLevel phone system, once its outcome is known. A call is never answered by an agent:
 *
 *  - A matched contact's missed call or voicemail: one task per number for a person to call them back (Care's for a
 *    client, Recruiter's for an applicant, Dispatch's for a cleaner). A voicemail's transcription, when HighLevel has
 *    one, is added to the task as an excerpt. Recordings are never fetched.
 *  - A call someone answered: a person already spoke with them. It stays as context for the agents, and as evidence
 *    for Quality (lib/quality/comms/ingest.ts). No task.
 *  - A person calling the contact back from HighLevel, and getting through, closes the callback task.
 *  - Failed calls, calls to contacts waiting for review, and history: kept, nothing started.
 */
export async function routeCall(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">) {
  if ((row.channel !== "call" && row.channel !== "voicemail") || row.historical || !row.counterpart) return;
  const outcome = callOutcome(row);
  if (outcome === "pending") return;
  if (row.direction === "outgoing") {
    if (outcome !== "answered" || row.origin === "highlevel_automation") return;
    // Someone on the team got through to them from HighLevel: the agents step back from the conversation, as for a
    // HighLevel user's text (the Owner's choice). A workflow's call doesn't.
    if (row.processing === "received") await stepBack(ctx, connection, row);
    const task = await liveTaskByKey(ctx, row.companyId, callKey(row.counterpart));
    if (task && task._creationTime <= row.occurredAt) await setTaskState(ctx, task, "done", { outcome: "A person called them back from HighLevel and got through.", closedAt: Date.now(), withPersonSince: null }, SYSTEM);
    // A "we'll call you back" text still waiting (quiet hours) is no longer true to send.
    const waiting = await ctx.db
      .query("messages")
      .withIndex("by_company_to", (q) => q.eq("companyId", row.companyId).eq("to", row.counterpart!))
      .order("desc")
      .take(20);
    for (const m of waiting) {
      if (m.purpose === "missed_call_reply" && m.status === "held") await ctx.db.patch(m._id, { status: "not_sent", problem: "Not sent: a person called them back first." });
    }
    if (row.processing === "received") await ctx.db.patch(row._id, { processing: "skipped" });
    return;
  }
  if (row.processing !== "received") return;
  if (outcome !== "missed" && outcome !== "voicemail") {
    await ctx.db.patch(row._id, { processing: "skipped" });
    return;
  }
  await callbackTask(ctx, row, outcome);
  const texted = await textBack(ctx, connection, row);
  await ctx.db.patch(row._id, { processing: "routed", routedTo: texted ? [texted] : [] });
}

/**
 * The Owner's choice: a missed call or voicemail also gets a short text from the agent whose person it is (Care for a
 * client, Recruiter for an applicant, Dispatch for a cleaner), through HighLevel, saying the team will call back. Only
 * when that agent may use HighLevel, the call was in the last hour, the person is on one kind of record, and their
 * text conversation is HighLevel's (or new) and with the agents; at most one such text per number in 12 hours. The
 * send policy still decides: permission, STOP, quiet hours and pauses.
 */
async function textBack(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">): Promise<"customer-care" | "recruiter" | "dispatch" | null> {
  const counterpart = row.counterpart!;
  if (Date.now() - row.occurredAt > HOUR || !connection.locationPhone || !row.contactId) return null;
  if ([row.customerId, row.applicantId, row.cleanerId].filter(Boolean).length !== 1) return null;
  const agent = row.customerId ? ("customer-care" as const) : row.applicantId ? ("recruiter" as const) : ("dispatch" as const);
  if (!(connection.setup.agents as readonly string[]).includes(agent)) return null;
  // The setup allows the agent; the plan has to include it too, or the call would read as handed to an agent the
  // company doesn't have. The callback task is still a person's.
  const company = await ctx.db.get(row.companyId);
  if (!company || !agentVerdict(company, agent).ok) return null;
  const existing = await conversationAt(ctx, row.companyId, counterpart);
  // Their texts go another way (the company's own number, Quo): not moved to HighLevel for this.
  if (existing && existing.provider !== "highlevel") return null;
  if (existing && (existing.owner.kind !== "agents" || existing.agentsPausedAt !== undefined)) return null;
  if (!(await allow(ctx, `highlevel-call-text:${row.companyId}:${counterpart}`, 1, 12 * HOUR))) return null;
  if (!existing) await ensureConversation(ctx, row.companyId, counterpart, { provider: "highlevel", sender: connection.locationPhone, highlevelConnectionId: connection._id, highlevelContactId: row.contactId, providerConversationId: row.conversationId });
  const record = row.customerId ? await ctx.db.get(row.customerId) : row.applicantId ? await ctx.db.get(row.applicantId) : await ctx.db.get(row.cleanerId!);
  const first = knownFirstName(record?.name);
  const sender = (await readProfile(ctx, row.companyId)).messaging.senderName ?? company.name ?? "the team";
  await queueMissedCallReply(ctx, {
    companyId: row.companyId,
    to: counterpart,
    body: `${first ? `Hi ${first}, sorry` : "Sorry"} we missed your call. Someone from ${sender} will call you back.`,
    agent,
    recipient: row.customerId ? { kind: "customer", id: row.customerId } : row.applicantId ? { kind: "applicant", id: row.applicantId } : { kind: "cleaner", id: row.cleanerId! },
    dedupeKey: `highlevel.missed-call:${row.messageId}`,
  });
  return agent;
}

async function callbackTask(ctx: MutationCtx, row: Doc<"highlevelMessages">, outcome: "missed" | "voicemail", heard?: string) {
  const companyId = row.companyId;
  const key = callKey(row.counterpart!);
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const applicant = row.applicantId ? await ctx.db.get(row.applicantId) : null;
  const cleaner = row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  const who = customer?.name ?? cleaner?.name ?? applicant?.name ?? row.counterpart!;
  const what = outcome === "voicemail" ? `${who} left a voicemail on the company's HighLevel number` : `${who} called the company's HighLevel number and nobody answered`;
  const words = heard ? ` They said: "${excerpt(heard)}".` : outcome === "voicemail" ? " Listen to it in HighLevel." : "";
  const question = `${what}.${words} Call them back.`.slice(0, 1000);
  const at = row.occurredAt;
  const existing = await liveTaskByKey(ctx, companyId, key);
  if (existing) {
    await setTaskState(ctx, existing, "needs_decision", { openQuestion: question, dueAt: Math.min(existing.dueAt ?? at + HOUR, at + HOUR), withPersonSince: existing.withPersonSince ?? Date.now() }, SYSTEM, { sameStatus: true });
    return;
  }
  if (heard) return;
  if (!(await allow(ctx, `highlevel-call-task:${companyId}:${row.counterpart}`, 5, HOUR))) return;
  const agent: Agent = applicant ? "recruiter" : cleaner ? "dispatch" : "customer-care";
  const taskId = await openTask(ctx, {
    companyId,
    agent,
    title: outcome === "voicemail" ? `Voicemail from ${who}` : `Missed call from ${who}`,
    nextAction: "Call them back",
    dueAt: at + HOUR,
    completionCondition: "A person called them back",
    about: cleaner ? { table: "cleaners", id: cleaner._id } : customer ? { table: "customers", id: customer._id } : undefined,
    key,
    actor: SYSTEM,
  });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, dueAt: at + HOUR, withPersonSince: Date.now() }, SYSTEM);
}

/**
 * Someone answered from HighLevel: a HighLevel user, or a sender HighLevel doesn't name. Agents step back from the
 * conversation until a person hands it back. A text of Selestial's own still settling is not someone stepping in.
 */
async function stepBack(ctx: MutationCtx, connection: Connection, row: Doc<"highlevelMessages">) {
  if (!row.counterpart) return;
  const recent = await ctx.db
    .query("messages")
    .withIndex("by_company_to", (q) => q.eq("companyId", connection.companyId).eq("to", row.counterpart!))
    .order("desc")
    .take(10);
  const ours = recent.some((m) => m.provider === "highlevel" && (m.providerMessageId === row.messageId || ((m.status === "sending" || m.status === "unconfirmed") && (m.attemptedAt ?? 0) > Date.now() - RACE_MS)));
  if (ours) return;
  const sender = connection.locationPhone ?? `highlevel:${connection.locationId}`;
  const conversation = await ensureConversation(ctx, connection.companyId, row.counterpart, { provider: "highlevel", sender, highlevelConnectionId: connection._id, highlevelContactId: row.contactId, providerConversationId: row.conversationId });
  const now = Date.now();
  if (conversation.owner.kind !== "member") {
    await ctx.db.patch(conversation._id, { owner: { kind: "external" }, ownerReason: "Someone answered from HighLevel, so agents stepped back until a person returns the conversation to them.", ownerChangedAt: now, lastExternalAt: now, lastOutboundAt: Math.max(conversation.lastOutboundAt ?? 0, row.occurredAt) });
  } else {
    await ctx.db.patch(conversation._id, { lastExternalAt: now, lastOutboundAt: Math.max(conversation.lastOutboundAt ?? 0, row.occurredAt) });
  }
  await salesStepsBack(ctx, connection.companyId, row.counterpart);
  await recordEvent(ctx, { companyId: connection.companyId, type: "highlevel.external_reply", actor: SYSTEM, subject: { table: "highlevelMessages", id: row._id } });
}

/** A call's transcription arrived, or HighLevel still has none. After the last look it is unavailable, never guessed. */
export async function applyTranscript(ctx: MutationCtx, row: Doc<"highlevelMessages">, sentences: HighLevelSentence[]): Promise<"stored" | "waiting" | "unavailable"> {
  if (sentences.length) {
    const text = sentences.map((s) => s.text).join("\n").slice(0, 20_000);
    await ctx.db.patch(row._id, { transcript: "available", transcriptText: text, transcriptCheckAt: undefined });
    // A voicemail's words go to the person calling back. Only what HighLevel transcribed; nothing is fetched.
    if (row.direction === "incoming" && row.processing === "routed" && callOutcome(row) === "voicemail") await callbackTask(ctx, row, "voicemail", text);
    return "stored";
  }
  const checks = (row.transcriptChecks ?? 0) + 1;
  if (checks >= TRANSCRIPT_CHECKS.length) {
    await ctx.db.patch(row._id, { transcript: "unavailable", transcriptCheckAt: undefined, transcriptChecks: checks });
    return "unavailable";
  }
  await ctx.db.patch(row._id, { transcriptChecks: checks, transcriptCheckAt: Date.now() + TRANSCRIPT_CHECKS[checks] * MINUTE });
  return "waiting";
}
