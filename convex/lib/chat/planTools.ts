/**
 * Company Chat's configuration plan tool (lib/plans/tool.ts, lib/plans/engine.ts). The plan appears in the reply
 * as a card that opens the plan panel beside the conversation; the person approves there, never in chat text.
 */
import type { Id } from "../../_generated/dataModel";
import { actionCtxFromChat } from "../actions/chatAdapter";
import { planForModel, preparePlan } from "../plans/engine";
import { PLAN_DESCRIPTION, PLAN_TOOL, planActionsFor, planInput, stepsFromInput } from "../plans/tool";
import type { ChatTool } from "./tools";

const ACTIONS = planActionsFor({ companyChat: true });

export const PLAN_TOOLS: ChatTool[] = [
  {
    name: PLAN_TOOL,
    label: "Preparing the plan",
    description: PLAN_DESCRIPTION,
    input: planInput(ACTIONS),
    kind: "draft",
    minimumRole: "manager",
    // Every action a plan holds today is Recruiter's setup or its hiring agreement.
    specialist: "recruiter",
    area: "recruiting",
    run: async (ctx, args) => {
      const parsed = stepsFromInput(ACTIONS, args);
      if (!parsed.ok) return { status: "refused", why: parsed.why };
      const prepared = await preparePlan(actionCtxFromChat(ctx), {
        planId: args.planId as Id<"configurationPlans"> | undefined,
        goal: String(args.goal),
        steps: parsed.steps,
        questions: parsed.questions,
      });
      if (!prepared.ok) return { status: "refused", why: prepared.why };
      const { plan, steps } = prepared;
      return {
        status: "done",
        summary: `${args.planId ? "Updated" : "Prepared"} the plan: ${steps.length} step${steps.length === 1 ? "" : "s"}${plan.state === "needs_information" ? ", with questions to answer" : ", ready for review"}`,
        data: planForModel(plan, steps),
        plan: { planId: plan._id },
      };
    },
  },
];
