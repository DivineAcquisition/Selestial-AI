import type { Metadata } from "next";

import { ChatBoundary } from "@/components/app/chat/boundary";
import { GeneralChat } from "@/components/app/chat/hub/screens";

export const metadata: Metadata = { title: "Chat" };

/** One conversation with Selestial AI. The oldest of Chat's addresses: saved links to it keep working. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <ChatBoundary key={id}>
      <GeneralChat key={id} id={id} />
    </ChatBoundary>
  );
}
