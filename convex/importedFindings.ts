/**
 * What imported notes seem to say about the company's clients, for a person to confirm, correct or set aside
 * (lib/imports). A decision records what is true and nothing more: it books no visit, starts no service, gives no credit
 * and grants no permission to message. The one thing it does is the careful one: confirming that a client doesn't want to
 * be contacted hands their conversation to the person who confirmed it, so no agent writes to them.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyQuery, managerMutation, managerQuery } from "./lib/builders";
import { stopFollowUps } from "./lib/clients/conversations";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { historyGap } from "./lib/highlevel/readiness";
import { findingsOf, type Finding } from "./lib/imports/findings";
import { FINDING_CARE, FINDING_WORDS } from "./lib/imports/noteFacts";
import { FINDING_KINDS, FINDING_STATES, type FindingKind } from "./lib/imports/schema";
import { literals } from "./lib/statuses";

/** What matters most to get right, first: a wrong one here costs a client or money. */
const ORDER: readonly FindingKind[] = ["do_not_contact", "commitment", "complaint", "access", "cleaner", "time_window", "frequency", "instruction", "pets", "old_price"];
const rank = (kind: FindingKind) => ORDER.indexOf(kind);

const view = (row: Finding) => ({
  id: row._id,
  kind: row.kind,
  label: FINDING_WORDS[row.kind],
  says: row.says,
  evidence: row.evidence,
  from: row.from,
  writtenAt: row.writtenAt ?? null,
  state: row.state,
  corrected: row.read !== undefined,
  care: FINDING_CARE[row.kind] ?? null,
});

/** One client's: what the notes say and what was decided, with what HighLevel holds about them. */
export const forClient = companyQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const customer = await owned(ctx, args.customerId);
    const rows = (await findingsOf(ctx, ctx.companyId, customer._id)).sort((a, b) => rank(a.kind) - rank(b.kind) || a.createdAt - b.createdAt);
    const connection = (await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(10)).find((row) => row.status !== "disconnected") ?? null;
    const records = connection ? (await ctx.db.query("highlevelRecords").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id)).take(150)).filter((row) => row.connectionId === connection._id) : [];
    return {
      findings: rows.map(view),
      highLevel: connection
        ? {
            gap: historyGap(connection, ctx.company.timezone, Date.now())?.words ?? null,
            records: records
              .sort((a, b) => (b.at ?? b.startsAt ?? 0) - (a.at ?? a.startsAt ?? 0))
              .slice(0, 40)
              .map((row) => ({ id: row._id, kind: row.kind, text: row.text, place: row.place ?? null, status: row.status ?? null, at: row.at ?? null, startsAt: row.startsAt ?? null })),
          }
        : null,
    };
  },
});

const COUNTED = 1000;

/** What still waits for a person across all clients, the ones that matter most first. */
export async function waitingFindings(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  const rows = await ctx.db.query("importedFindings").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "suggested")).order("desc").take(COUNTED);
  const counts = ORDER.map((kind) => ({ kind, label: FINDING_WORDS[kind], count: rows.filter((row) => row.kind === kind).length })).filter((row) => row.count > 0);
  return { rows: rows.sort((a, b) => rank(a.kind) - rank(b.kind) || a.createdAt - b.createdAt), counts, more: rows.length === COUNTED };
}

export const review = managerQuery({
  args: { kind: v.optional(literals(FINDING_KINDS)) },
  handler: async (ctx, args) => {
    const waiting = await waitingFindings(ctx, ctx.companyId);
    const rows = [];
    for (const row of waiting.rows.filter((one) => !args.kind || one.kind === args.kind).slice(0, 50)) {
      const customer = await ctx.db.get(row.customerId);
      if (customer) rows.push({ ...view(row), customerId: customer._id, customerName: customer.name });
    }
    return { total: waiting.rows.length, more: waiting.more, counts: waiting.counts, rows };
  },
});

/** A person's decision on one or several. `says` corrects a single one, and keeps what was first read beside it. */
export const decide = managerMutation({
  args: { ids: v.array(v.id("importedFindings")), state: literals(FINDING_STATES), says: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.ids.length || args.ids.length > 50) throw userError("Choose between 1 and 50 at a time.");
    const correction = args.says?.trim();
    if (correction !== undefined && (args.ids.length !== 1 || args.state !== "confirmed")) throw userError("Correct one at a time.");
    if (correction !== undefined && (!correction || correction.length > 200)) throw userError("Write the correction in up to 200 characters.");
    const rows: Doc<"importedFindings">[] = [];
    for (const id of args.ids) rows.push(await owned(ctx, id));
    // Each of these can cost a client or money, so each is looked at by itself.
    if (args.state === "confirmed" && rows.length > 1 && rows.some((row) => row.kind === "do_not_contact" || row.kind === "commitment")) throw userError("Confirm a promise, or a client who may not want contact, one at a time.");
    const now = Date.now();
    let held = 0;
    for (const row of rows) {
      if (row.state === args.state && !correction) continue;
      const corrected = correction !== undefined && correction !== row.says;
      await ctx.db.patch(row._id, {
        state: args.state,
        ...(args.state === "suggested" ? { decidedBy: undefined, decidedAt: undefined, ...(row.read !== undefined ? { says: row.read, read: undefined } : {}) } : { decidedBy: ctx.member._id, decidedAt: now }),
        ...(corrected ? { says: correction, read: row.read ?? row.says } : {}),
      });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "imported_finding.decided", actor: byMember(ctx), subject: { table: "importedFindings", id: row._id }, data: { kind: row.kind, state: args.state, corrected } });
      const customer = row.kind === "do_not_contact" && args.state === "confirmed" ? await ctx.db.get(row.customerId) : null;
      if (customer && !customer.conversationHeld) {
        await ctx.db.patch(customer._id, { conversationHeld: { by: ctx.member._id, since: now } });
        await stopFollowUps(ctx, ctx.companyId, customer._id, "taken_over", byMember(ctx));
        held += 1;
      }
    }
    return { decided: rows.length, held };
  },
});
