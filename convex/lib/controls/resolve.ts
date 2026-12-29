/**
 * One answer to "can this agent do this action right now, and if not, exactly why" (agent autonomy brief, workstream 1).
 *
 * Every surface that describes an action (runtime tool descriptions, objective plans, Agent Controls, chat) reads this
 * rather than its own copy. It is built from the sources execution itself checks, so a description can never grant
 * what the gate refuses:
 *  - the catalog and capability map (what exists, and whether any code performs it): lib/permissionCatalog.ts,
 *    lib/controls/capabilities.ts
 *  - the Owner's level, pause, plan and temporary levels: lib/controls/readiness.ts `effective`, which uses the same
 *    checks as authorityFor (lib/authority.ts)
 *  - connections and data each action needs: readiness `checkNeed`
 *  - the code paths that carry the action out: the runtime's tools (agents/runtime/registry.ts) and the durable
 *    services below.
 *
 * The result separates the reasons a model or a person needs to tell apart: no tool, not allowed, not built,
 * disconnected, waiting on a decision. Nothing here grants anything; a model's words never change it.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { AGENT_TOOLS } from "../../agents/runtime/registry";
import { actionDef, ACTIONS, PERSON_ONLY, type ActionDef } from "../permissionCatalog";
import type { Agent } from "../statuses";
import { capabilityOf } from "./capabilities";
import { permissionRows, snapshotOf } from "./policy";
import { effective, factsFor, type Facts } from "./readiness";

/**
 * Durable services that carry out an action outside the runtime's own tools (a workflow, a worker, a step queue): the
 * execution files that decide the action by its catalog key. Kept as data so the capability test can hold every entry
 * to the code (each file listed must still name the action) and catch an action nothing performs.
 */
export const SERVICE_PATHS: Record<string, readonly string[]> = {
  "prospector.find_contacts": ["convex/prospectorWork.ts"],
  "marketing.gather_research": ["convex/marketingWork.ts"],
  "dispatch.request_acceptance": ["convex/lib/dispatch/tools.ts","convex/lib/dispatch/workflow.ts","convex/migration.ts"],
  "dispatch.send_replacement_offer": ["convex/lib/dispatch/workflow.ts"],
  "dispatch.run_backup_coverage": ["convex/lib/dispatch/workflow.ts","convex/workflows.ts"],
  "dispatch.broadcast_offer": ["convex/lib/dispatch/workflow.ts","convex/workflows.ts"],
  "dispatch.declare_no_show": ["convex/lib/dispatch/live.ts"],
  "dispatch.request_urgent_hire": ["convex/intelligence/situations.ts","convex/lib/dispatch/workflow.ts","convex/workflows.ts"],
  "dispatch.send_reminder": ["convex/lib/dispatch/prompts.ts","convex/lib/dispatch/tools.ts"],
  "dispatch.act_on_cleaner_reply": ["convex/dispatchReplies.ts"],
  "dispatch.notify_running_late": ["convex/lib/dispatch/tools.ts"],
  "dispatch.reassign_confirmed_visit": ["convex/lib/dispatch/tools.ts","convex/lib/dispatch/workflow.ts"],
  "dispatch.availability_check_in": ["convex/lib/cleaners/followUps.ts"],
  "dispatch.jobber_assign_visit": ["convex/lib/jobber/writes.ts"],
  "dispatch.jobber_reschedule_visit": ["convex/lib/jobber/writes.ts"],
  "sales.reply_and_quote": ["convex/bookings.ts","convex/lib/sales/actions.ts"],
  "sales.follow_up": ["convex/lib/sales/actions.ts"],
  "sales.confirm_booking": ["convex/lib/sales/actions.ts"],
  "sales.jobber_quote_follow_up": ["convex/jobberActions.ts"],
  "sales.discount_out_of_band": ["convex/bookings.ts","convex/plans.ts","convex/proposals.ts"],
  "retention.request_feedback": ["convex/lib/retention/recovery.ts","convex/retentionAgent.ts"],
  "retention.offer_recurring_plan": ["convex/lib/retention/growth.ts"],
  "retention.remedy_within_limit": ["convex/lib/quality/corrections.ts","convex/lib/retention/recovery.ts","convex/retentionAgent.ts"],
  "retention.refund_above_limit": ["convex/lib/retention/approvals.ts","convex/retentionAgent.ts"],
  "retention.cancel_on_request": ["convex/lib/retention/continuity.ts"],
  "retention.send_case_message": ["convex/lib/quality/requests.ts","convex/lib/retention/recovery.ts","convex/lib/retention/tools.ts","convex/retentionAgent.ts"],
  "retention.apply_plan_change": ["convex/lib/retention/continuity.ts"],
  "retention.reactivation_offer": ["convex/lib/retention/recovery.ts","convex/lib/retention/relationships.ts"],
  "retention.hand_off": ["convex/lib/retention/continuity.ts","convex/lib/retention/recovery.ts","convex/retentionAgent.ts"],
  "retention.draft_review_reply": ["convex/googleBusiness.ts","convex/lib/chat/googleTools.ts"],
  "quality.request_cleaner_evidence": ["convex/lib/quality/requests.ts"],
  "quality.remind_outstanding": ["convex/lib/quality/requests.ts"],
  "quality.customer_clarification": ["convex/lib/quality/requests.ts"],
  "quality.verify_correction": ["convex/lib/quality/workflow.ts"],
  "quality.propose_improvement": ["convex/lib/quality/improvements.ts"],
  "care.answer_question": ["convex/lib/clientCare/triage.ts","convex/lib/clientCare/workflows.ts"],
  "care.acknowledge": ["convex/lib/clientCare/triage.ts","convex/lib/clientCare/workflows.ts"],
  "care.send_invoice_link": ["convex/lib/clientCare/workflows.ts"],
  "care.complaint_intake": ["convex/lib/clientCare/workflows.ts","convex/workflowsCare.ts"],
  "care.send_update": ["convex/lib/clientCare/workflows.ts","convex/workflowsCare.ts"],
  "care.update_preferences": ["convex/lib/clientCare/workflows.ts"],
  "care.update_access": ["convex/lib/clientCare/workflows.ts"],
  "care.reschedule_visit": ["convex/lib/clientCare/workflows.ts"],
  "care.skip_visit": ["convex/lib/clientCare/workflows.ts"],
  "care.change_plan": ["convex/lib/clientCare/workflows.ts"],
  "care.add_extra": ["convex/lib/clientCare/workflows.ts"],
  "care.hand_off": ["convex/lib/clientCare/triage.ts","convex/lib/clientCare/workflows.ts"],
  "marketing.draft_campaign": ["convex/lib/chat/marketingTools.ts","convex/marketingWork.ts"],
  "marketing.draft_content_plan": ["convex/lib/chat/marketingTools.ts","convex/marketingWork.ts"],
  "marketing.read_results": ["convex/lib/marketing/access.ts","convex/marketing.ts","convex/marketingMeta.ts","convex/marketingReviews.ts"],
  "marketing.review_results": ["convex/lib/marketing/access.ts","convex/marketingReviews.ts"],
  "marketing.hand_off": ["convex/lib/chat/marketingTools.ts"],
  "marketing.schedule_post": ["convex/lib/marketing/execution.ts"],
  "marketing.publish_post": ["convex/lib/marketing/execution.ts"],
  "marketing.create_paused_campaign": ["convex/lib/marketing/execution.ts"],
  "marketing.pause_paid_campaign": ["convex/lib/marketing/execution.ts","convex/marketingExecution.ts"],
  "marketing.activate_paid_campaign": ["convex/lib/marketing/execution.ts"],
  "marketing.resume_paid_campaign": ["convex/lib/marketing/execution.ts"],
  "marketing.adjust_budget": ["convex/lib/marketing/execution.ts"],
  "prospector.send_outreach": ["convex/lib/prospector/gate.ts","convex/lib/prospector/outreach.ts","convex/lib/prospector/strategy.ts"],
  "prospector.send_follow_up": ["convex/lib/prospector/gate.ts","convex/lib/prospector/outreach.ts","convex/lib/prospector/strategy.ts","convex/prospectorSend.ts"],
  "prospector.reply_and_qualify": ["convex/lib/prospector/gate.ts","convex/lib/prospector/inbound.ts","convex/lib/prospector/outreach.ts","convex/lib/prospector/strategy.ts"],
  "prospector.hand_off": ["convex/lib/prospector/handoff.ts"],
  "retention.app_action": ["convex/lib/actions/workflows.ts"],
  "sales.configure": ["convex/lib/actions/services.ts","convex/lib/actions/workflows.ts"],
  "dispatch.configure": ["convex/lib/actions/operations.ts","convex/lib/actions/workflows.ts"],
  "care.configure": ["convex/lib/actions/operations.ts","convex/lib/actions/workflows.ts"],
  "recruiter.acknowledge_and_collect": ["convex/lib/recruiter/match/clarify.ts","convex/lib/recruiter/screening.ts","convex/lib/recruiter/tools.ts"],
  "recruiter.decline_fixed_requirement": ["convex/lib/recruiter/decisions.ts","convex/recruiterSetup.ts"],
  "recruiter.run_interview": ["convex/lib/recruiter/interviews.ts","convex/lib/recruiter/setupWork.ts","convex/recruiterMigration.ts","convex/recruiterSetup.ts"],
  "recruiter.send_invitation": ["convex/intelligence/situations.ts","convex/lib/chat/tools.ts","convex/lib/recruiter/act.ts","convex/lib/recruiter/invitations.ts","convex/lib/recruiter/setupWork.ts","convex/recruiterAutomation.ts","convex/recruiterSetup.ts"],
  "recruiter.follow_up": ["convex/intelligence/situations.ts","convex/lib/recruiter/act.ts","convex/lib/recruiter/invitations.ts","convex/lib/recruiter/setupWork.ts","convex/recruiterAutomation.ts","convex/recruiterSetup.ts"],
  "recruiter.reply_inquiry": ["convex/lib/recruiter/act.ts","convex/recruiterAutomation.ts"],
  "recruiter.interview_reminder": ["convex/lib/recruiter/act.ts","convex/lib/recruiter/interviews.ts","convex/recruiterAutomation.ts","convex/recruiterMigration.ts"],
  "recruiter.answer_questions": ["convex/lib/recruiter/act.ts","convex/recruiterAutomation.ts"],
  "recruiter.send_offer": ["convex/lib/approvalReasons.ts","convex/lib/recruiter/offers.ts","convex/recruiterSetup.ts"],
  "recruiter.send_standing_offer": ["convex/lib/recruiter/match/policy.ts"],
  "recruiter.send_standing_agreement": ["convex/lib/recruiter/match/agreement.ts"],
  "recruiter.activate_worker": ["convex/lib/recruiter/match/policy.ts"],
  "recruiter.onboarding_reminder": ["convex/lib/cleaners/followUps.ts","convex/lib/cleaners/outbox.ts","convex/lib/recruiter/onboardingAccess.ts","convex/migration.ts"],
  "recruiter.urgent_outreach": ["convex/intelligence/situations.ts","convex/lib/recruiter/urgent.ts"],
  "recruiter.prepare_setup": ["convex/lib/actions/agreements.ts","convex/lib/actions/recruiterSetup.ts","convex/lib/actions/workflows.ts"],
  "recruiter.publish_application": ["convex/lib/actions/recruiterSetup.ts"],
};

export type Path = { kind: "own_tool"; tool: string } | { kind: "borrowed_tool"; tool: string; from: Agent } | { kind: "service"; file: string } | { kind: "person"; file: string; entry: string };

/**
 * Actions only ever done by a person pressing them, with the entry point that does it: an agent's level has nothing to
 * hold back (lib/controls/enforced.test.ts BY_A_PERSON says the same).
 */
export const PERSON_PATHS: Record<string, { file: string; entry: string }> = {
  "quality.prepare_correction": { file: "convex/quality.ts", entry: "proposeCorrectionAction" },
};

/** The code that performs an action: runtime tools naming it, and the services that check it. */
export function pathsOf(action: string): Path[] {
  const def = actionDef(action);
  const out: Path[] = [];
  for (const [agent, tools] of Object.entries(AGENT_TOOLS) as [Agent, (typeof AGENT_TOOLS)[Agent]][]) {
    for (const tool of tools) {
      if (tool.action !== action && !(tool.actions ?? []).includes(action)) continue;
      out.push(def && agent === def.agent ? { kind: "own_tool", tool: tool.name } : { kind: "borrowed_tool", tool: tool.name, from: agent });
    }
  }
  for (const file of SERVICE_PATHS[action] ?? []) out.push({ kind: "service", file });
  const person = PERSON_PATHS[action];
  if (person) out.push({ kind: "person", ...person });
  return out;
}

/**
 * Why an action can't run as asked, as a code a caller can branch on:
 *  - missing_tool: the catalog has it and it is built, but nothing this agent can reach performs it
 *  - not_permitted: the Owner switched it off
 *  - person_only / unknown: never an agent's
 *  - unsupported: no code performs it (capabilities.ts says why)
 *  - not_on_plan: the company's plan doesn't include the agent's AI work
 *  - paused: the agent or company is paused
 *  - disconnected: a connection or setup it needs is missing
 *  - pending_decision: it runs once a person approves (Ask me first, or an expired temporary level)
 *  - limit: today's money limit is used
 */
export type Blocker = "missing_tool" | "not_permitted" | "person_only" | "unknown" | "unsupported" | "not_on_plan" | "paused" | "disconnected" | "pending_decision" | "limit";

export type Resolution = {
  action: string;
  agent: Agent | null;
  label: string;
  /** ready: it runs now; approval: it runs once a person approves; blocked: it does not run. */
  state: "ready" | "approval" | "blocked";
  blocker: Blocker | null;
  words: string;
  next: { label: string; href: string } | null;
  paths: Path[];
  /** The checks behind it (connections and data), each in words. */
  checks: { need: string; ok: boolean; words: string }[];
};

/** One action's resolution from facts already read. Pure apart from the allowance read inside `effective`. */
export async function resolveWith(ctx: QueryCtx, def: ActionDef, row: Doc<"permissions"> | undefined, facts: Facts): Promise<Resolution> {
  const paths = pathsOf(def.key);
  // A person's own button is a path, but not one an agent can take: readiness counts the agents' paths only.
  const agentPaths = paths.filter((path) => path.kind !== "person");
  const eff = await effective(ctx, def, snapshotOf(def, row), facts);
  const base = { action: def.key, agent: def.agent, label: def.label, paths, checks: eff.checks.map((c) => ({ need: c.need, ok: c.ok, words: c.words })), next: eff.next };
  switch (eff.status) {
    case "unavailable": {
      const plan = capabilityOf(def.key).implemented;
      return { ...base, state: "blocked", blocker: plan ? "not_on_plan" : "unsupported", words: eff.reason };
    }
    case "paused":
      return { ...base, state: "blocked", blocker: "paused", words: eff.reason };
    case "off":
      return { ...base, state: "blocked", blocker: "not_permitted", words: eff.reason };
    case "setup_required":
      return { ...base, state: "blocked", blocker: "disconnected", words: eff.reason };
    case "limit_reached":
      return { ...base, state: "approval", blocker: "limit", words: eff.reason };
    case "approval_required":
      if (!agentPaths.length) break;
      return { ...base, state: "approval", blocker: "pending_decision", words: eff.reason };
    case "ready":
      if (!agentPaths.length) break;
      return { ...base, state: "ready", blocker: null, words: eff.reason };
  }
  if (paths.some((path) => path.kind === "person")) return { ...base, state: "blocked", blocker: "person_only", words: "A manager does this from its own screen; no agent does it on its own.", next: null };
  return { ...base, state: "blocked", blocker: "missing_tool", words: "This is switched on, but no agent tool or workflow carries it out yet, so a person does it.", next: null };
}

export async function resolveAction(ctx: QueryCtx, company: Doc<"companies">, action: string, now = Date.now()): Promise<Resolution> {
  if (PERSON_ONLY.some((entry) => entry.key === action)) return { action, agent: null, label: PERSON_ONLY.find((e) => e.key === action)!.label, state: "blocked", blocker: "person_only", words: "Only a person can do this.", next: null, paths: [], checks: [] };
  const def = actionDef(action);
  if (!def) return { action, agent: null, label: action, state: "blocked", blocker: "unknown", words: "This isn't something an agent can do.", next: null, paths: [], checks: [] };
  const rows = await permissionRows(ctx, company._id);
  return resolveWith(ctx, def, rows.get(action), await factsFor(ctx, company, now));
}

/** Every catalog action for one company, read once: the capability matrix. */
export async function capabilityMatrix(ctx: QueryCtx, company: Doc<"companies">, now = Date.now(), agents?: readonly Agent[]): Promise<Resolution[]> {
  const rows = await permissionRows(ctx, company._id);
  const facts = await factsFor(ctx, company, now);
  const out: Resolution[] = [];
  for (const def of ACTIONS) if (!agents || agents.includes(def.agent)) out.push(await resolveWith(ctx, def, rows.get(def.key), facts));
  return out;
}

/** A short line per action for a prompt or a plan: what this agent can do now, what waits, and what is blocked and why. */
export function linesFor(resolutions: readonly Resolution[]): string[] {
  return resolutions.map((r) => `- ${r.action} (${r.label}): ${r.state === "ready" ? "ready" : r.state === "approval" ? "runs after a person approves" : `blocked, ${r.blocker?.replace(/_/g, " ")}`}. ${r.words}`.slice(0, 300));
}
