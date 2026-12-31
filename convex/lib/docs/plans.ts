/**
 * Which plans a guide says it applies to, from the billing catalog instead of retyped: Launch opened in December 2026 and
 * the guides' hand-written "Operate and Expand" stayed behind. Public names and prices only (publicCatalog.ts), because
 * guides reach the browser. Expand is named where a feature belongs to it; it has no public price.
 */
import { AGENT_CATALOG, PUBLIC_MONTHLY_CENTS, agentReleased, type AgentId, type PlanId } from "../billing/publicCatalog";
import { AGENT_PROFILES } from "../departments";
import { PLAN_NAMES } from "../subscriptions/names";

function list(names: readonly string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "Launch, Operate and Expand": every plan with this agent, in the catalog's order. */
export function plansWith(agent: AgentId): string {
  return list(AGENT_CATALOG[agent].plans.map((plan) => PLAN_NAMES[plan]));
}

/** "Sales, Recruiter and Dispatch": the released agents a plan has. */
export function agentsOn(plan: PlanId): string {
  const agents = (Object.keys(AGENT_CATALOG) as AgentId[]).filter((agent) => agentReleased(agent) && AGENT_CATALOG[agent].plans.includes(plan));
  return list(agents.map((agent) => AGENT_PROFILES[agent].name));
}

const PRICED = ["essentials", "operate", "recruiter"] as const;

/** "Launch is $149 a month. Operate is $299 a month. Recruiter is $69 a month." */
export const PLAN_PRICES: string = PRICED.map((plan) => `${PLAN_NAMES[plan]} is $${PUBLIC_MONTHLY_CENTS[plan] / 100} a month.`).join(" ");
