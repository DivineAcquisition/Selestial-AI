import { agentDisplayName, type AgentId } from "@/lib/marketing/catalog";

/** The name an agent is written with everywhere: the product's own (convex/lib/departments.ts). */
export function agentName(id: AgentId): string {
  return agentDisplayName(id);
}
