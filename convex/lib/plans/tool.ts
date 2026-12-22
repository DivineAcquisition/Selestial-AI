/**
 * prepare_configuration_plan: the one tool both chats use to put several related changes into one reviewable plan
 * (lib/plans/engine.ts). Each step names exactly one shared action by its tool name and gives that action's own
 * input, so the model sees the same schema it would for the action alone, and the same checks apply.
 *
 * It prepares; it never approves or carries anything out. The person approves in the plan panel beside the chat.
 */
import { CONFIGURATION_ACTIONS } from "../actions/registry";
import type { AppAction } from "../actions/contract";
import type { Field } from "../chat/fields";
import type { Agent } from "../statuses";
import type { QuestionSpec, StepSpec } from "./engine";

export const PLAN_TOOL = "prepare_configuration_plan";

export const PLAN_DESCRIPTION =
  "Put several related setup changes into one plan the person reviews and approves together, in the panel beside the chat (for example: the role draft, the application, the invitation wording and the hiring agreement; or publishing a service and then the booking form that offers it, the form's step depending on the service's). Read the current state first and use what the company already gave; never invent pay, legal terms, prices, service areas or permissions. Each step has a short key and exactly one action with that action's own input. Add questions (with 2–5 short options) only for decisions that change what the plan does and that nobody has answered; a plan with an open question can't be approved. To change a plan after the person answers or asks for edits, call this again with its planId: steps not yet done are replaced and the version goes up. Preparing changes nothing. Never say the plan is approved or done; the person approves in the panel, and steps that change what applicants or customers see get their own exact preview.";

/** The actions a plan from this context may hold: an agent's own (its lane), or Company Chat's. Reads are never steps. */
export function planActionsFor(context: { agent: Agent } | { companyChat: true }): AppAction[] {
  return CONFIGURATION_ACTIONS.filter((action) => action.risk !== "read" && action.inPlans !== false && ("agent" in context ? action.agents.includes(context.agent) : action.companyChat));
}

function withoutRevision(input: Extract<Field, { type: "object" }>): Extract<Field, { type: "object" }> {
  const properties = { ...input.properties };
  delete properties.revision;
  return { ...input, properties };
}

export function planInput(actions: AppAction[]): Extract<Field, { type: "object" }> {
  const step: Extract<Field, { type: "object" }> = {
    type: "object",
    properties: {
      key: {
        type: "string",
        max: 40,
        description: "A short key for this step, such as role, application, invitation, agreement, publish.",
      },
      dependsOn: {
        type: "array",
        optional: true,
        maxItems: 6,
        items: { type: "string", max: 40 },
        description: "Keys of earlier steps this one needs first.",
      },
      ...Object.fromEntries(
        actions.map((action) => [
          action.tool,
          {
            ...withoutRevision(action.input),
            optional: true,
            description: `${action.label}. Give this only when the step is this action.`,
          },
        ]),
      ),
    },
  };
  return {
    type: "object",
    properties: {
      planId: {
        type: "string",
        optional: true,
        max: 60,
        description: "The plan to revise, from an earlier result. Leave out for a new plan.",
      },
      goal: {
        type: "string",
        max: 300,
        description: "What the person asked for, in a sentence.",
      },
      steps: { type: "array", minItems: 1, maxItems: 12, items: step },
      questions: {
        type: "array",
        optional: true,
        maxItems: 6,
        items: {
          type: "object",
          properties: {
            key: { type: "string", max: 40 },
            question: { type: "string", max: 300 },
            options: {
              type: "array",
              maxItems: 5,
              minItems: 2,
              items: { type: "string", max: 80 },
            },
            answer: {
              type: "string",
              optional: true,
              max: 200,
              description: "The person's answer, once they gave it.",
            },
          },
        },
      },
    },
  };
}

/** The checked tool input as the engine's steps: exactly one action per step. */
export function stepsFromInput(actions: AppAction[], raw: Record<string, unknown>): { ok: true; steps: StepSpec[]; questions: QuestionSpec[] } | { ok: false; why: string } {
  const tools = new Set(actions.map((action) => action.tool));
  const steps: StepSpec[] = [];
  for (const row of (raw.steps as Record<string, unknown>[]) ?? []) {
    const named = Object.keys(row).filter((key) => tools.has(key));
    if (named.length !== 1)
      return {
        ok: false,
        why: `Step "${String(row.key)}" must name exactly one action (${[...tools].join(", ")}).`,
      };
    steps.push({
      key: String(row.key),
      tool: named[0],
      input: (row[named[0]] as Record<string, unknown>) ?? {},
      dependsOn: row.dependsOn as string[] | undefined,
    });
  }
  const questions = ((raw.questions as QuestionSpec[] | undefined) ?? []).map((row) => ({
    key: row.key,
    question: row.question,
    options: row.options,
    ...(row.answer ? { answer: row.answer } : {}),
  }));
  return { ok: true, steps, questions };
}
