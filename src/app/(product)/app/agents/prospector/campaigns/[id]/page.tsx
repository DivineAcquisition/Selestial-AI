import type { Metadata } from "next";
import { Suspense } from "react";

import { CampaignScreen } from "@/components/app/prospector/campaign";

export const metadata: Metadata = { title: "Campaign · Prospector" };

/** A Prospector campaign: its setup while a draft, its daily view once it runs (docs/prospector/05-campaigns.md). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <CampaignScreen id={id} />
    </Suspense>
  );
}
