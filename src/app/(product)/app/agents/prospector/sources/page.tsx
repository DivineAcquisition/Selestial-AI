import type { Metadata } from "next";
import { Suspense } from "react";

import { SourcesView } from "@/components/app/prospector/views/sources";
import { InsteadOf, ViewsSwitch } from "@/components/app/prospector/views/switch";

export const metadata: Metadata = { title: "Sources & coverage · Prospector" };

/** Part of Prospector's five views (docs/prospector/08-five-views.md). Where they are off, its sources are in the Playbook. */
export default function Page() {
  return (
    <Suspense>
      <ViewsSwitch on={<SourcesView />} off={<InsteadOf to="/app/agents/prospector/playbook" />} />
    </Suspense>
  );
}
