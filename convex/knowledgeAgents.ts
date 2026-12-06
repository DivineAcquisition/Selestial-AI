/**
 * Company Knowledge for agents whose work is prepared in an action (Recruiter, Marketing, Dispatch). The same
 * `agentConsult` the mutation-based agents call: permissions, scope, the usage record and gaps are decided there.
 * Internal only; nothing here is reachable from a browser.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { literals } from "./lib/statuses";
import { agentConsult, noteGap, workContext } from "./lib/knowledge/use";

const AGENTS = ["sales", "recruiter", "dispatch", "retention", "quality", "customer-care", "marketing"] as const;

export const consult = internalMutation({
  args: {
    companyId: v.id("companies"),
    agent: literals(AGENTS),
    audience: v.union(v.literal("external"), v.literal("team"), v.literal("managers")),
    query: v.string(),
    purpose: v.string(),
    record: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    customerId: v.optional(v.id("customers")),
    propertyId: v.optional(v.id("properties")),
    jobId: v.optional(v.id("jobs")),
    serviceKeys: v.optional(v.array(v.string())),
    area: v.optional(v.string()),
    blocking: v.optional(v.boolean()),
    recordGap: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return { block: "", missing: true, cited: 0, approvedText: "" };
    const context = await workContext(ctx, args.companyId, { customerId: args.customerId, propertyId: args.propertyId, jobId: args.jobId, serviceKeys: args.serviceKeys, area: args.area });
    const found = await agentConsult(ctx, { companyId: args.companyId, agent: args.agent, audience: args.audience, query: args.query.slice(0, 2000), context, purpose: args.purpose, record: args.record, blocking: args.blocking, recordGap: args.recordGap });
    return {
      block: found.block,
      missing: found.missing,
      cited: found.passages.length,
      /** The approved words themselves, for output checks that allow only facts the company approved. */
      approvedText: [...found.passages.map((p) => p.text), ...found.playbook.map((f) => f.text)].join("\n"),
    };
  },
});

/** A question an agent was asked and could not answer from approved knowledge: a gap for Owners and Managers. */
export const gap = internalMutation({
  args: { companyId: v.id("companies"), agent: literals(AGENTS), question: v.string(), record: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })), blocking: v.boolean() },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) return null;
    await noteGap(ctx, { companyId: args.companyId, reader: { kind: "agent", agent: args.agent, audience: "external" }, question: args.question.slice(0, 2000), record: args.record, blocking: args.blocking });
    return null;
  },
});
