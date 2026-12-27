/**
 * Whether Marketing's work may run for a company, and whether its people may change Marketing's records.
 *
 * Two answers, kept apart like Quality's (lib/quality/runs.ts):
 *  - the workspace: campaigns, setup, content plans and launch records. Needs a plan that includes Marketing
 *    (Operate or Expand). Without one, everything stays readable and exportable; nothing new is added.
 *  - the agent: drafting, reading results and weekly reviews. Also stops while the company is suspended or the
 *    Owner paused Marketing. People can still edit, approve and record launches by hand while it is paused.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { agentVerdict } from "../billing/access";
import { userError } from "../errors";

export type MarketingState = { ok: true } | { ok: false; code: "suspended" | "paused" | "plan" | "not_released"; reason: string };

export function workspaceState(company: Doc<"companies">): MarketingState {
  const verdict = agentVerdict(company, "marketing");
  if (!verdict.ok) return { ok: false, code: verdict.block === "not_released" ? "not_released" : "plan", reason: `${verdict.message} Your campaigns and plans stay readable and exportable.` };
  return { ok: true };
}

export function agentState(company: Doc<"companies">): MarketingState {
  if (company.suspendedAt || company.closingAt) return { ok: false, code: "suspended", reason: "The company's account is suspended, so Marketing does nothing until it is restored." };
  const workspace = workspaceState(company);
  if (!workspace.ok) return workspace;
  if (company.pausedAgents.includes("marketing")) return { ok: false, code: "paused", reason: "Marketing is paused. You can still edit, approve and record campaigns by hand." };
  return { ok: true };
}

/**
 * Whether work Marketing starts on its own (the Monday review, the six-hourly read, the first read after a launch is
 * recorded) may run: the Owner can switch each off in Agent permissions, and then the agent leaves it to the team.
 * What a person asks for on a screen ("Review now", "Read now") is that person's request and isn't gated here.
 */
export async function switchedOn(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, action: "marketing.review_results" | "marketing.read_results"): Promise<boolean> {
  const authority = await authorityFor(ctx, companyId, action);
  return authority.kind === "level" && authority.level !== "off";
}

/** Whether Launch ads is open on this deployment. Only the word "on" opens it (docs/marketing/04-launch.md, "Release switches"). */
export const launchesOpen = (env: Record<string, string | undefined> = process.env): boolean => env.AD_LAUNCHES?.trim().toLowerCase() === "on";

/** Launch ads for this company: the plan, and the switch. Pausing and stopping never ask this. */
export function launchState(company: Doc<"companies">): MarketingState {
  const workspace = workspaceState(company);
  if (!workspace.ok || launchesOpen()) return workspace;
  return { ok: false, code: "not_released", reason: "Launching ads from Selestial isn't open yet. Campaigns, approvals and launch packages work as before, and an ad that is on can still be paused or stopped." };
}
export function requireLaunches(company: Doc<"companies">): void {
  const state = launchState(company);
  if (!state.ok) throw userError(state.reason, state.code === "not_released" && workspaceState(company).ok ? "not_allowed" : "plan");
}

/** Refuses a change to Marketing's records when the plan doesn't include Marketing. */
export function requireWorkspace(company: Doc<"companies">): void {
  const state = workspaceState(company);
  if (!state.ok) throw userError(state.reason, "plan");
}

/** Refuses agent work: drafting or reading. */
export function requireAgent(company: Doc<"companies">): void {
  const state = agentState(company);
  if (!state.ok) throw userError(state.reason, state.code === "plan" || state.code === "not_released" ? "plan" : "not_allowed");
}
