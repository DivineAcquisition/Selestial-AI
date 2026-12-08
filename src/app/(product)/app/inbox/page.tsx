import type { Metadata } from "next";
import { Suspense } from "react";

import { ConversationsScreen } from "@/components/app/screens/inbox";

export const metadata: Metadata = { title: "Inbox" };

// The Inbox reads the open conversation from the address (?c=), so it renders in the browser under Suspense.
export default function Page() {
  return (
    <Suspense>
      <ConversationsScreen />
    </Suspense>
  );
}
