"use client";

import { AgentChatLauncher, useAgentChat } from "@/components/app/agent-chat/panel";
import { useChat } from "@/components/app/chat/chat-context";
import { LiveChatLauncher, useLiveChat } from "@/components/app/live-chat/live-chat";

/**
 * The bottom corner of every page, where the agent chat button floats, with live chat beside it. It sits above any
 * bar fixed to the bottom and any save bar stuck there, and inside the phone's safe area. Below a modal it is covered like the
 * rest of the page (globals.css, overlay layers).
 */
function AgentDock({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none fixed right-(--app-dock-offset) bottom-[calc(var(--app-dock-offset)+max(var(--app-bottom-bar),var(--app-dock-lift))+env(safe-area-inset-bottom))] z-floating flex gap-2">
      {children}
    </div>
  );
}

/** Live chat with Selestial (the Owner, where it is on) and the agent chat button, in their corner. The chat panels take the same corner, so they step aside while one is open. */
export function AgentChatDock() {
  const { panelOpen } = useChat();
  const agentChat = useAgentChat();
  const liveChat = useLiveChat();
  if (panelOpen || agentChat.open || liveChat?.open) return null;
  return (
    <AgentDock>
      <LiveChatLauncher />
      <AgentChatLauncher />
    </AgentDock>
  );
}
