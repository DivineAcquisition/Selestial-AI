import type { Metadata } from "next";

import { GrowthOverview } from "@/components/hq/sales/overview";

export const metadata: Metadata = { title: "Sales" };

export default function Page() {
  return <GrowthOverview />;
}
