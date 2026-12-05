/**
 * Whether Marketing's work may run for a company, and whether its people may change Marketing's records.
 *
 * Two answers, kept apart like Quality's (lib/quality/runs.ts):
 *  - the workspace: campaigns, setup, content plans and launch records. Needs a plan that includes Marketing
 *    (Operate or Expand). Without one, everything stays readable and exportable; nothing new is added.
 *  - the agent: drafting, reading results and weekly reviews. Also stops while the company is suspended or the
 *    Owner paused Marketing. People can still edit, approve and record launches by hand while it is paused.
 */
import type { Doc } from "../../_generated/dataModel";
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
