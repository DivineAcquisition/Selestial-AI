/**
 * Helpers for tests/context/scale.mjs. Copied into a throwaway backend's code when it is deployed for that run, and never part
 * of the product: this file isn't in convex/, so no real deployment can have it.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery } from "../../convex/_generated/server";
import { clientBrief } from "../../convex/intelligence/clientContext";
import { UNKNOWN_CAPABILITIES } from "../../convex/lib/highlevel/schema";
import { readinessFor } from "../../convex/lib/highlevel/readiness";

/** A made-up company with HighLevel already turned on, and no way to reach it: there is no key and no credential. */
export const open = internalMutation({
  args: { name: v.string(), issuer: v.string(), subject: v.string(), readFrom: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const companyId = await ctx.db.insert("companies", { name: args.name, timezone: "America/Chicago", pausedAgents: [], createdAt: now });
    const memberId = await ctx.db.insert("members", { companyId, userId: args.subject, userIssuer: args.issuer, name: "Owner", email: "owner@example.com", role: "owner", status: "active", createdAt: now });
    const connectionId = await ctx.db.insert("highlevelConnections", {
      companyId, locationId: `LOC-${companyId}`, status: "connected",
      capabilities: UNKNOWN_CAPABILITIES,
      scopes: [], setup: { opportunities: true, appointments: true, history: "1_year", records: true, agents: ["sales", "customer-care"], activatedAt: now },
      connectedAt: now, connectedBy: memberId, readFrom: args.readFrom, failures: 0,
    });
    return { companyId, connectionId };
  },
});

/** The contacts of this page, for giving each their notes. */
export const contacts = internalQuery({
  args: { connectionId: v.id("highlevelConnections"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", args.connectionId)).paginate({ numItems: 1000, cursor: args.cursor });
    return { rows: page.page.map((row) => ({ id: row._id, contactId: row.contactId, state: row.state, customerId: row.customerId ?? null })), cursor: page.isDone ? null : page.continueCursor };
  },
});

/**
 * Every row counted and checked against who it was made for: the words of each carry the number of the person they belong to,
 * and so does that person's name. A row that reached anyone else is counted as wrong.
 */
export const audit = internalQuery({
  args: { companyId: v.id("companies"), table: v.union(v.literal("highlevelMessages"), v.literal("highlevelRecords"), v.literal("importedFindings"), v.literal("customers")), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await (ctx.db.query(args.table) as any).withIndex(args.table === "customers" ? "by_company_status" : args.table === "highlevelMessages" ? "by_company_contact" : args.table === "importedFindings" ? "by_company_state" : "by_company_customer", (q: any) => q.eq("companyId", args.companyId)).paginate({ numItems: 1000, cursor: args.cursor });
    const names = new Map<string, string | null>();
    let wrong = 0;
    let unfiled = 0;
    for (const row of page.page) {
      if (args.table === "customers") continue;
      if (!row.customerId) { unfiled += 1; continue; }
      if (!names.has(row.customerId)) names.set(row.customerId, (await ctx.db.get(row.customerId) as { name: string } | null)?.name ?? null);
      const whose = /#(\d+)/.exec(row.body ?? row.text ?? row.evidence ?? "")?.[1];
      if (names.get(row.customerId) !== `P${String(whose).padStart(6, "0")}`) wrong += 1;
    }
    return { count: page.page.length, wrong, unfiled, kinds: args.table === "importedFindings" ? page.page.map((row: { kind: string }) => row.kind) : [], cursor: page.isDone ? null : page.continueCursor };
  },
});

/** What an agent is given about one client before it answers, as it is given it. */
export const brief = internalQuery({
  args: { companyId: v.id("companies"), customerId: v.id("customers"), /** Changes nothing: it keeps the backend from answering from its cache. */ turn: v.number() },
  handler: async (ctx, args) => clientBrief(ctx, (await ctx.db.get(args.companyId))!, "customer-care", `customers:${args.customerId}`, Date.now()),
});

export const ready = internalQuery({
  args: { connectionId: v.id("highlevelConnections"), turn: v.number() },
  handler: async (ctx, args) => readinessFor(ctx, (await ctx.db.get(args.connectionId))!),
});

export const waiting = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => (await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", args.companyId).eq("state", "review")).take(2000)).length,
});
