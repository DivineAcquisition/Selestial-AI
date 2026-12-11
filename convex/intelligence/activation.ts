/**
 * Switching the agent runtime on when onboarding finishes (the Owner's decision of December 10, 2026), so a new
 * Owner never has to find a hidden switch afterwards. lib/events.ts calls `activateAfterOnboarding` when a company
 * enters its workspace from setup (`setup.workspace_entered`) and when Recruiter's own setup finishes
 * (`recruiter_onboarding.completed`).
 *
 * The rules, each checked here:
 *   - only companies created on or after ACTIVATION_FROM. Existing customers keep exactly what they have; their
 *     readiness card names the runtime as off, with a "Turn on" step, and nothing changes until the Owner presses it;
 *   - only agents the verified plan includes and that are released and offered: Recruiter-only stays Recruiter-only;
 *   - only agents whose own setup is finished (Recruiter: its onboarding);
 *   - never an agent the Owner paused, and never one with a runtime setting already stored, on or off: a choice the
 *     Owner made is never overwritten;
 *   - the permission levels are the ones the Owner confirmed during setup. Nothing here changes a permission.
 */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { runtimeOffered, settingsOf } from "../agents/runtime/settings";
import { agentVerdict } from "../lib/billing/access";
import { type Actor, recordEvent } from "../lib/events";
import { AGENTS, type Agent } from "../lib/statuses";

/** Companies created from this moment get the runtime on after onboarding. Earlier ones are existing customers. */
export const ACTIVATION_FROM = Date.UTC(2026, 11, 11, 0, 0);

/** The events that finish an onboarding. */
export const ACTIVATE_ON: ReadonlySet<string> = new Set(["setup.workspace_entered", "recruiter_onboarding.completed"]);

export async function activateAfterOnboarding(ctx: MutationCtx, companyId: Id<"companies">, actor: Actor): Promise<Agent[]> {
  const company = await ctx.db.get(companyId);
  if (!company || company._creationTime < ACTIVATION_FROM || company.deletedAt !== undefined) return [];
  const turnedOn: Agent[] = [];
  const now = Date.now();
  for (const agent of AGENTS) {
    if (!runtimeOffered(agent) || !agentVerdict(company, agent).ok) continue;
    if (company.pausedAgents.includes(agent)) continue;
    if (await settingsOf(ctx, companyId, agent)) continue;
    if (agent === "recruiter") {
      // Read directly: lib/events.ts imports this file, so it can't import the onboarding module's schema in turn.
      const onboarding = await ctx.db
        .query("recruiterOnboardings")
        .withIndex("by_company", (q) => q.eq("companyId", companyId))
        .first();
      if (onboarding && onboarding.status !== "complete") continue;
    }
    await ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: now, ...(actor.kind === "member" ? { updatedBy: actor.memberId } : {}) });
    await recordEvent(ctx, { companyId, type: "agent_runtime.settings_changed", actor, subject: { table: "companies", id: companyId }, data: { agent, enabled: true, via: "onboarding" } });
    turnedOn.push(agent);
  }
  return turnedOn;
}
