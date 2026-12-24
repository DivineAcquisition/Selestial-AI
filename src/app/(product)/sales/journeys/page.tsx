import type { Metadata } from "next";

import { GrowthJourneys } from "@/components/hq/sales/journeys";

export const metadata: Metadata = { title: "Journeys" };

export default function Page() {
  return <GrowthJourneys />;
}
