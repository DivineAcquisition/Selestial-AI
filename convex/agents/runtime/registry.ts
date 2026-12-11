/**
 * Which tools each agent has. A run is given its own agent's tools, the shared tools (memory, notify_owner, and the
 * workspace tools that let it look anything up, draft, ask another agent and follow up later), and the gate looks a
 * call up here again, so a model naming another agent's own tool gets nothing.
 */
import type { Agent } from "../../lib/statuses";
import { CARE_TOOLS } from "../tools/care";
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

/** Each agent's own tools, and Selestial's actions under its own catalog action (tools/appActions.ts). Prospector stays research-only. */
export const AGENT_TOOLS: Record<Agent, AgentTool[]> = {
  recruiter: [...RECRUITER_TOOLS, ...RECRUITER_SETUP_TOOLS, ...RECRUITER_RECORD_TOOLS, appActionTool("recruiter")],
  sales: [...SALES_TOOLS, ...SALES_BOOKING_TOOLS, appActionTool("sales")],
  dispatch: [...DISPATCH_TOOLS, appActionTool("dispatch")],
  "customer-care": [...CARE_TOOLS, appActionTool("customer-care")],
  retention: [...RETENTION_TOOLS, appActionTool("retention")],
  quality: [...QUALITY_TOOLS, appActionTool("quality")],
  marketing: [...MARKETING_TOOLS, appActionTool("marketing")],
  prospector: PROSPECTOR_TOOLS,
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
