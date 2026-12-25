/** Reads what an agent may do with one action right now. Every agent tool asks this before it runs. */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { agentMayAct } from "./billing/access";
import { triageAllows } from "./clientCare/triage";
import { presenterEnvironment } from "./presenter/identity";
import { capabilityOf } from "./controls/capabilities";
import { actionDef, initialLevel, PERSON_ONLY, rank, type Level } from "./permissionCatalog";
import { runtimeTakes } from "../agents/runtime/takeover";
import { agentsStopped } from "../agents/runtime/settings";
import type { Agent } from "./statuses";

export type PausedBy = "run" | "stop";

/** `under` for work an agent's own run left undone (agents/runtime/unfinished.ts). The caller has checked no run is on it. */
export const UNFINISHED = { unfinished: true } as const;
export type Under = { revision: number } | typeof UNFINISHED | null;

export type Authority =
  | { kind: "person_only" }
  | { kind: "unknown" }
  /** In the catalog, but no execution path does it: nothing can turn it on (convex/lib/controls/capabilities.ts). */
  | { kind: "unavailable"; why: string }
  /**
   * Nothing goes out by this path now. Only without `by` did someone pause this agent. "stop": every agent is stopped.
   * "run": nothing is paused; the agent does this action in its own runs, so the older paths leave it alone.
   */
  | { kind: "paused"; by?: PausedBy }
  /** `expired`: a temporary level above Ask me first ran out, so this is Ask me first now. */
  | { kind: "level"; level: Level; perActionCents?: number; perDayCents?: number; expired?: true };

/**
 * While the agent runtime handles an action (convex/agents/runtime/takeover.ts: the actions its tools carry out, while
 * it can work), the older automatic paths stand down for that action, so nothing is handled twice: to them the agent
 * reads as paused, by its own run (`by: "run"`). Every other action stays with its workflow. The runtime's own calls carry its run (`run` on the
 * context), and a query only shows levels, so neither is affected.
 *
 * Work under a published workflow revision is the exception (`under`): the path that carries the revision out keeps the
 * action for that record, and the runtime's tools leave it alone (lib/workflows/ownership.ts). So is a visit or a
 * reminder no run is on any more (UNFINISHED).
 */
async function runtimeHandles(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, agent: string, action: string): Promise<boolean> {
  if (!("scheduler" in ctx) || "run" in ctx) return false;
  return runtimeTakes(ctx, companyId, agent as Agent, action);
}

/** Why nothing was done here, as a sentence. An agent is called paused only when someone paused it. */
export function pausedWords(name: string, by: PausedBy | undefined): string {
  if (by === "stop") return `All agents are stopped, so ${name} does nothing.`;
  if (by === "run") return `${name} does this in its own work now, so nothing was done here.`;
  return `${name} is paused, so it does nothing.`;
}

/** The same, short, for the authorization kept with an action. */
export function pausedLabel(name: string, by: PausedBy | undefined): string {
  return by === "stop" ? "all agents are stopped" : by === "run" ? `left to ${name}'s own work` : `${name} is paused`;
}

export async function authorityFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, action: string, now = Date.now(), under?: Under): Promise<Authority> {
  if (PERSON_ONLY.some((entry) => entry.key === action)) return { kind: "person_only" };
  const def = actionDef(action);
  // An action that is not in the catalog is never allowed. It is not treated as Off, which an owner could change.
  if (!def) return { kind: "unknown" };
  const capability = capabilityOf(action);
  if (!capability.implemented) return { kind: "unavailable", why: capability.unavailable ?? "This isn't something an agent can do." };
  const company = await ctx.db.get(companyId);
  if (!company) return { kind: "unknown" };
  if (company.pausedAgents.includes(def.agent)) return { kind: "paused" };
  // An emergency stop (the Owner's "Stop all agents", or Selestial's) holds every agent action, in the older workflows
  // as in the runtime: to an automatic path the agent reads as paused. A query only shows levels, so it is not affected.
  if ("scheduler" in ctx && (await agentsStopped(ctx, companyId))) return { kind: "paused", by: "stop" };
  if (!under && (await runtimeHandles(ctx, companyId, def.agent, action))) return { kind: "paused", by: "run" };
  // Not on the company's plan (or the plan ended): the agent records, a person acts (lib/billing/access.ts agentMayAct).
  const may = await agentMayAct(ctx, company, def.agent);
  // Launch's client inbox triage (lib/clientCare/triage.ts) may answer, acknowledge and hand off with Care's workflows,
  // though its plan doesn't include Care. Nothing else opens, and an unsafe presenter demo backend still takes no step.
  const triage = !may.ok && def.agent === "customer-care" && triageAllows(company, action) && presenterEnvironment().state !== "unsafe";
  if (!may.ok && !triage) return { kind: "unavailable", why: `${may.words} A person can still do this.` };
  const row = await ctx.db
    .query("permissions")
    .withIndex("by_company_action", (q) => q.eq("companyId", companyId).eq("action", action))
    .unique();
  if (!row) return { kind: "level", level: initialLevel(def) };
  // A temporary level is enforced here, for every caller, the moment it runs out.
  if (row.until !== undefined && now >= row.until && rank(row.level) > rank("propose")) return { kind: "level", level: "propose", perActionCents: row.perActionCents, perDayCents: row.perDayCents, expired: true };
  return { kind: "level", level: row.level, perActionCents: row.perActionCents, perDayCents: row.perDayCents };
}
