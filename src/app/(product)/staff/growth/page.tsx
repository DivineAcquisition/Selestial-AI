import type { Metadata } from "next";

import { GrowthOverview } from "@/components/staff/growth/overview";

export const metadata: Metadata = { title: "Growth" };

export default function Page() {
  return <GrowthOverview />;
}
