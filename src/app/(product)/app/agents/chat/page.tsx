import type { Metadata } from "next";

import { AgentChatScreen } from "@/components/app/agent-chat/screen";

export const metadata: Metadata = { title: "Agent chat" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);
  return <AgentChatScreen initialAgent={one(params.agent)} initialThread={one(params.thread)} initialDraft={one(params.draft)} />;
}
