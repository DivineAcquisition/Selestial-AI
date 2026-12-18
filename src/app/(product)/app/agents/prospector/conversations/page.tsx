import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorConversationsScreen } from "@/components/app/prospector/conversations";

export const metadata: Metadata = { title: "Conversations · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). */
export default function Page() {
  return (
    <Suspense>
      <ProspectorConversationsScreen />
    </Suspense>
  );
}
