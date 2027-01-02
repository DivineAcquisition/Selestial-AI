import type { Metadata } from "next";
import { Suspense } from "react";

import { CampaignsView } from "@/components/app/prospector/views/campaigns";
import { InsteadOf, ViewsSwitch } from "@/components/app/prospector/views/switch";

export const metadata: Metadata = { title: "Campaigns · Prospector" };

/** One of Prospector's five views (docs/prospector/08-five-views.md). Where they are off, campaigns are listed on its fuller page. */
export default function Page() {
  return (
    <Suspense>
      <ViewsSwitch on={<CampaignsView />} off={<InsteadOf to="/app/agents/prospector?view=operations" />} />
    </Suspense>
  );
}
