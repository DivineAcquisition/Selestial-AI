/**
 * The person behind a run, checked again at the moment anything is done for them.
 *
 * A run a person asked for (agentRuns.requestedBy) acts on their request: their chat, a Selestial AI hand-off for
 * them, and the asks, follow-ups (up to 30 days later) and repeating tasks (up to a year) that come from it. If that
 * person is removed from the company, or no longer has access to the agent's work, nothing more is done for them:
 * not a read, not a draft, not a message, even where the Owner's levels would let the agent act. The Owner, or
 * someone who still has access, asks again if the work is still wanted.
 *
 * Checked by the gate before every tool call (gate.ts), before every model turn (loop.ts checkpoint), before an
 * approved proposal is carried out (approvals.ts), and before a repeating task starts a run (routines.ts).
 * Runs nobody asked for (events, schedules) have no person and are not affected.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { memberMayChange, type Area } from "../../lib/areas";
import { roleOf } from "../../lib/roles";
import type { Agent } from "../../lib/statuses";

/** The area an agent's work is in (lib/areas.ts). An agent not listed is Operations, open to every manager. */
export const AGENT_AREAS: Partial<Record<Agent, Area>> = { recruiter: "recruiting" };

export const PERSON_GONE = "The person who asked for this work no longer has access to the company, so nothing more is done for them.";
export const PERSON_NO_ACCESS = "The person who asked for this work no longer has access to this agent's work, so nothing more is done for them.";

/**
 * Why nothing may be done for the person behind this run now, or null. `agents` are the agents whose work the step
 * is: the run's own, and the one a tool was used from (use_agent_tool).
 */
export async function personStopReason(ctx: QueryCtx | MutationCtx, run: Pick<Doc<"agentRuns">, "companyId" | "requestedBy">, agents: readonly Agent[]): Promise<string | null> {
  if (!run.requestedBy) return null;
  const member = await ctx.db.get(run.requestedBy.memberId);
  // "support" is the company's Selestial Support member: it never asks an agent for work, and a support session's
  // work never outlives the session.
  if (!member || member.companyId !== run.companyId || member.status !== "active") return PERSON_GONE;
  const role = roleOf(member.role);
  for (const agent of agents) if (!memberMayChange(member, role, AGENT_AREAS[agent])) return PERSON_NO_ACCESS;
  return null;
}
