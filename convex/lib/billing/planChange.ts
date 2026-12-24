/**
 * What a move to a cheaper plan changes for this company, screen by screen, before the Owner confirms it (the plan-access
 * brief: "say what will be lost"). Read only. The same rules that apply after the change decide each line here:
 * lib/billing/catalog.ts for agents and features, lib/subscriptions/limits.ts for team and objective limits. Nothing is
 * removed or set inactive by a downgrade: started work finishes, records stay readable and exportable, and what is over a
 * limit only stops new additions.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { AGENT_CATALOG, isFullPlan, lostAgentsOnChange, lostOnChange, type PlanId } from "./catalog";
import { verifiedPlan } from "./access";
import { limitStateOf, usageOf } from "../subscriptions/limits";
import { isCorePlan, LIMITED_RESOURCES, OBJECTIVES, RESOURCE_WORDS, type LimitedResource } from "../subscriptions/plans";
import { PLAN_NAMES } from "../subscriptions/names";

/** Task states that are still work: an agent left out of the plan doesn't take them further. */
const OPEN_TASK_STATES = ["open", "waiting", "needs_decision"] as const;
/** Counted up to this many; more reads as "100 or more". */
const CAP = 100;

export type PlanChangeEffects = {
  from: PlanId;
  to: PlanId;
  /** Recruiter alone keeps the full platform's records to read and export, and nothing adds to them (lib/builders.ts fullPlan). */
  readOnlyRecords: boolean;
  agents: { agent: string; name: string; openTasks: number; capped: boolean }[];
  features: string[];
  limits: { resource: LimitedResource; label: string; used: number; limit: number; over: number }[];
  objectives: { running: number; limit: number; over: number } | null;
};

export async function planChangeEffects(ctx: QueryCtx, company: Doc<"companies">, to: PlanId): Promise<PlanChangeEffects | null> {
  const from = verifiedPlan(company);
  if (!from || from === to) return null;
  const bonuses = company.agentBonuses ?? [];

  const agents = [];
  for (const agent of lostAgentsOnChange(from, to, bonuses)) {
    let openTasks = 0;
    for (const status of OPEN_TASK_STATES) {
      if (openTasks >= CAP) break;
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_company_agent_status", (q) => q.eq("companyId", company._id).eq("agent", agent).eq("status", status))
        .take(CAP - openTasks + 1);
      openTasks += rows.length;
    }
    agents.push({ agent, name: AGENT_CATALOG[agent].name, openTasks: Math.min(openTasks, CAP), capped: openTasks > CAP });
  }

  // Limits as they would stand on the new plan: the same in-force date and exemptions as today.
  const state = await limitStateOf(ctx, company, to);
  const limits: PlanChangeEffects["limits"] = [];
  let objectives: PlanChangeEffects["objectives"] = null;
  if (state.limits) {
    const usage = await usageOf(ctx, company._id);
    for (const resource of LIMITED_RESOURCES) {
      const limit = state.limits[resource];
      const used = usage[resource];
      limits.push({ resource, label: used === 1 ? RESOURCE_WORDS[resource].one : RESOURCE_WORDS[resource].many, used, limit, over: Math.max(0, used - limit) });
    }
    if (isCorePlan(to)) {
      const limit = OBJECTIVES.limits[to];
      const running = (
        await ctx.db
          .query("objectives")
          .withIndex("by_company_state_updated", (q) => q.eq("companyId", company._id).eq("state", "active"))
          .take(CAP)
      ).length;
      objectives = { running, limit, over: Math.max(0, running - limit) };
    }
  }

  return { from, to, readOnlyRecords: isFullPlan(from) && !isFullPlan(to), agents, features: lostOnChange(from, to, bonuses).features, limits, objectives };
}

/** The sentences the confirmation shows, from the effects alone. */
export function planChangeWords(effects: PlanChangeEffects): string[] {
  const to = PLAN_NAMES[effects.to];
  const lines: string[] = [];
  if (effects.readOnlyRecords) lines.push(`${to} is for hiring only. Your clients, jobs, bookings, invoices and services stay here to view and export, but you can't add or change them until you move back up.`);
  for (const row of effects.agents) {
    const work = row.openTasks === 0 ? "It has no open work." : `Its ${row.capped ? `${row.openTasks} or more` : row.openTasks} open ${row.openTasks === 1 ? "task stays" : "tasks stay"} where ${row.openTasks === 1 ? "it is" : "they are"} for a person to finish.`;
    lines.push(`${row.name} isn't part of ${to}: it stops taking on new work. ${work} Its records stay readable and exportable.`);
  }
  if (effects.features.length) lines.push(`${effects.features.join(", ")} ${effects.features.length === 1 ? "isn't" : "aren't"} part of ${to}.`);
  for (const row of effects.limits) {
    if (row.over > 0) lines.push(`You have ${row.used} ${row.label}; ${to} allows ${row.limit}. Nobody is removed or set inactive, but you can't add more until you're under ${row.limit}.`);
  }
  if (effects.objectives && effects.objectives.over > 0) lines.push(`${effects.objectives.running} objectives are running; ${to} allows ${effects.objectives.limit}. They keep running, but none can start or resume until fewer than ${effects.objectives.limit} are running.`);
  return lines;
}
