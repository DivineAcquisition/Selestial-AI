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
 * it and the company has credits, and today's model spend is under the company's cap. When any of that fails, the
 * workflow does the work as before. The kill switches stop both: nothing acts then.
 *
 * Selestial can return to "only once switched on" without a deploy: AGENT_EVENTS_DEFAULT=off.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { mayRun } from "../../intelligence/router";
import type { Agent } from "../../lib/statuses";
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
  marketing: ["marketing.app_action", "marketing.draft_content_plan"],
  prospector: ["prospector.app_action", "prospector.research_accounts"],
};

export type Takeover = "runtime" | "workflow" | "stopped";

/**
 * Who does this agent's automatic work now: the runtime, the older workflow, or nobody (a kill switch). The stops come
 * first: an emergency stop holds the older workflows too, so switching the runtime off never hands work back to them
 * while everything is meant to be stopped.
 */
export async function whoWorks(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, agent: Agent): Promise<Takeover> {
  if (await agentsStopped(ctx, company._id)) return "stopped";
  if (!(await runtimeEnabled(ctx, company._id, agent))) return "workflow";
  if ((await companySpentToday(ctx, company._id)) >= COMPANY_DAILY_CAP_MICROS) return "workflow";
  return (await mayRun(ctx, company._id, agent)).ok ? "runtime" : "workflow";
}

/** Whether the runtime takes this action over from the workflows for this company now. */
export async function runtimeTakes(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, agent: Agent, action: string): Promise<boolean> {
  if (!RUNTIME_ACTIONS[agent]?.includes(action)) return false;
  const company = await ctx.db.get(companyId);
  if (!company) return false;
  return (await whoWorks(ctx, company, agent)) !== "workflow";
}
