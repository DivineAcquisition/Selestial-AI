/**
 * Copied into convex/ as `collabStress.ts` on the throwaway backend only (../collaboration.mjs, which also points its imports
 * there), never deployed with the product. What the product has no screen for: a plan without a purchase, a texting number without a registration, the
 * staff switch, and reading rows back to check them.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery } from "../../../convex/_generated/server";
import { tokenFor } from "../../../convex/lib/dispatch/links";
import { environment } from "../../../convex/lib/environment";
import { raiseSignal } from "../../../convex/lib/retention/signals";
import { agentValidator } from "../../../convex/lib/statuses";

function throwaway() {
  if (environment() === "production") throw new Error("Synthetic data is never written to production.");
}

export const prepare = internalMutation({
  args: { companyId: v.id("companies"), smsNumber: v.string(), agents: v.array(agentValidator), workflows: v.boolean() },
  handler: async (ctx, args) => {
    throwaway();
    const now = Date.now();
    const { companyId } = args;
    await ctx.db.patch(companyId, { plan: "expand" });
    const messaging = { senderName: "Stress Cleaning", smsNumber: args.smsNumber, registration: { status: "approved" as const, updatedAt: now, updatedBy: "staff" as const }, quietHours: { start: "21:00", end: "08:00", appliesToOperational: false }, frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 } };
    const profile = await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
    if (profile) await ctx.db.patch(profile._id, { messaging, updatedAt: now });
    else await ctx.db.insert("complianceProfiles", { companyId, identity: {}, messaging, updatedAt: now });
    for (const agent of args.agents) await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: now });
    if (args.workflows) {
      const staffId = await ctx.db.insert("staff", { email: "stress-staff@example.com", name: "Stress staff", role: "admin", status: "active", addedAt: now, addedBy: "console" });
      await ctx.db.patch(companyId, { workflows: { enabled: true, changedAt: now, changedBy: staffId } });
    }
    return null;
  },
});

export const away = internalMutation({
  args: { companyId: v.id("companies"), cleanerId: v.id("cleaners"), dates: v.array(v.string()) },
  handler: async (ctx, args) => {
    throwaway();
    for (const date of args.dates) await ctx.db.insert("availabilityExceptions", { companyId: args.companyId, cleanerId: args.cleanerId, date, kind: "unavailable", by: { kind: "system" }, createdAt: Date.now() } as never);
    return null;
  },
});

/** Retention notices something about a client, as its own reading of the records does. */
export const signal = internalMutation({
  args: { companyId: v.id("companies"), customerId: v.id("customers") },
  handler: async (ctx, args) => {
    throwaway();
    await raiseSignal(ctx, { companyId: args.companyId, kind: "plan_missing_visit", key: `stress:${args.customerId}`, basis: "fact", customerId: args.customerId, segment: "residential_recurring", what: "Their weekly plan has no visit booked.", source: { table: "customers", id: args.customerId, label: "A client" }, occurredAt: Date.now(), suggestedAction: "Check in." });
    return null;
  },
});

/** One page of a table, with only the named fields. */
export const page = internalQuery({
  args: { table: v.string(), fields: v.array(v.string()), cursor: v.union(v.string(), v.null()), size: v.number() },
  handler: async (ctx, args) => {
    const out = await ctx.db.query(args.table as "tasks").paginate({ cursor: args.cursor, numItems: args.size });
    return { rows: out.page.map((row) => Object.fromEntries(["_id", "_creationTime", "companyId", ...args.fields].map((key) => [key, (row as Record<string, unknown>)[key] ?? null]))), cursor: out.isDone ? null : out.continueCursor };
  },
});

/** One page of the background jobs, the newest first, with the failed ones of it. Each counts as more than one read, so a long run takes several pages. */
export const pendingJobs = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const out = await ctx.db.system.query("_scheduled_functions").order("desc").paginate({ cursor: args.cursor, numItems: 1000 });
    return { failed: out.page.filter((row) => row.state.kind === "failed").map((row) => ({ name: row.name, state: row.state })), cursor: out.isDone ? null : out.continueCursor };
  },
});

/** Conversations already ended, for reading times at the size of a company that has used this for a year. */
export const history = internalMutation({
  args: { companyId: v.id("companies"), customerIds: v.array(v.id("customers")), from: v.number(), count: v.number() },
  handler: async (ctx, args) => {
    throwaway();
    const now = Date.now();
    for (let i = args.from; i < args.from + args.count; i++) {
      const at = now - i * 40 * 60_000;
      const customerId = args.customerIds[i % args.customerIds.length];
      const waits = i % 40 === 0;
      const conversationId = await ctx.db.insert("agentConversations", {
        companyId: args.companyId,
        subject: `Synthetic question ${i}: can we cover this week?`,
        origin: { kind: "event" },
        audience: "managers",
        participants: i % 2 ? ["dispatch", "recruiter"] : ["sales", "dispatch"],
        restrictions: [],
        status: waits ? "needs_you" : "resolved",
        holder: waits ? { kind: "person" } : { kind: "nobody" },
        used: { runs: 3, requests: 1, costMicros: 20_000 },
        limits: { runs: 16, requests: 10, costMicros: 3_000_000 },
        nextSeq: 3,
        preview: "Yes, two cleaners are free.",
        key: `history:${i}`,
        lastAt: at,
        createdAt: at,
        ...(waits ? {} : { closedAt: at, outcome: "Covered." }),
      });
      await ctx.db.insert("agentConversationLinks", { companyId: args.companyId, conversationId, key: `customers:${customerId}`, lastAt: at });
      for (const seq of [1, 2]) await ctx.db.insert("agentConversationMessages", { companyId: args.companyId, conversationId, seq, kind: seq === 1 ? "question" : "answer", from: { kind: "agent", agent: seq === 1 ? "sales" : "dispatch" }, text: seq === 1 ? "Can we cover this week?" : "Yes, two cleaners are free.", key: `h${i}:${seq}`, at });
    }
    return null;
  },
});

/** Managers of the company, as their accepted invitations would leave them. */
export const office = internalMutation({
  args: { companyId: v.id("companies"), issuer: v.string(), subjects: v.array(v.string()) },
  handler: async (ctx, args) => {
    throwaway();
    for (const userId of args.subjects) await ctx.db.insert("members", { companyId: args.companyId, userId, userIssuer: args.issuer, email: `${userId}@example.com`, name: userId, role: "manager", status: "active", createdAt: Date.now() });
    return null;
  },
});

/** The links cleaners were texted for a company's open offers. The texting service here is a stand-in with no phones. */
export const offerLinks = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const links = await ctx.db.query("actionLinks").filter((q) => q.and(q.eq(q.field("companyId"), args.companyId), q.eq(q.field("purpose"), "offer"))).collect();
    return Promise.all(links.map(async (link) => ({ assignmentId: link.assignmentId, cleanerId: link.cleanerId, token: await tokenFor(link) })));
  },
});
