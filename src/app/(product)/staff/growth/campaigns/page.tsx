import type { Metadata } from "next";

import { GrowthCampaigns } from "@/components/staff/growth/campaigns";

export const metadata: Metadata = { title: "Campaigns · Growth" };

export default function Page() {
  return <GrowthCampaigns />;
}
