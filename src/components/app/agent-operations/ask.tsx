"use client";

/**
 * "Ask <agent>" on every operations view. It opens Chat with that agent addressed, the record on screen attached and the way
 * back to this page. It never sends anything and never starts a conversation by itself. It is shown only when this person
 * can chat with this agent (api.agentChat.agents lists it): none is offered for an agent or a role that has none.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useContext } from "react";

import { ChatContextValue, type OpenChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { ChatIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";

export function useAgentChatAvailable(agent: Agent): boolean | undefined {
  const { companyId, role } = useCompany();
  const agents = useQuery(api.agentChat.agents, role ? { companyId, agent } : "skip");
  return agents === undefined ? undefined : agents.some((row) => row.agent === agent);
}

export function AskAgentButton({ agent, name, about, from, className }: { agent: Agent; name: string; /** What it is about, in place of whatever the page is showing. */ about?: OpenChat["about"]; /** Where the way back goes, when that is more exact than this page. */ from?: string; className?: string }) {
  const chat = useContext(ChatContextValue);
  const available = useAgentChatAvailable(agent);
  if (!available || !chat || chat.support) return null;
  return (
    <Button variant="outline" render={<Link href={chat.hrefFor({ to: agent, about, from })} onClick={() => chat.page && chat.drafts.pages.set(from ?? chat.page.path, chat.page.label)} />} className={cn("max-sm:h-11", className)}>
      <ChatIcon aria-hidden className="size-4" /> Ask {name}
    </Button>
  );
}
