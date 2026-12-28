import type { Metadata } from "next";

import { ChatBoundary } from "@/components/app/chat/boundary";
import { Updates } from "@/components/app/chat/hub/screens";

export const metadata: Metadata = { title: "Shared updates" };

/** What one agent did or asked on its own, for the people who may use it. */
export default async function Page({ params }: { params: Promise<{ agent: string }> }) {
  const { agent } = await params;
  return (
    <ChatBoundary key={agent}>
      <Updates key={agent} agent={agent} />
    </ChatBoundary>
  );
}
