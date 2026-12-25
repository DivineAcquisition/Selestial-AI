import type { Metadata } from "next";

import { GrowthRevenue } from "@/components/hq/sales/revenue";

export const metadata: Metadata = { title: "Revenue" };

export default function Page() {
  return <GrowthRevenue />;
}
