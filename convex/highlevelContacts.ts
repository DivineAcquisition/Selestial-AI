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
import { managerMutation, managerQuery } from "./lib/builders";
import { normalAddress } from "./lib/compliance/recipients";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { highLevelApp, highLevelClient, HighLevelError } from "./lib/highlevel/client";
import { classify } from "./inbound";
import { decideMatch, laterChoice, RELEASE_ROUTE_MS, routeCall, routeEmail, routeText } from "./lib/highlevel/ingest";
import { recipientsAt } from "./lib/compliance/recipients";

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
    await ctx.db.patch(row._id, { state: "matched", method: "confirmed", confirmedBy: ctx.member._id, customerId: args.customerId, applicantId: args.applicantId, cleanerId: args.cleanerId, why: undefined, updatedAt: Date.now() });
    await release(ctx, (await ctx.db.get(row._id))!, "received");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.contact_linked", actor: byMember(ctx), subject: { table: "highlevelContacts", id: row._id } });
    return null;
  },
});

/** Not anyone Selestial works with (a vendor, a wrong number). Its messages are kept but no agent acts on them. */
export const dismiss = managerMutation({
  args: { contact: v.id("highlevelContacts") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.contact);
    await ctx.db.patch(row._id, { state: "dismissed", method: "confirmed", confirmedBy: ctx.member._id, customerId: undefined, applicantId: undefined, cleanerId: undefined, why: undefined, updatedAt: Date.now() });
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
    if (match.state === "matched") await release(ctx, (await ctx.db.get(row._id))!, "received");
    return null;
  },
});

export const lookup = internalAction({
  args: { contact: v.id("highlevelContacts"), connectionId: v.id("highlevelConnections"), contactId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const app = highLevelApp();
    try {
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) return null;
      const details = await highLevelClient(found.token, app.version).contact(args.contactId);
      if (details) await ctx.runMutation(internal.highlevelContacts.learned, { contact: args.contact, phones: details.phones.slice(0, 5), emails: details.emails.slice(0, 5), ...(details.name ? { name: details.name } : {}) });
    } catch (error) {
      // Not knowing more is fine: the contact simply waits for a person.
      if (!(error instanceof HighLevelError)) throw error;
    }
    return null;
  },
});
