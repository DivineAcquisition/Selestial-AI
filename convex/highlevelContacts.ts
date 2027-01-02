/**
 * HighLevel contacts that matched no one, or more than one record, wait here for a person. The decision is kept for
 * that HighLevel contact and never asked again. Until it is made, that contact's messages are held: no agent acts on
 * them (convex/lib/highlevel/ingest.ts).
 *
 * Owners and managers decide, since this is day-to-day work rather than setup. A record linked must belong to the
 * company; another company's id reads as missing.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { highLevelAccess } from "./highlevel";
import { agentVerdict } from "./lib/billing/access";
import { managerMutation, managerQuery } from "./lib/builders";
import { clientsAtPhone } from "./lib/clients/conversations";
import { normalAddress } from "./lib/compliance/recipients";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { highLevelApp, highLevelClient, HighLevelError } from "./lib/highlevel/client";
import { classify } from "./inbound";
import { decideMatch, laterChoice, matchAddresses, personHas, RELEASE_ROUTE_MS, relayText, routeCall, routeEmail, routeText } from "./lib/highlevel/ingest";
import { recipientsAt } from "./lib/compliance/recipients";
import { forgetRecords, recordsDue } from "./lib/highlevel/records";
import { conversationAt } from "./lib/quo/route";
import { salesSettings } from "./lib/sales/settings";

export const toReview = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "review")).order("desc").take(50);
    const out = [];
    for (const r of rows) {
      // The newest thing they said, to help decide who they are. Untrusted: shown as text only.
      const last = r.contactId.startsWith("address:") ? null : await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", ctx.companyId).eq("contactId", r.contactId)).order("desc").first();
      out.push({ id: r._id, name: r.name ?? null, phones: r.phones, emails: r.emails, why: r.why ?? null, lastMessageAt: r.lastMessageAt ?? null, lastMessage: last?.body ? last.body.slice(0, 200) : last?.subject ? last.subject.slice(0, 200) : null });
    }
    return out;
  },
});

async function owned(ctx: MutationCtx & { companyId: Id<"companies"> }, id: Id<"highlevelContacts">): Promise<Doc<"highlevelContacts">> {
  const row = await ctx.db.get(id);
  if (!row || row.companyId !== ctx.companyId) throw userError("That HighLevel contact isn't in this company.");
  return row;
}

/** Messages held for this contact, now that a person decided. Bounded; the rest follow on the next decision or sync. */
async function release(ctx: MutationCtx, contact: Doc<"highlevelContacts">, to: "received" | "skipped") {
  if (contact.contactId.startsWith("address:")) return;
  const rows = await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", contact.companyId).eq("contactId", contact.contactId)).order("desc").take(200);
  const connection = to === "received" ? await ctx.db.get(contact.connectionId) : null;
  // Oldest first, so the agents read the texts in the order they were sent.
  for (const m of rows.reverse()) {
    if (m.processing !== "held_for_review") continue;
    await ctx.db.patch(m._id, { processing: to, ...(to === "received" ? { customerId: contact.customerId, applicantId: contact.applicantId, cleanerId: contact.cleanerId } : {}) });
    // A recent text now reaches the agents; an older one stays as context, so nobody is answered days late.
    if (connection && connection.status !== "disconnected" && m.occurredAt > Date.now() - RELEASE_ROUTE_MS) {
      // A STOP or START was already honoured when it came in (ingest.ts honourKeyword). One the person has since
      // changed their mind about (a later STOP or START, by any route, or a stop lifted) isn't applied again.
      if (m.channel === "sms" && m.counterpart && ["stop", "plain_stop", "start"].includes(classify(m.body ?? "")) && (await laterChoice(ctx, m.companyId, m.counterpart, m.occurredAt))) {
        await ctx.db.patch(m._id, { processing: "skipped" });
        continue;
      }
      const fresh = (await ctx.db.get(m._id))!;
      if (fresh.channel === "email") await routeEmail(ctx, connection, fresh);
      else if (fresh.channel === "call" || fresh.channel === "voicemail") await routeCall(ctx, connection, fresh);
      else await routeText(ctx, connection, fresh);
    }
  }
}

export const link = managerMutation({
  args: { contact: v.id("highlevelContacts"), customerId: v.optional(v.id("customers")), applicantId: v.optional(v.id("applicants")), cleanerId: v.optional(v.id("cleaners")) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.contact);
    if (!args.customerId && !args.applicantId && !args.cleanerId) throw userError("Choose who this contact is.");
    for (const id of [args.customerId, args.applicantId, args.cleanerId]) {
      if (!id) continue;
      const record = (await ctx.db.get(id)) as { companyId?: Id<"companies"> } | null;
      if (!record || record.companyId !== ctx.companyId) throw userError("That record isn't in this company.");
    }
    const now = Date.now();
    // It was matched to someone else before: what was read for them by mistake goes, and is read again for the right person.
    const moved = row.customerId !== undefined && row.customerId !== args.customerId;
    if (moved) await forgetRecords(ctx, row);
    await ctx.db.patch(row._id, { state: "matched", method: "confirmed", confirmedBy: ctx.member._id, customerId: args.customerId, applicantId: args.applicantId, cleanerId: args.cleanerId, why: undefined, updatedAt: now, ...(moved ? { recordsReadAt: undefined } : {}) });
    const connection = await ctx.db.get(row.connectionId);
    const fresh = (await ctx.db.get(row._id))!;
    if (connection) await ctx.db.patch(row._id, { recordsDueAt: recordsDue(connection, { ...fresh, recordsDueAt: undefined }, now) });
    // Everything said before this decision is theirs too, as context: none of it is answered or acted on now.
    await ctx.scheduler.runAfter(0, internal.highlevelContacts.fileMessages, { contact: row._id });
    await release(ctx, (await ctx.db.get(row._id))!, "received");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.contact_linked", actor: byMember(ctx), subject: { table: "highlevelContacts", id: row._id } });
    return null;
  },
});

const FILE_PAGE = 200;

/**
 * A contact's earlier messages, filed under whoever a person or a clear match now says they are, so an agent reading that
 * client finds them. Only the record they belong to changes: a message from before is never routed, answered or charged for
 * because it found its owner. A message still held for a person stops waiting, and its conversation stays with them.
 */
export const fileMessages = internalMutation({
  args: { contact: v.id("highlevelContacts"), cursor: v.optional(v.union(v.string(), v.null())), /** After an import: what was held is kept as context, with nobody asked to answer it. */ settle: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<number> => {
    const contact = await ctx.db.get(args.contact);
    if (!contact || contact.state !== "matched" || contact.contactId.startsWith("address:")) return 0;
    const page = await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", contact.companyId).eq("contactId", contact.contactId)).paginate({ numItems: FILE_PAGE, cursor: args.cursor ?? null });
    let filed = 0;
    for (const m of page.page) {
      if (m.connectionId !== contact.connectionId) continue;
      const held = m.processing === "held_for_review";
      if (held && !args.settle) continue;
      const theirs = m.customerId === contact.customerId && m.applicantId === contact.applicantId && m.cleanerId === contact.cleanerId;
      if (theirs && !held) continue;
      await ctx.db.patch(m._id, { customerId: contact.customerId, applicantId: contact.applicantId, cleanerId: contact.cleanerId, ...(held ? { processing: "context_only" as const } : {}) });
      filed += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.highlevelContacts.fileMessages, { contact: args.contact, cursor: page.continueCursor, ...(args.settle ? { settle: true } : {}) });
    return filed;
  },
});

// ── After clients are added or imported ──────────────────────────────────────────────────────────

const REMATCH_PAGE = 100;

/**
 * Contacts nobody could be matched to, looked at again now that the company has more clients on record. Matched only as
 * strictly as before (one clear phone or email, never a name), and never over a person's decision. Their earlier messages
 * become context: an import never makes an agent answer something old.
 */
export const rematch = internalMutation({
  args: { companyId: v.id("companies"), cursor: v.optional(v.union(v.string(), v.null())), /** The import batch it follows. */ batch: v.optional(v.id("clientImportRuns")) },
  handler: async (ctx, args): Promise<number> => {
    // A file comes in many batches, and each asks for this. Once a later one is in, its own pass looks at everyone.
    if (args.batch) {
      const latest = await ctx.db.query("clientImportRuns").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).order("desc").first();
      if (latest && latest._id !== args.batch) return 0;
    }
    const page = await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", args.companyId).eq("state", "review")).paginate({ numItems: REMATCH_PAGE, cursor: args.cursor ?? null });
    const now = Date.now();
    const connections = new Map<Id<"highlevelConnections">, Doc<"highlevelConnections"> | null>();
    let matched = 0;
    for (const row of page.page) {
      if (row.method === "confirmed") continue;
      if (!connections.has(row.connectionId)) connections.set(row.connectionId, await ctx.db.get(row.connectionId));
      const connection = connections.get(row.connectionId);
      if (!connection || connection.status === "disconnected") continue;
      const match = await matchAddresses(ctx, row.companyId, row.phones, row.emails);
      if (match.state !== "matched") {
        if (match.why !== row.why) await ctx.db.patch(row._id, { why: match.why });
        continue;
      }
      matched += 1;
      await ctx.db.patch(row._id, { ...match, updatedAt: now, recordsDueAt: recordsDue(connection, { ...row, ...match }, now) });
      await ctx.scheduler.runAfter(0, internal.highlevelContacts.fileMessages, { contact: row._id, settle: true });
      // A thread that waited only because nobody knew them goes back to the agents, unless they wrote in the last day: then
      // a person is already looking at a message nobody answered, and it stays theirs.
      for (const phone of row.phones) {
        const thread = await conversationAt(ctx, row.companyId, phone);
        if (thread?.owner.kind === "review" && thread.highlevelContactId === row.contactId && (thread.lastInboundAt ?? 0) < now - RELEASE_ROUTE_MS) {
          await ctx.db.patch(thread._id, { owner: { kind: "agents" }, ownerReason: "Matched to a client added since.", ownerChangedAt: now });
        }
      }
    }
    for (const connection of connections.values()) if (connection) await ctx.db.patch(connection._id, { rematchedAt: now });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.highlevelContacts.rematch, { companyId: args.companyId, cursor: page.continueCursor, ...(args.batch ? { batch: args.batch } : {}) });
    return matched;
  },
});

/** Not anyone Selestial works with (a vendor, a wrong number). Its messages are kept but no agent acts on them. */
export const dismiss = managerMutation({
  args: { contact: v.id("highlevelContacts") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.contact);
    await ctx.db.patch(row._id, { state: "dismissed", method: "confirmed", confirmedBy: ctx.member._id, customerId: undefined, applicantId: undefined, cleanerId: undefined, why: undefined, updatedAt: Date.now(), recordsDueAt: undefined, recordsReadAt: undefined });
    await forgetRecords(ctx, row);
    await release(ctx, row, "skipped");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.contact_dismissed", actor: byMember(ctx), subject: { table: "highlevelContacts", id: row._id } });
    return null;
  },
});

// ── Learning a waiting contact's other numbers from HighLevel ────────────────────────────────────

/** What HighLevel says about the contact. A contact still unmatched after this waits for a person. */
export const learned = internalMutation({
  args: { contact: v.id("highlevelContacts"), name: v.optional(v.string()), phones: v.array(v.string()), emails: v.array(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contact);
    if (!row || row.state !== "review" || row.method === "confirmed") return null;
    const phones = [...new Set([...row.phones, ...args.phones.map((p) => normalAddress("sms", p)).filter((p): p is string => !!p)])].slice(0, 5);
    const emails = [...new Set([...row.emails, ...args.emails.map((e) => normalAddress("email", e)).filter((e): e is string => !!e)])].slice(0, 5);
    const found = [];
    for (const p of phones) found.push(...(await recipientsAt(ctx, row.companyId, "sms", p)));
    for (const e of emails) found.push(...(await recipientsAt(ctx, row.companyId, "email", e)));
    const match = decideMatch(found);
    await ctx.db.patch(row._id, { name: args.name?.slice(0, 120) ?? row.name, phones, emails, state: match.state, customerId: match.customerId, applicantId: match.applicantId, cleanerId: match.cleanerId, why: match.why, method: match.state === "matched" ? "matched_address" : undefined, updatedAt: Date.now() });
    if (match.state === "matched") {
      const connection = await ctx.db.get(row.connectionId);
      const fresh = (await ctx.db.get(row._id))!;
      if (connection) await ctx.db.patch(row._id, { recordsDueAt: recordsDue(connection, fresh, Date.now()) });
      await ctx.scheduler.runAfter(0, internal.highlevelContacts.fileMessages, { contact: row._id });
      await release(ctx, fresh, "received");
    } else {
      if (found.length === 0) await offerToSales(ctx, (await ctx.db.get(row._id))!);
      await toInbox(ctx, row);
    }
    return null;
  },
});

/** Whatever this contact wrote in the last day that no agent took is shown in the Inbox, for a person. */
async function toInbox(ctx: MutationCtx, contact: Doc<"highlevelContacts">) {
  const connection = await ctx.db.get(contact.connectionId);
  if (!connection || connection.status === "disconnected") return;
  const recent = await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", contact.companyId).eq("contactId", contact.contactId).gt("occurredAt", Date.now() - RELEASE_ROUTE_MS)).order("desc").take(50);
  for (const m of recent.reverse()) await relayText(ctx, connection, m);
}

/** HighLevel couldn't be asked about the contact: their texts still reach the Inbox. */
export const unasked = internalMutation({
  args: { contact: v.id("highlevelContacts") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.contact);
    if (row && row.state === "review") await toInbox(ctx, row);
    return null;
  },
});

/**
 * A text from a contact on no record at all, once HighLevel's other numbers for them settled nothing: a new inquiry, for
 * Sales, as a text from an unknown number to Selestial's own number is (the Owner's choice, December 30, 2026; until then
 * they waited for a person). It still waits for a person when Sales may not use HighLevel or isn't on the plan, when the
 * Owner turned off "treat a first text as an inquiry" in Sales' Playbook, when people already have the conversation, and
 * while the 30-day history is being read, since only that shows whether they do. STOP, HELP and START are never inquiries.
 */
async function offerToSales(ctx: MutationCtx, contact: Doc<"highlevelContacts">) {
  if (contact.contactId.startsWith("address:")) return;
  const connection = await ctx.db.get(contact.connectionId);
  const company = await ctx.db.get(contact.companyId);
  if (!connection || !company || connection.status === "disconnected" || connection.setup.activatedAt === undefined || connection.history?.state === "running") return;
  if (!connection.setup.agents.includes("sales") || !agentVerdict(company, "sales").ok || !salesSettings(company).eligibility.textInquiries) return;
  const recent = await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", contact.companyId).eq("contactId", contact.contactId).gt("occurredAt", Date.now() - RELEASE_ROUTE_MS)).order("desc").take(50);
  const first = recent.reverse().find((m) => m.processing === "held_for_review" && m.channel === "sms" && m.direction === "incoming" && m.counterpart !== undefined && classify(m.body ?? "") === "ignored");
  if (!first?.counterpart) return;
  // A number that is only a client's contact is that client's conversation, never a new inquiry.
  if ((await clientsAtPhone(ctx, contact.companyId, first.counterpart)).length > 0 || (await personHas(ctx, contact.companyId, first.counterpart))) return;
  // Waiting in the review queue only because nobody knew them: Sales takes it from there.
  const waiting = await conversationAt(ctx, contact.companyId, first.counterpart);
  if (waiting?.owner.kind === "review") await ctx.db.patch(waiting._id, { owner: { kind: "agents" }, ownerReason: "A new inquiry: Sales answers.", ownerChangedAt: Date.now() });
  await ctx.db.patch(first._id, { processing: "received" });
  await routeText(ctx, connection, (await ctx.db.get(first._id))!);
  // Sales put them on record: the contact is theirs now, and anything else they sent goes the usual way.
  const match = decideMatch(await recipientsAt(ctx, contact.companyId, "sms", first.counterpart));
  if (match.state !== "matched") return;
  await ctx.db.patch(contact._id, { state: "matched", method: "matched_address", customerId: match.customerId, applicantId: match.applicantId, cleanerId: match.cleanerId, why: undefined, updatedAt: Date.now() });
  await ctx.db.patch(first._id, { customerId: match.customerId });
  await release(ctx, (await ctx.db.get(contact._id))!, "received");
}

export const lookup = internalAction({
  args: { contact: v.id("highlevelContacts"), connectionId: v.id("highlevelConnections"), contactId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const app = highLevelApp();
    try {
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) return null;
      const details = await highLevelClient(found.token, app.version).contact(args.contactId);
      await ctx.runMutation(internal.highlevelContacts.learned, { contact: args.contact, phones: details?.phones.slice(0, 5) ?? [], emails: details?.emails.slice(0, 5) ?? [], ...(details?.name ? { name: details.name } : {}) });
    } catch (error) {
      // Not knowing more is fine: the contact simply waits for a person.
      if (!(error instanceof HighLevelError)) throw error;
      await ctx.runMutation(internal.highlevelContacts.unasked, { contact: args.contact });
    }
    return null;
  },
});
