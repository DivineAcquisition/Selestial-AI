import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorConversationsScreen } from "@/components/app/prospector/conversations";
import { RepliesView } from "@/components/app/prospector/views/replies";
import { ViewsSwitch } from "@/components/app/prospector/views/switch";

export const metadata: Metadata = { title: "Conversations · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). Its five views are switched on company by company (08-five-views.md). */
export default function Page() {
  return (
    <Suspense>
      <ViewsSwitch on={<RepliesView />} off={<ProspectorConversationsScreen />} />
    </Suspense>
  );
}
