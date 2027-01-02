/**
 * Which tools each agent has. A run is given its own agent's tools, the shared tools (memory, notify_owner, and the
 * workspace tools that let it look anything up, draft, ask another agent and follow up later), and the gate looks a
 * call up here again, so a model naming another agent's own tool gets nothing.
 */
import { AGENT_PROFILES } from "../../lib/departments";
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
import { STAFFING_TOOLS } from "../tools/staffing";
import { COLLAB_TOOLS } from "../collab/tools";
import { REPLY_TOOLS } from "../collab/restrictions";
import { ONE_WAY_ASK, WITHOUT_VIEWS } from "../tools/workspace";
import { SUBMIT_SECTION } from "../../lib/objectives/research";
import { READ_RESEARCH, researchTool } from "../../lib/research/tools";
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
  recruiter: [...recruiterTools(), ...RECRUITER_RECORD_TOOLS, ...STAFFING_TOOLS, appActionTool("recruiter")],
  // Selestial's actions under each agent's own catalog action (tools/appActions.ts).
  // Each lane's own setup from its chat (the Owner's decision of December 11, 2026), as the person who asked and always
  // through approval of the exact preview (tools/configuration.ts): services for Sales, its rules for Dispatch, messaging,
  // email identity and knowledge for Customer Care.
  sales: [...SALES_TOOLS, ...SALES_BOOKING_TOOLS, ...configurationToolsFor("sales"), appActionTool("sales")],
  dispatch: [...DISPATCH_TOOLS, ...configurationToolsFor("dispatch"), appActionTool("dispatch")],
  "customer-care": [...CARE_TOOLS, ...configurationToolsFor("customer-care"), appActionTool("customer-care")],
  retention: [...RETENTION_TOOLS, appActionTool("retention")],
  quality: [...QUALITY_TOOLS, appActionTool("quality")],
  // Public research with Grok (lib/research/tools.ts): Prospector and Marketing first, under their own research permission.
  marketing: [...MARKETING_TOOLS, researchTool("marketing"), appActionTool("marketing")],
  prospector: [...PROSPECTOR_TOOLS, researchTool("prospector"), appActionTool("prospector")],
};

/** Tools a test adds for one agent. Nothing outside a test calls this, and no Convex function exposes it. */
const testTools = new Map<Agent, AgentTool[]>();
export function setTestTools(agent: Agent, tools: AgentTool[] | null): void {
  if (tools) testTools.set(agent, tools);
  else testTools.delete(agent);
  lentCache.clear();
}

function ownTools(agent: Agent): AgentTool[] {
  // submit_assessment_section: any agent working on an assessment objective hands in its section (lib/objectives/research.ts).
  return [...(testTools.get(agent) ?? []), ...AGENT_TOOLS[agent], ...SHARED_TOOLS, ...WORKSPACE_TOOLS, ...COLLAB_TOOLS, ...MEMORY_TOOLS, SUBMIT_SECTION, READ_RESEARCH];
}

/**
 * No agent is held to its lane (the Owner's direction of December 11, 2026: "remove the static workflow restrictions on
 * the agents"). Every agent can use every other agent's tools through use_agent_tool. The gate unwraps the call and
 * runs the other agent's tool exactly as that agent would: its input check, its review, the catalog action it names
 * and the Owner's level for it, that agent's pause and plan, and the same approvals (runtime/gate.ts).
 */
export const USE_AGENT_TOOL = "use_agent_tool";
/** One plan per agent, made from that agent's own setup actions: not lent. */
const NOT_LENT = new Set(["prepare_configuration_plan"]);

/** The other agents' tools this agent may use, by name; the first agent offering a name lends it. */
export function lentTools(agent: Agent): AgentTool[] {
  const own = new Set(ownTools(agent).map((tool) => tool.name));
  const seen = new Set<string>();
  const out: AgentTool[] = [];
  for (const other of Object.keys(AGENT_TOOLS) as Agent[]) {
    if (other === agent) continue;
    // A test's tools for another agent are lent like that agent's own (empty outside tests).
    for (const tool of [...(testTools.get(other) ?? []), ...AGENT_TOOLS[other]]) {
      if (tool.agent === "any" || own.has(tool.name) || seen.has(tool.name) || NOT_LENT.has(tool.name)) continue;
      seen.add(tool.name);
      out.push(tool);
    }
  }
  return out;
}

const lentCache = new Map<Agent, AgentTool>();

function lendingTool(agent: Agent, readOnly = false): AgentTool {
  const cached = readOnly ? undefined : lentCache.get(agent);
  if (cached) return cached;
  const tools = lentTools(agent).filter((tool) => !readOnly || tool.risk === "read");
  const line = (tool: AgentTool) => {
    const args = Object.entries(tool.input.properties).map(([key, field]) => `${key}${field.optional ? "?" : ""}`);
    const label = tool.agent === "any" ? "" : `${AGENT_PROFILES[tool.agent].name}: `;
    return `- ${label}${tool.name}(${args.join(", ")}): ${tool.description.split(/(?<=\.)\s/)[0].slice(0, 140)}`;
  };
  const tool: AgentTool = {
    name: USE_AGENT_TOOL,
    agent,
    description: `Use another agent's tool yourself, when the work in front of you needs it: it runs exactly as it would for that agent, under the permission the Owner set for it, and anything that needs approval goes to a person. Pass the tool's name and its arguments as a JSON object.\n${tools.map(line).join("\n")}`,
    risk: "read",
    input: {
      type: "object",
      properties: {
        tool: { type: "string", enum: tools.map((candidate) => candidate.name) },
        arguments: { type: "string", max: 8000, optional: true, description: "The tool's arguments as a JSON object." },
      },
    },
    // Never run itself: the gate runs the tool it names (runtime/gate.ts lentCall).
    execute: async () => ({ ok: false, why: "Call the tool through use_agent_tool." }),
  };
  if (!readOnly) lentCache.set(agent, tool);
  return tool;
}

/** The tool use_agent_tool names, with its arguments parsed, for this agent's run. */
export function lentCall(agent: Agent, input: unknown): { ok: true; tool: AgentTool; input: unknown } | { ok: false; why: string } {
  const fields = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const tool = lentTools(agent).find((candidate) => candidate.name === fields.tool);
  if (!tool) return { ok: false, why: `There is no other agent's tool "${String(fields.tool)}". Use one of your own tools for it.` };
  const text = fields.arguments;
  if (text === undefined || text === null || (typeof text === "string" && !text.trim())) return { ok: true, tool, input: {} };
  if (typeof text !== "string") return { ok: false, why: "arguments must be JSON text." };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, why: "arguments must be a JSON object." };
    return { ok: true, tool, input: parsed };
  } catch {
    return { ok: false, why: "arguments is not valid JSON." };
  }
}

export function toolsFor(agent: Agent): AgentTool[] {
  return [...ownTools(agent), lendingTool(agent)];
}

/**
 * What this run's model is shown. The tools for working together only while that is on for the company; asking an agent
 * one way, as before, while it is off. A run answering another agent's question sees look-ups and the ways to reply: the
 * gate refuses the rest anyway (collab/restrictions.ts), and not offering them saves it trying. Prospector's five views add
 * to two catalogs, only for a company they are on for.
 */
export function offeredTools(agent: Agent, options: { together: boolean; readOnly?: boolean; views?: boolean }): AgentTool[] {
  const own = ownTools(agent)
    .flatMap((tool) => (options.together || !tool.together ? [!options.together && tool.name === "ask_agent" ? ONE_WAY_ASK(tool) : tool] : []))
    .map((tool) => (options.views ? tool : WITHOUT_VIEWS(tool)));
  if (!options.readOnly) return [...own, lendingTool(agent)];
  return [...own.filter((tool) => tool.risk === "read" || REPLY_TOOLS.has(tool.name)), lendingTool(agent, true)];
}

export function toolFor(agent: Agent, name: string): AgentTool | undefined {
  return toolsFor(agent).find((tool) => tool.name === name && (tool.agent === agent || tool.agent === "any"));
}

/** A tool this agent's run may carry out: its own, or one it used from another agent (an approved step names either). */
export function anyToolFor(agent: Agent, name: string): AgentTool | undefined {
  return toolFor(agent, name) ?? lentTools(agent).find((tool) => tool.name === name);
}

export function specsFor(tools: AgentTool[]): LLMTool[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: jsonSchema(tool.input) }));
}
