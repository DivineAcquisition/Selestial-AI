/**
 * What an agent's work came to (convex/intelligence/outcomes.ts): each tracked action, the evidence it happened, and
 * whether what it was for came about. Owners and Managers. Words come from the rows, so the screen and any report
 * say the same thing; a booking after outreach is shown as associated, never as caused.
 */
import { v } from "convex/values";

import { managerQuery } from "./lib/builders";
import { agentValidator } from "./lib/statuses";
import { OPEN_STATES, WORKFLOWS } from "./intelligence/outcomes";

const LIMIT = 30;

/** The latest outcome records, newest first: one agent's, or the company's. */
export const recent = managerQuery({
  args: { agent: v.optional(agentValidator), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const take = Math.min(Math.max(1, Math.floor(args.limit ?? 10)), LIMIT);
    const rows = args.agent
      ? await ctx.db
          .query("outcomeRecords")
          .withIndex("by_company_agent_updated", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent!))
          .order("desc")
          .take(take)
      : await ctx.db
          .query("outcomeRecords")
          .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(take);
    return rows.map((row) => ({
      id: row._id,
      workflow: row.workflow,
      label: WORKFLOWS[row.workflow].label,
      agent: row.agent,
      state: row.state,
      open: OPEN_STATES.has(row.state),
      summary: row.summary,
      attempts: row.attempts,
      actionAt: row.action.at,
      outcome: row.outcome ? { kind: row.outcome.kind, at: row.outcome.at, attribution: row.outcome.attribution } : null,
      windowEndsAt: row.windowEndsAt,
      evidence: { action: WORKFLOWS[row.workflow].action, outcome: WORKFLOWS[row.workflow].outcome },
      updatedAt: row.updatedAt,
    }));
  },
});
