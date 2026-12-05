import type { Metadata } from "next";
import { Suspense } from "react";

import { CampaignsScreen } from "@/components/app/marketing/campaigns";

export const metadata: Metadata = { title: "Campaigns · Marketing" };

export default function Page() {
  return (
    <Suspense>
      <CampaignsScreen />
    </Suspense>
  );
}
