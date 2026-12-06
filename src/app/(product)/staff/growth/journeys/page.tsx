import type { Metadata } from "next";

import { GrowthJourneys } from "@/components/staff/growth/journeys";

export const metadata: Metadata = { title: "Journeys · Growth" };

export default function Page() {
  return <GrowthJourneys />;
}
