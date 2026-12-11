/**
 * Which tools each agent has. A run is given its own agent's tools, the shared tools (memory, notify_owner, and the
 * workspace tools that let it look anything up, draft, ask another agent and follow up later), and the gate looks a
 * call up here again, so a model naming another agent's own tool gets nothing.
 */
import type { Agent } from "../../lib/statuses";
import { CARE_TOOLS } from "../tools/care";
import { configurationToolsFor } from "../tools/configuration";
import { DISPATCH_TOOLS } from "../tools/dispatch";
import { MARKETING_TOOLS } from "../tools/marketing";
import { MEMORY_TOOLS } from "../tools/memory";
import { PROSPECTOR_TOOLS } from "../tools/prospector";
import { QUALITY_TOOLS } from "../tools/quality";
import { RECRUITER_TOOLS } from "../tools/recruiter";
import { RECRUITER_SETUP_TOOLS } from "../tools/recruiterSetup";
import { RECRUITER_RECORD_TOOLS } from "../tools/recruiterRecords";
import { SALES_BOOKING_TOOLS } from "../tools/salesBooking";
import { appActionTool } from "../tools/appActions";
import { RETENTION_TOOLS } from "../tools/retention";
import { SALES_TOOLS } from "../tools/sales";
import { SHARED_TOOLS } from "../tools/shared";
import { WORKSPACE_TOOLS } from "../tools/workspace";
import { jsonSchema } from "../../lib/chat/fields";
import type { LLMTool } from "./provider";
import type { AgentTool } from "./tool";

/**
 * Recruiter's tools: its own, the shared setup actions (lib/actions) that act for the person whose message a run works
 * on, and publish_application for a run Recruiter started on its own (agents/tools/recruiterSetup.ts), which proposes
 * publishing to the Owner. The two publish tools share one name: a run asked for by a person uses the shared action,
 * any other run the Owner-approved proposal.
 */
function recruiterTools(): AgentTool[] {
  const shared = configurationToolsFor("recruiter");
  const names = new Set(shared.map((tool) => tool.name));
  const merged = shared.map((tool): AgentTool => {
    const own = RECRUITER_SETUP_TOOLS.find((candidate) => candidate.name === tool.name);
    if (!own) return tool;
    const pick = (ctx: Parameters<AgentTool["execute"]>[0]) => (ctx.run.requestedBy ? tool : own);
    return {
      ...tool,
      review: async (ctx, input) => {
        const chosen = pick(ctx);
        return chosen.review ? chosen.review(ctx, input) : { summary: chosen.name };
      },
      execute: (ctx, input) => pick(ctx).execute(ctx, input),
    };
  });
  return [...RECRUITER_TOOLS, ...merged, ...RECRUITER_SETUP_TOOLS.filter((tool) => !names.has(tool.name))];
}

export const AGENT_TOOLS: Record<Agent, AgentTool[]> = {
  // Recruiter prepares its own hiring setup from its chat, with the same actions Company Chat uses.
  recruiter: [...recruiterTools(), ...RECRUITER_RECORD_TOOLS, appActionTool("recruiter")],
  // Selestial's actions under each agent's own catalog action (tools/appActions.ts).
  // Each lane's own setup from its chat (the Owner's decision of December 11, 2026), as the person who asked and always
  // through approval of the exact preview (tools/configuration.ts): services for Sales, its rules for Dispatch, messaging,
  // email identity and knowledge for Customer Care.
  sales: [...SALES_TOOLS, ...SALES_BOOKING_TOOLS, ...configurationToolsFor("sales"), appActionTool("sales")],
  dispatch: [...DISPATCH_TOOLS, ...configurationToolsFor("dispatch"), appActionTool("dispatch")],
  "customer-care": [...CARE_TOOLS, ...configurationToolsFor("customer-care"), appActionTool("customer-care")],
  retention: [...RETENTION_TOOLS, appActionTool("retention")],
  quality: [...QUALITY_TOOLS, appActionTool("quality")],
  marketing: [...MARKETING_TOOLS, appActionTool("marketing")],
  // Prospector researches and writes to businesses under its own actions; in chat it also does what the person asks.
  prospector: [...PROSPECTOR_TOOLS, appActionTool("prospector")],
};

/** Tools a test adds for one agent. Nothing outside a test calls this, and no Convex function exposes it. */
const testTools = new Map<Agent, AgentTool[]>();
export function setTestTools(agent: Agent, tools: AgentTool[] | null): void {
  if (tools) testTools.set(agent, tools);
  else testTools.delete(agent);
}

export function toolsFor(agent: Agent): AgentTool[] {
  return [...(testTools.get(agent) ?? []), ...AGENT_TOOLS[agent], ...SHARED_TOOLS, ...WORKSPACE_TOOLS, ...MEMORY_TOOLS];
}

export function toolFor(agent: Agent, name: string): AgentTool | undefined {
  return toolsFor(agent).find((tool) => tool.name === name && (tool.agent === agent || tool.agent === "any"));
}

export function specsFor(tools: AgentTool[]): LLMTool[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: jsonSchema(tool.input) }));
}
