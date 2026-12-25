/**
 * The presenter demo's Prospector scenario helpers (convex/lib/presenter/scenarios/prospector.ts). Internal only, and
 * each refuses anything but a ready presenter run's own company on the demo backend.
 *
 * Connecting a Gmail mailbox needs Google's consent screen, which the demo cannot reach. So the scenario records the
 * one thing that has no function on the demo: a simulated outreach mailbox on a fictional `.example` address, with no
 * credentials. Sending through it goes to the demo outbox (convex/prospectorSend.ts simulateSend), never to Google.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { presenterEnvironment } from "./lib/presenter/identity";

export const DEMO_OUTREACH = "outreach@juniper-cleaning.example";

async function ownRun(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, runId: Id<"presenterRuns">) {
  if (presenterEnvironment().state !== "demo") throw new Error("Only on the presenter demo.");
  const run = await ctx.db.get(runId);
  if (!run || run.status !== "ready" || run.companyId !== companyId) throw new Error("Only for a ready presenter run's own company.");
  return run;
}

export const connectMailbox = internalMutation({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns") },
  handler: async (ctx, args): Promise<{ connectionId: Id<"mailboxConnections">; created: boolean }> => {
    const run = await ownRun(ctx, args.companyId, args.runId);
    const existing = (await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .collect()).find((row) => row.address === DEMO_OUTREACH);
    if (existing) return { connectionId: existing._id, created: false };
    const owner = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", args.companyId).eq("userId", run.presenter))
      .first();
    if (!owner) throw new Error("The run's Owner is missing.");
    const connectionId = await ctx.db.insert("mailboxConnections", { companyId: args.companyId, provider: "gmail", address: DEMO_OUTREACH, sources: [], processFrom: Date.now(), status: "connected", failures: 0, canSend: true, purposes: ["outreach"], createdBy: owner._id, createdAt: Date.now() });
    return { connectionId, created: true };
  },
});

/** Where Prospector's work for the demo company stands, read from its own records. */
export const state = internalQuery({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns") },
  handler: async (ctx, args) => {
    await ownRun(ctx, args.companyId, args.runId);
    const orgs = await ctx.db.query("prospectorOrganizations").withIndex("by_company_updated", (q) => q.eq("companyId", args.companyId)).collect();
    const contacts = (await ctx.db.query("prospectorContacts").collect()).filter((row) => row.companyId === args.companyId);
    const sequences = (await ctx.db.query("prospectorSequences").collect()).filter((row) => row.companyId === args.companyId);
    const approvals = (await ctx.db.query("approvals").collect()).filter((row) => row.companyId === args.companyId && row.proposal?.kind === "prospector_outreach");
    const handed = orgs.find((row) => row.owner === "sales" && row.opportunityId);
    return {
      researched: orgs.filter((row) => row.stage !== "set_aside").length,
      verified: contacts.filter((row) => row.verification?.result === "valid").length,
      reviewPending: approvals.filter((row) => row.status === "pending").length,
      sent: sequences.reduce((sum, row) => sum + row.sent, 0),
      firstSent: sequences.filter((row) => row.sent > 0).map((row) => ({ replyKey: row.replyKey, organizationId: row.organizationId })),
      handedOff: handed ? { organizationId: handed._id, name: handed.name, opportunityId: handed.opportunityId! } : null,
    };
  },
});

/** Whether the Owner approved a Prospector first-email review for the demo company. Advance never approves it. */
export const reviewApproved = internalQuery({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns") },
  handler: async (ctx, args): Promise<boolean> => {
    await ownRun(ctx, args.companyId, args.runId);
    const approvals = (await ctx.db.query("approvals").collect()).filter((row) => row.companyId === args.companyId && row.proposal?.kind === "prospector_outreach");
    return approvals.some((row) => row.status === "approved");
  },
});

/** The person a thread was written to, and its first email's subject: what the scenario's simulated reply answers. */
export const contactOf = internalQuery({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns"), organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args): Promise<{ email: string; name: string; subject: string } | null> => {
    await ownRun(ctx, args.companyId, args.runId);
    const message = (await ctx.db.query("prospectorMessages").collect()).filter((row) => row.companyId === args.companyId && row.organizationId === args.organizationId).sort((a, b) => a.step - b.step)[0];
    if (!message) return null;
    const contact = await ctx.db.get(message.contactId);
    if (!contact?.email) return null;
    return { email: contact.email, name: contact.name ?? contact.email, subject: message.subject };
  },
});
