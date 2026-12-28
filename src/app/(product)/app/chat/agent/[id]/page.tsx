import type { Metadata } from "next";

import { ChatBoundary } from "@/components/app/chat/boundary";
import { AgentChat } from "@/components/app/chat/hub/screens";

export const metadata: Metadata = { title: "Chat" };

/** One private conversation with an agent. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <ChatBoundary key={id}>
      <AgentChat key={id} id={id} />
    </ChatBoundary>
  );
}
