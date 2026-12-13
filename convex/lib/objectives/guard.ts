/**
 * The objective's own stop, checked wherever the runtime already checks its stops (each step of a run, each tool
 * call, and an approved action just before it is carried out). A run started for an objective may act only while
 * that objective is active on the same revision a person started, objectives are on for the company and not
 * stopped, and the deployment hasn't paused them. Runs that don't work for an objective are untouched.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { mayWork } from "./lifecycle";

type Ctx = QueryCtx | MutationCtx;

/** Deployment switch: OBJECTIVES_PAUSED=1 stops objective-owned work and new starts, and nothing else. */
export function objectivesPaused(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.OBJECTIVES_PAUSED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

export async function objectiveSettings(ctx: Ctx, companyId: Doc<"companies">["_id"]) {
  return ctx.db
    .query("objectiveSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
}

/** Why objectives can't start or run for this company now, or null. */
export async function objectivesOff(ctx: Ctx, companyId: Doc<"companies">["_id"]): Promise<string | null> {
  if (objectivesPaused()) return "Objectives are paused by Selestial.";
  const settings = await objectiveSettings(ctx, companyId);
  // On for every company (owner decision D11, revised): only a row Selestial staff switched off turns it off.
  if (settings && !settings.enabled) return "Selestial has turned objectives off for this company.";
  if (settings?.stopped) return "Objective work is stopped for this company.";
  return null;
}

export async function objectiveStopReason(ctx: Ctx, run: Pick<Doc<"agentRuns">, "companyId" | "objective">): Promise<string | null> {
  if (!run.objective) return null;
  const off = await objectivesOff(ctx, run.companyId);
  if (off) return off;
  const objective = await ctx.db.get(run.objective.objectiveId);
  if (!objective || objective.companyId !== run.companyId) return "The objective this work was for no longer exists.";
  if (!mayWork(objective, run.objective.revision)) {
    if (objective.state === "paused") return "The objective this work is for is paused.";
    if (objective.state === "closed") return "The objective this work was for has ended.";
    return "The objective's plan changed since this work started.";
  }
  return null;
}
