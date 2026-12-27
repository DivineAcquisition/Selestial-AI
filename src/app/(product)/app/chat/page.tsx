import type { Metadata } from "next";

import { ChatBoundary } from "@/components/app/chat/boundary";
import { NewChat } from "@/components/app/chat/hub/screens";

export const metadata: Metadata = { title: "Chat" };

export default function Page() {
  return (
    <ChatBoundary>
      <NewChat />
    </ChatBoundary>
  );
}
