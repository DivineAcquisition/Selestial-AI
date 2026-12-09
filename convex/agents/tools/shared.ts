/** Tools every agent gets besides memory: telling the owner about something that needs a person. */
import { openTask } from "../../lib/taskState";
import { defineTool, type AgentTool } from "../runtime/tool";

const HOUR = 60 * 60_000;

export const SHARED_TOOLS: AgentTool[] = [
  defineTool({
    name: "notify_owner",
    agent: "any",
    description:
      "Put something on the owner's task list that needs a person: an escalation, a complaint, work nobody could cover, an at-risk account. Say what happened and what the owner should do. Use urgent for anything happening today.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        title: { type: "string", max: 200 },
        whatToDo: { type: "string", max: 500 },
        urgent: { type: "boolean", optional: true },
      },
    },
    async execute(ctx, input) {
      const urgent = input.urgent === true;
      const taskId = await openTask(ctx, {
        companyId: ctx.run.companyId,
        agent: ctx.run.agent,
        title: String(input.title),
        nextAction: String(input.whatToDo),
        completionCondition: "A person handled it.",
        dueAt: ctx.now + (urgent ? 2 : 24) * HOUR,
        key: `runtime:${ctx.idempotencyKey}`,
        actor: { kind: "agent", agent: ctx.run.agent },
      });
      return { ok: true, summary: `Told the owner: ${String(input.title)}`, result: { taskId } };
    },
  }),
];
