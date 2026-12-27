import { ChatBoundary } from "@/components/app/chat/boundary";
import { ChatFrame } from "@/components/app/chat/hub/frame";

/** One frame for every page of Chat: the list stays where it is while the conversation beside it changes. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <ChatBoundary>
      <ChatFrame>{children}</ChatFrame>
    </ChatBoundary>
  );
}
