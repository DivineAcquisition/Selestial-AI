import type { Metadata } from "next";

import { GrowthJourney } from "@/components/hq/sales/journeys";

import type { Id } from "../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Journey" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GrowthJourney key={id} journeyId={id as Id<"growthJourneys">} />;
}
