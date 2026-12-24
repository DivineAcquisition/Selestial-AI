"use client";

import { createContext, useContext } from "react";

/**
 * An agent's overview extras (its profile header, and its readiness, outcomes and knowledge cards;
 * components/app/billing/entitlements.tsx AgentLockGate). The gate hands them to the page instead of drawing them above
 * it, and the page's own header (components/app/shell.tsx PageHeader) places them: its title, sentence and actions go
 * into the agent's profile, and the cards sit under it, in the page's own column.
 */
export type PageWords = { title: string; lead?: string; actions?: React.ReactNode };
type Overview = { header: (page: PageWords) => React.ReactNode; cards: React.ReactNode } | null;

const AgentOverviewContext = createContext<Overview>(null);

export function AgentOverviewProvider({ header, cards, children }: { header: (page: PageWords) => React.ReactNode; cards: React.ReactNode; children: React.ReactNode }) {
  return <AgentOverviewContext.Provider value={{ header, cards }}>{children}</AgentOverviewContext.Provider>;
}

/** On an agent's overview, how its page title is drawn. Null anywhere else, where the ordinary header is. */
export function useAgentHeader(): ((page: PageWords) => React.ReactNode) | null {
  return useContext(AgentOverviewContext)?.header ?? null;
}

/** The agent's readiness, outcomes and knowledge, under the page title. Nothing outside an agent's overview. */
export function AgentOverviewCards() {
  const overview = useContext(AgentOverviewContext);
  return overview?.cards ? (
    <div data-agent-overview className="mb-5 grid gap-3">
      {overview.cards}
    </div>
  ) : null;
}
