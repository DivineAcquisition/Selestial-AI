"use client";

import { createContext, useContext } from "react";

/**
 * An agent's overview extras (its page band, readiness, outcomes and knowledge cards; components/app/billing/entitlements.tsx
 * AgentLockGate). The gate hands them to the page instead of drawing them above it, and the page's own header
 * (components/app/shell.tsx PageHeader) places them: the band above the title, the cards under it, in the page's own
 * column. Drawn above the page they sat over its title with a different inset.
 */
type Overview = { band: React.ReactNode; cards: React.ReactNode } | null;

const AgentOverviewContext = createContext<Overview>(null);

export function AgentOverviewProvider({ band, cards, children }: { band: React.ReactNode; cards: React.ReactNode; children: React.ReactNode }) {
  return <AgentOverviewContext.Provider value={{ band, cards }}>{children}</AgentOverviewContext.Provider>;
}

/** The agent's page band, above the page title. Nothing outside an agent's overview. */
export function AgentOverviewBand() {
  const overview = useContext(AgentOverviewContext);
  return overview?.band ? <div className="mb-4">{overview.band}</div> : null;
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
