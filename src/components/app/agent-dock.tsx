"use client";

import { useQueries, type RequestForQueries } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo } from "react";

import { useChat } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { ChatIcon } from "@/components/icons";
import { chatLink, isAgent, isChatPath } from "@/lib/app/chat/links";
import type { Agent } from "../../../convex/lib/statuses";
import { api } from "../../../convex/_generated/api";

/** The agent whose pages these are, so a message written from one is addressed to it. */
export function agentForPath(pathname: string): Agent | null {
  const id = /^\/app\/agents\/([a-z-]+)/.exec(pathname)?.[1];
  return isAgent(id) ? id : null;
}

/**
 * The bottom corner of every page: a way into Chat, addressed to the agent whose page this is, with how many conversations
 * and updates have something new. It opens Chat and nothing else; what needs a decision is in Home and Approvals. It sits
 * above any bar fixed to the bottom and any save bar stuck there, and inside the phone's safe area. Chat doesn't show it.
 */
export function AgentChatDock() {
  const { companyId, role, limited } = useCompany();
  const { support, hrefFor, page, drafts } = useChat();
  const pathname = usePathname() ?? "";
  const hidden = !role || support || Boolean(limited) || isChatPath(pathname);
  // On every page, for a dot. A count that couldn't be read leaves the dot off; it never takes the page with it.
  const count = useQueries(useMemo((): RequestForQueries => (hidden ? {} : { unread: { query: api.agentChat.unread, args: { companyId } } }), [hidden, companyId])).unread as number | Error | undefined;
  const unread = count instanceof Error ? 0 : count;
  if (hidden) return null;
  const here = agentForPath(pathname);
  // From an agent's page, that agent. Anywhere else, what is new is in the list; with nothing new, a new conversation.
  const href = here ? hrefFor({ to: here }) : unread ? chatLink({ kind: "history" }) : hrefFor();
  return (
    <div className="pointer-events-none fixed right-(--app-dock-offset) bottom-[calc(var(--app-dock-offset)+max(var(--app-bottom-bar),var(--app-dock-lift))+env(safe-area-inset-bottom))] z-floating flex">
      <Link
        href={href}
        onClick={() => page && drafts.pages.set(page.path, page.label)}
        aria-label={unread ? `Open Chat, ${unread} new` : "Open Chat"}
        title="Open Chat"
        data-chat-launcher
        className="ui-btn-primary pointer-events-auto relative inline-flex size-(--app-dock-size) shrink-0 items-center justify-center rounded-full bg-[#6838ef] text-white shadow-[var(--primary-shadow,0_0_#0000)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <ChatIcon className="relative size-5" aria-hidden />
        {unread ? <span className="absolute top-0 right-0 size-3 rounded-full border-2 border-(--background) bg-warning" aria-hidden /> : null}
      </Link>
    </div>
  );
}
