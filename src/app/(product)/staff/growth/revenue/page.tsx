import type { Metadata } from "next";

import { GrowthRevenue } from "@/components/staff/growth/revenue";

export const metadata: Metadata = { title: "Revenue · Growth" };

export default function Page() {
  return <GrowthRevenue />;
}
