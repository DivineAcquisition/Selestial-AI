/**
 * Which tools each agent has. A run is given only its own agent's tools and the shared memory tools, and the
 * gate looks a call up here again, so a model naming another agent's tool gets nothing.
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
import { RETENTION_TOOLS } from "../tools/retention";
import { SALES_TOOLS } from "../tools/sales";
import { SHARED_TOOLS } from "../tools/shared";
import { jsonSchema } from "../../lib/chat/fields";
import type { LLMTool } from "./provider";
import type { AgentTool } from "./tool";

export const AGENT_TOOLS: Record<Agent, AgentTool[]> = {
  // Recruiter prepares its own hiring setup from its chat, with the same actions Company Chat uses.
  recruiter: [...RECRUITER_TOOLS, ...configurationToolsFor("recruiter")],
  sales: SALES_TOOLS,
  dispatch: DISPATCH_TOOLS,
  "customer-care": CARE_TOOLS,
  retention: RETENTION_TOOLS,
  quality: QUALITY_TOOLS,
  marketing: MARKETING_TOOLS,
  prospector: PROSPECTOR_TOOLS,
};

/** Tools a test adds for one agent. Nothing outside a test calls this, and no Convex function exposes it. */
const testTools = new Map<Agent, AgentTool[]>();
export function setTestTools(agent: Agent, tools: AgentTool[] | null): void {
  if (tools) testTools.set(agent, tools);
  else testTools.delete(agent);
}

export function toolsFor(agent: Agent): AgentTool[] {
  return [...(testTools.get(agent) ?? []), ...AGENT_TOOLS[agent], ...SHARED_TOOLS, ...MEMORY_TOOLS];
}

export function toolFor(agent: Agent, name: string): AgentTool | undefined {
  return toolsFor(agent).find((tool) => tool.name === name && (tool.agent === agent || tool.agent === "any"));
}

export function specsFor(tools: AgentTool[]): LLMTool[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: jsonSchema(tool.input) }));
}
