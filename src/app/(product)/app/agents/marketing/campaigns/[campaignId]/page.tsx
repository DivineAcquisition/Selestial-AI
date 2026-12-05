import type { Metadata } from "next";
import { Suspense } from "react";

import { CampaignBuilder } from "@/components/app/marketing/builder";

import type { Id } from "../../../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Campaign · Marketing" };

export default async function Page({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  return (
    <Suspense>
      <CampaignBuilder campaignId={campaignId as Id<"marketingCampaigns">} />
    </Suspense>
  );
}
