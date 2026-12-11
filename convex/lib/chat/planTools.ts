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
const RECRUITER_LANE = new Set(planActionsFor({ agent: "recruiter" }).map((action) => action.tool));

export const PLAN_TOOLS: ChatTool[] = [
  {
    name: PLAN_TOOL,
    label: "Preparing the plan",
    description: PLAN_DESCRIPTION,
    input: planInput(ACTIONS),
    kind: "draft",
    minimumRole: "manager",
    // A plan spans domains (hiring setup, Services, Booking Forms). Each step is authorized on its own, for its
    // role, plan and access area, when it is prepared, approved and run; the plan tool itself gates nothing more.
    alsoIn: ["recruiter"],
    run: async (ctx, args) => {
      const parsed = stepsFromInput(ACTIONS, args);
      if (!parsed.ok) return { status: "refused", why: parsed.why };
      // Recruiter's hiring setup conversation plans Recruiter's setup and its hiring agreement, nothing else.
      const conversation = await ctx.db.get(ctx.conversationId);
      if (conversation?.origin?.kind === "recruiter_setup") {
        const outside = parsed.steps.find((step) => !RECRUITER_LANE.has(step.tool));
        if (outside) return { status: "refused", why: `Step "${outside.key}" is outside this conversation, which is for setting up Recruiter. The Owner can ask for it in Company Chat.` };
      }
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
