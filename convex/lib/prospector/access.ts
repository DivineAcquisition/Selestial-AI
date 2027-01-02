/**
 * Whether Prospector may work for a company, kept in three answers like Marketing's (lib/marketing/access.ts):
 *
 *  - the workspace: accounts, lists and strategy. Needs a plan that includes Prospector (Operate, existing Expand).
 *    Without one, everything stays readable; nothing new is researched or sent.
 *  - the agent: research, contact finding, drafting and reading replies. Also stops while the company is suspended,
 *    while Prospector is paused, and until the Owner confirmed Prospector's own onboarding.
 *  - new outreach: first emails only. Paused separately ("pause new outreach this week"); replies, the handoff to
 *    Sales and research continue while it is.
 */
import type { Doc } from "../../_generated/dataModel";
import { agentVerdict } from "../billing/access";
import { userError } from "../errors";
import { isStopped, STOP_WORDS } from "./release";

export type State = { ok: true } | { ok: false; code: "suspended" | "paused" | "plan" | "not_released" | "not_confirmed" | "outreach_paused" | "stopped"; reason: string };

export function workspaceState(company: Doc<"companies">): State {
  const verdict = agentVerdict(company, "prospector");
  if (!verdict.ok) return { ok: false, code: verdict.block === "not_released" ? "not_released" : "plan", reason: `${verdict.message} Your accounts and lists stay readable.` };
  return { ok: true };
}

export function agentState(company: Doc<"companies">, settings: Pick<Doc<"prospectorSettings">, "status"> | null): State {
  if (company.suspendedAt || company.closingAt) return { ok: false, code: "suspended", reason: "The company's account is suspended, so Prospector does nothing until it is restored." };
  const workspace = workspaceState(company);
  if (!workspace.ok) return workspace;
  if (company.pausedAgents.includes("prospector")) return { ok: false, code: "paused", reason: "Prospector is paused. Nothing is researched or sent until it is resumed; replies already in Sales stay with Sales." };
  if (!settings || settings.status !== "active") return { ok: false, code: "not_confirmed", reason: "Prospector starts once you confirm its strategy, permission to write and spending limit." };
  return { ok: true };
}

/**
 * Finding and checking businesses, and nothing after that: allowed by a full confirmation, or by the Owner's own approval of
 * research at launch (lib/launch/publish/prospector.ts). It never opens writing to anyone: every step that verifies,
 * writes or sends still asks agentState, which stays closed until Prospector's own confirmation.
 */
export function researchState(company: Doc<"companies">, settings: Pick<Doc<"prospectorSettings">, "status" | "researchApproved"> | null): State {
  const agent = agentState(company, settings);
  return agent.ok || (agent.code === "not_confirmed" && settings?.researchApproved !== undefined) ? { ok: true } : agent;
}

/** New first emails: the agent's state, then the outreach pause. */
export function outreachState(company: Doc<"companies">, settings: Pick<Doc<"prospectorSettings">, "status" | "outreachPausedUntil" | "outreachPauseReason"> | null, now: number): State {
  const agent = agentState(company, settings);
  if (!agent.ok) return agent;
  if (isStopped("outreach", company._id)) return { ok: false, code: "stopped", reason: STOP_WORDS.outreach };
  if (settings?.outreachPausedUntil !== undefined && settings.outreachPausedUntil > now) {
    const until = new Date(settings.outreachPausedUntil).toUTCString().slice(0, 16);
    return { ok: false, code: "outreach_paused", reason: settings.outreachPauseReason ? `${settings.outreachPauseReason} New outreach is paused until ${until} unless you resume it. Replies and research continue.` : `New outreach is paused until ${until}. Replies and research continue.` };
  }
  return { ok: true };
}

export function requireWorkspace(company: Doc<"companies">): void {
  const state = workspaceState(company);
  if (!state.ok) throw userError(state.reason, "plan");
}
