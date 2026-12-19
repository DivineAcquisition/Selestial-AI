"use client";

/**
 * "Ask <agent>" on every operations view. It opens the agent's own conversation (the same agent threads as its
 * briefing, agent-chat/panel.tsx), on the conversation last open with that agent and with any unsent words kept.
 * It never sends anything and never starts a thread by itself. It is shown only when this person can chat with this
 * agent (api.agentChat.agents lists it): no chat is made up for an agent or a role that has none.
 */
import { useQuery } from "convex/react";

import { useAgentChat } from "@/components/app/agent-chat/panel";
import { useCompany } from "@/components/app/company";
import { ChatIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";

export function useAgentChatAvailable(agent: Agent): boolean | undefined {
  const { companyId, role } = useCompany();
  const agents = useQuery(api.agentChat.agents, role ? { companyId, agent } : "skip");
  return agents === undefined ? undefined : agents.some((row) => row.agent === agent);
}

export function AskAgentButton({ agent, name }: { agent: Agent; name: string }) {
  const { openChat } = useAgentChat();
  const available = useAgentChatAvailable(agent);
  if (!available) return null;
  return (
    <Button variant="outline" onClick={() => openChat(agent)} aria-haspopup="dialog" className="max-sm:h-11">
      <ChatIcon aria-hidden className="size-4" /> Ask {name}
    </Button>
  );
}
