import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorConversationsScreen } from "@/components/app/prospector/conversations";

export const metadata: Metadata = { title: "Conversations · Prospector" };

export default function Page() {
  return (
    <Suspense>
      <ProspectorConversationsScreen />
    </Suspense>
  );
}
