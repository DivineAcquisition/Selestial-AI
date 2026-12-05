/**
 * What each agent that is not released yet will do, for its coming-soon page: a short pitch, a worked
 * example the page animates (something arrives, the agent works it, what comes out), the capabilities it
 * will have under the tabs already in the sidebar, and what is usable today. Plain words, no promised dates
 * and no numbers presented as results: every figure in a scene is an example and the page says so.
 */
import type { AgentId } from "./navigation";

import type { MockKind } from "@/components/agents/scene";

export type { MockKind };

export type SceneStep = { title: string; detail: string };

export type Capability = {
  /** The sidebar tab this lives under. */
  tab: string;
  title: string;
  detail: string;
  mock: MockKind;
};

export type ComingSoonAgent = {
  id: AgentId;
  name: string;
  department: string;
  pitch: string;
  /** The worked example: what arrives, how the agent works it, and what it produces. */
  scene: { trigger: SceneStep; work: string[]; outcomes: SceneStep[] };
  capabilities: Capability[];
  /** Parts already usable today, with where to find them. */
  availableNow?: { label: string; detail: string; path: string }[];
  plan: string;
};

/**
 * Every agent is released: Marketing was the last, on December 5, 2026 (docs/marketing/00-architecture.md). The page
 * and this list stay for the next agent that is not released yet.
 */
export const COMING_SOON: Partial<Record<AgentId, ComingSoonAgent>> = {};

export function comingSoonAgent(id: string): ComingSoonAgent | null {
  return COMING_SOON[id as AgentId] ?? null;
}
