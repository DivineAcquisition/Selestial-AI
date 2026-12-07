import type { Metadata } from "next";

import { GrowthPartners } from "@/components/staff/growth/partners";

export const metadata: Metadata = { title: "Partners · Growth" };

export default function Page() {
  return <GrowthPartners />;
}
