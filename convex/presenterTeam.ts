/**
 * The presenter demo's team-objective scenario helper (convex/lib/presenter/scenarios/team.ts). Reads only: where one
 * objective of a ready presenter run's own company stands, from the objective's own records.
 */
import { v } from "convex/values";

import { internalQuery } from "./_generated/server";
import { presenterEnvironment } from "./lib/presenter/identity";

export const objectiveState = internalQuery({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns"), objectiveId: v.id("objectives") },
  handler: async (ctx, args) => {
    if (presenterEnvironment().state !== "demo") throw new Error("Only on the presenter demo.");
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "ready" || run.companyId !== args.companyId) throw new Error("Only for a ready presenter run's own company.");
    const objective = await ctx.db.get(args.objectiveId);
    if (!objective || objective.companyId !== args.companyId) return null;
    const steps = await ctx.db
      .query("objectiveStepStates")
      .withIndex("by_objective_revision_key", (q) => q.eq("objectiveId", objective._id).eq("revision", objective.revision))
      .collect();
    const runs = (await ctx.db.query("agentRuns").withIndex("by_company_created", (q) => q.eq("companyId", args.companyId)).order("desc").take(500)).filter((row) => row.objective?.objectiveId === objective._id);
    return {
      state: objective.state,
      revision: objective.revision,
      actual: objective.actual,
      steps: Object.fromEntries(steps.map((row) => [row.key, { state: row.state, why: row.why }])),
      agents: [...new Set(runs.map((row) => row.agent))].sort(),
    };
  },
});
