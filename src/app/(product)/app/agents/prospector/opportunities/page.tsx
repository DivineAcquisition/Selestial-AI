import type { Metadata } from "next";
import { Suspense } from "react";

import { OpportunitiesView } from "@/components/app/prospector/views/opportunities";
import { InsteadOf, ViewsSwitch } from "@/components/app/prospector/views/switch";

export const metadata: Metadata = { title: "Opportunities · Prospector" };

/** One of Prospector's five views (docs/prospector/08-five-views.md). Where they are off, what the watches spotted is in Accounts. */
export default function Page() {
  return (
    <Suspense>
      <ViewsSwitch on={<OpportunitiesView />} off={<InsteadOf to="/app/agents/prospector/accounts?view=spotted" />} />
    </Suspense>
  );
}
