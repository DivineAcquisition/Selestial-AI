import type { Metadata } from "next";

import { GrowthPartners } from "@/components/hq/sales/partners";

export const metadata: Metadata = { title: "Partners" };

export default function Page() {
  return <GrowthPartners />;
}
