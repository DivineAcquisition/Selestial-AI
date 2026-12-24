import type { Metadata } from "next";

import { GrowthCampaigns } from "@/components/hq/sales/campaigns";

export const metadata: Metadata = { title: "Campaigns" };

export default function Page() {
  return <GrowthCampaigns />;
}
