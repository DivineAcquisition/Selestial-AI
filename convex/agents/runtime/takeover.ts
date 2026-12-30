/**
 * Which automatic work the agent runtime takes over from the older workflows (the Owner's decision of December 11,
 * 2026: agents handle events and schedules by default, not only once switched on).
 *
 * The runtime takes over one catalog action at a time: only the actions its own tools carry out (RUNTIME_ACTIONS,
 * kept equal to the tools by convex/agents/takeover.test.ts). Everything else an agent's workflows do (a cleaner's
 * visit reminder, an onboarding reminder, a feedback request, a detector) keeps running in its workflow, so nothing
 * stops for lack of a runtime tool and nothing is done twice.
 *
 * And only while the runtime can actually work: the agent isn't switched off, its plan includes it, billing can meter
 * it and the company has credits, today's model spend is under the company's cap, the month's AI ceiling has room (lib/aiBudget), and its model answers. When any of that fails, the
 * workflow does the work as before. The kill switches stop both: nothing acts then.
 *
 * Selestial can return to "only once switched on" without a deploy: AGENT_EVENTS_DEFAULT=off.
 */
import { hasRoom } from "../../lib/aiBudget/ledger";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { mayRun } from "../../intelligence/router";
import type { Agent } from "../../lib/statuses";
import { breakerState, noteOutcome } from "../../lib/providerBreaker";
import { agentProvider } from "./providers";
import { agentsStopped, companySpentToday, COMPANY_DAILY_CAP_MICROS, runtimeEnabled } from "./settings";

export { eventsOnByDefault } from "./settings";

/** The catalog actions each agent's runtime tools carry out. */
export const RUNTIME_ACTIONS: Record<Agent, readonly string[]> = {
  sales: ["sales.app_action", "sales.configure", "sales.confirm_booking", "sales.follow_up", "sales.publish_booking_form", "sales.reply_and_quote"],
  recruiter: ["recruiter.acknowledge_and_collect", "recruiter.app_action", "recruiter.close_applications", "recruiter.follow_up", "recruiter.prepare_setup", "recruiter.publish_application", "recruiter.run_interview", "recruiter.send_invitation"],
  dispatch: ["dispatch.app_action", "dispatch.configure", "dispatch.reassign_confirmed_visit", "dispatch.request_acceptance", "dispatch.run_backup_coverage", "dispatch.send_replacement_offer"],
  retention: ["retention.app_action", "retention.send_case_message"],
  quality: ["quality.app_action", "quality.customer_clarification", "quality.open_case", "quality.request_cleaner_evidence", "quality.review_completion"],
  "customer-care": ["care.acknowledge", "care.answer_question", "care.complaint_intake", "care.configure", "care.hand_off", "care.reschedule_visit", "care.send_update", "customer-care.app_action"],
  marketing: ["marketing.app_action", "marketing.draft_content_plan", "marketing.gather_research"],
  prospector: ["prospector.app_action", "prospector.research_accounts"],
};

/** The agents' model in the shared breaker (lib/providerBreaker.ts): what its answers are counted under. */
export const MODEL_BREAKER = "agent_model";
/** After the model failed over and over, new automatic work stays with the older workflows this long past its last failure. */
export const MODEL_REST_MS = 15 * 60_000;

/**
 * Whether the runtime's model can answer: a provider and key are set, and it hasn't just failed for one run after
 * another. Both engines read this, so work is never held back from a workflow for a model that isn't there. After the
 * rest, the runtime takes work again; one more failure rests it again.
 */
export async function modelReady(ctx: QueryCtx | MutationCtx, now = Date.now()): Promise<boolean> {
  if (!agentProvider(process.env).ok) return false;
  const row = await breakerState(ctx, MODEL_BREAKER);
  return row?.state !== "open" || now - (row.lastFailureAt ?? 0) >= MODEL_REST_MS;
}

/** While the model stays down, how often another failure is written. */
export const MODEL_REPEAT_MS = 30_000;

/**
 * Counts a run the model failed. Once it is known to be down, the runs already under way fail too and say nothing new,
 * so they are not all written: this is one record for every company, and it is read wherever Dispatch might act, a
 * cleaner accepting a job included. Written by each of them, it kept changing under that tap until Convex gave up on it.
 */
export async function noteModelFailure(ctx: MutationCtx, problem: string, now = Date.now()): Promise<void> {
  const row = await breakerState(ctx, MODEL_BREAKER);
  if (row?.state === "open" && now - (row.lastFailureAt ?? 0) < MODEL_REPEAT_MS) return;
  await noteOutcome(ctx, MODEL_BREAKER, { ok: false, retryable: true, problem }, now);
}

export const closedCompany = (company: Doc<"companies"> | null): boolean => !company || company.deletedAt !== undefined || company.closingAt !== undefined;

export type Takeover = "runtime" | "workflow" | "stopped";

/**
 * Who does this agent's automatic work now: the runtime, the older workflow, or nobody (a kill switch). The stops come
 * first: an emergency stop holds the older workflows too, so switching the runtime off never hands work back to them
 * while everything is meant to be stopped.
 */
export async function whoWorks(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, agent: Agent): Promise<Takeover> {
  if (await agentsStopped(ctx, company._id)) return "stopped";
  if (!(await runtimeEnabled(ctx, company._id, agent))) return "workflow";
  if (!(await modelReady(ctx))) return "workflow";
  if ((await companySpentToday(ctx, company._id)) >= COMPANY_DAILY_CAP_MICROS) return "workflow";
  // With no AI work left this month the older workflows carry on by their rules: visits are still covered, reminders still go.
  if (!(await hasRoom(ctx, company._id, Date.now())).ok) return "workflow";
  return (await mayRun(ctx, company._id, agent)).ok ? "runtime" : "workflow";
}

/** Whether the runtime takes this action over from the workflows for this company now. */
export async function runtimeTakes(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, agent: Agent, action: string): Promise<boolean> {
  if (!RUNTIME_ACTIONS[agent]?.includes(action)) return false;
  const company = await ctx.db.get(companyId);
  if (!company) return false;
  return (await whoWorks(ctx, company, agent)) !== "workflow";
}
