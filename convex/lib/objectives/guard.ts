/**
 * The last controllable point for objective-owned work. A run an objective started carries `objective` (its id, the
 * revision and the work token). Before every tool call, every approval carried out and every model turn, the
 * runtime asks this: if the objective was paused, cancelled, completed or revised since, or objectives are
 * switched off, the run stops there. Runs nobody started for an objective are never affected.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { objectivesStopped } from "./engine";

export async function objectiveStop(ctx: QueryCtx | MutationCtx, run: Pick<Doc<"agentRuns">, "objective" | "companyId">): Promise<string | null> {
  if (!run.objective) return null;
  const objective = await ctx.db.get(run.objective.id);
  if (!objective || objective.companyId !== run.companyId) return "The objective this work was for no longer exists.";
  const company = await ctx.db.get(run.companyId);
  const stopped = company ? objectivesStopped(company) : null;
  if (stopped) return stopped;
  if (objective.lifecycle === "paused") return "The objective this work is for is paused.";
  if (objective.lifecycle !== "active") return `The objective this work was for has ${objective.lifecycle === "cancelled" ? "been cancelled" : "ended"}.`;
  if (objective.workToken !== run.objective.token) return "The objective's plan changed since this work started, so it stopped. The next check starts work under the current plan.";
  return null;
}
