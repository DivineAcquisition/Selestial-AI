/**
 * The switches around the runtime: the per-agent rollout flag, the company kill switch, the global kill switch,
 * and today's usage against the owner's daily caps.
 *
 * Global kill switch: the deployment setting AGENT_RUNTIME_PAUSED=1 stops every runtime action on the deployment
 * at its next step. Prospector's runtime is hidden: it runs only when the agent is released or the deployment sets
 * AGENT_RUNTIME_PROSPECTOR=on, and no customer screen offers it either way.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { agentReleased } from "../../lib/billing/catalog";
import { AGENTS, type Agent } from "../../lib/statuses";

type Ctx = QueryCtx | MutationCtx;

export function globallyPaused(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.AGENT_RUNTIME_PAUSED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

/** Whether this agent's runtime may exist at all on this deployment. */
export function runtimeOffered(agent: Agent, env: Record<string, string | undefined> = process.env): boolean {
  if (agent !== "prospector") return true;
  return agentReleased("prospector") || env.AGENT_RUNTIME_PROSPECTOR?.trim().toLowerCase() === "on";
}

export async function settingsOf(ctx: Ctx, companyId: Id<"companies">, agent: Agent): Promise<Doc<"agentRuntimeSettings"> | null> {
  return ctx.db
    .query("agentRuntimeSettings")
    .withIndex("by_company_agent", (q) => q.eq("companyId", companyId).eq("agent", agent))
    .unique();
}

/**
 * Whether the runtime may work for this agent now.
 *
 * Work a person asks for (agent chat, a Company Chat hand-off, and the asks and follow-ups that come from it) is on
 * without being switched on: every agent works for the people who ask it (the Owner's decision of December 11, 2026).
 * It stops once the Owner switches the agent off (agentRuntimeSettings.switchedOff), and for pausing the agent
 * (company.pausedAgents), the company's or Selestial's kill switch, the plan, and the daily limit (stopReason).
 *
 * Work nobody asked for (an event or a schedule) is on by default too (the same decision), unless Selestial sets
 * AGENT_EVENTS_DEFAULT=off, when only an agent the Owner switched on takes it. The runtime then takes over only the
 * actions its tools carry out, and only while it can work (takeover.ts); the older workflows do the rest.
 */
export async function runtimeEnabled(ctx: Ctx, companyId: Id<"companies">, agent: Agent, forPerson = false): Promise<boolean> {
  if (!runtimeOffered(agent)) return false;
  const settings = await settingsOf(ctx, companyId, agent);
  if (settings?.switchedOff === true) return false;
  if (forPerson || settings?.enabled === true) return true;
  return eventsOnByDefault();
}

/** Whether events and schedules go to the runtime by default. On, unless Selestial sets AGENT_EVENTS_DEFAULT=off. */
export function eventsOnByDefault(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENT_EVENTS_DEFAULT?.trim().toLowerCase() !== "off";
}

/** Whether a run is a person's request, or comes from one (asked of another agent, or a follow-up). */
export const forPerson = (run: Pick<Doc<"agentRuns">, "requestedBy">): boolean => run.requestedBy !== undefined;

export async function companyKilled(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  const row = await ctx.db
    .query("agentRuntimeCompany")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
  return row?.killed === true;
}

/**
 * Whether every agent's work is stopped for this company: Selestial's global stop (AGENT_RUNTIME_PAUSED) or the Owner's
 * "Stop all agents". It covers the runtime and the older automatic workflows alike (lib/authority.ts), and the last check
 * before any agent's message is sent (lib/messaging/policy.ts). Records, inbound messages, suppressions and a person's
 * own work are not stopped.
 */
export async function agentsStopped(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  return globallyPaused() || (await companyKilled(ctx, companyId));
}

/**
 * Selestial's own ceiling on model spend for agent work: $20 a day per company, across every agent (the owner's
 * decision, December 10, 2026). Runs that stop early cost model time but no credits, and each Owner's per-agent
 * budget is optional, so this keeps any one company's spend bounded. The Owner's budgets still apply under it.
 */
export const COMPANY_DAILY_CAP_MICROS = 20_000_000;

/** What the company's agents have spent on models today (UTC day), in millionths of a dollar. */
export async function companySpentToday(ctx: Ctx, companyId: Id<"companies">, now: number = Date.now()): Promise<number> {
  let total = 0;
  for (const agent of AGENTS) total += (await usageToday(ctx, companyId, agent, now))?.costMicros ?? 0;
  return total;
}

/** Why no runtime action may happen for this agent right now, or null. */
export async function stopReason(ctx: Ctx, company: Doc<"companies">, agent: Agent, person = false): Promise<string | null> {
  if (globallyPaused()) return "All agent actions are paused by Selestial.";
  if (await companyKilled(ctx, company._id)) return "All agent actions are paused for this company.";
  if (company.pausedAgents.includes(agent)) return "This agent is paused.";
  if (!(await runtimeEnabled(ctx, company._id, agent, person))) return "The agent runtime is off for this agent.";
  if ((await companySpentToday(ctx, company._id)) >= COMPANY_DAILY_CAP_MICROS) return "Today's limit for agent work is reached. The agents pick up again tomorrow.";
  return null;
}

export function dayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export async function usageToday(ctx: Ctx, companyId: Id<"companies">, agent: Agent, now: number): Promise<Doc<"agentDailyUsage"> | null> {
  return ctx.db
    .query("agentDailyUsage")
    .withIndex("by_company_agent_day", (q) => q.eq("companyId", companyId).eq("agent", agent).eq("day", dayOf(now)))
    .unique();
}

export async function bumpUsage(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, now: number, add: Partial<Record<"costMicros" | "sends" | "borrowedSends" | "runs" | "proposed" | "executed", number>>): Promise<void> {
  const row = await usageToday(ctx, companyId, agent, now);
  if (!row) {
    await ctx.db.insert("agentDailyUsage", { companyId, agent, day: dayOf(now), costMicros: add.costMicros ?? 0, sends: add.sends ?? 0, ...(add.borrowedSends ? { borrowedSends: add.borrowedSends } : {}), runs: add.runs ?? 0, proposed: add.proposed ?? 0, executed: add.executed ?? 0 });
    return;
  }
  await ctx.db.patch(row._id, {
    costMicros: row.costMicros + (add.costMicros ?? 0),
    sends: row.sends + (add.sends ?? 0),
    ...(add.borrowedSends ? { borrowedSends: (row.borrowedSends ?? 0) + add.borrowedSends } : {}),
    runs: row.runs + (add.runs ?? 0),
    proposed: row.proposed + (add.proposed ?? 0),
    executed: row.executed + (add.executed ?? 0),
  });
}
