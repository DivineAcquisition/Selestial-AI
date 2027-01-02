/** Tools every agent gets besides memory: telling the owner about something that needs a person, and reading a client's past. */
import { CLIENT_AGENTS, clientHistory, customerOf, readerFor } from "../../intelligence/clientContext";
import { memberMayUse } from "../../lib/areas";
import { clientConversation, conversationForAi } from "../../lib/clients/said";
import { roleOf } from "../../lib/roles";
import { openTask } from "../../lib/taskState";
import { dayName } from "../../lib/time";
import { AGENT_AREAS } from "../runtime/person";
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

  defineTool({
    name: "get_client_history",
    agent: "any",
    description:
      'A client\'s past: everything said with them lately by text, email and phone (Selestial and HighLevel), the visits they have had, quotes they were given, what the old system recorded, HighLevel\'s notes, and what imported notes seem to say. Read it before you answer anything that leans on earlier words ("same as last time", "how much was it again?", "let\'s do it"). Each line says whether it is a record, the old system\'s word or a suggestion nobody confirmed. notKnown is what you may not assume.',
    risk: "read",
    input: { type: "object", properties: { about: { type: "string", max: 100, optional: true, description: 'The client, or a record of theirs, as "customers:<id>", "jobs:<id>", "salesOpportunities:<id>" or "careRequests:<id>". What this work is about when left out.' } } },
    async execute(ctx, input) {
      if (!CLIENT_AGENTS.has(ctx.run.agent)) return { ok: false, why: "Your work doesn't read clients' history. Ask the agent whose work it is." };
      const person = ctx.run.requestedBy ? await ctx.db.get(ctx.run.requestedBy.memberId) : null;
      if (person && !memberMayUse(person, roleOf(person.role), AGENT_AREAS[ctx.run.agent])) return { ok: false, why: "The person you work for doesn't have access to that." };
      const customer = await customerOf(ctx, ctx.run.companyId, input.about ? String(input.about) : (ctx.run.subjectKey ?? ctx.run.entityKey));
      if (!customer) return { ok: false, why: "There is no such client in this company." };
      const conversation = await clientConversation(ctx, customer, { owner: false, limit: 25, agent: ctx.run.agent });
      const history = await clientHistory(ctx, ctx.company, customer, readerFor(ctx.run.agent), ctx.now);
      const { timezone } = ctx.company;
      const when = (at: number) => `${dayName(at, timezone)}, ${new Date(at).toLocaleString("en-US", { timeZone: timezone, dateStyle: "long", timeStyle: "short" })}`;
      return {
        ok: true,
        summary: `Read ${customer.name}'s history.`,
        result: {
          client: customer.name,
          conversation: conversationForAi(conversation, when),
          before: history.items.map((item) => ({ standing: item.standing, ...(item.untrusted ? { untrusted: item.says } : { says: item.says }) })),
          ...(history.notKnown.length ? { notKnown: history.notKnown } : {}),
        },
      };
    },
  }),
];
