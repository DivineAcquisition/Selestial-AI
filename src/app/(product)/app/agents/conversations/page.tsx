import type { Metadata } from "next";

import { AgentConversations } from "@/components/app/agent-collab/conversations";

export const metadata: Metadata = { title: "Agent conversations" };

export default function Page() {
  return <AgentConversations />;
}
