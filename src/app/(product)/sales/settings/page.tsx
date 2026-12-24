import type { Metadata } from "next";

import { GrowthSettings } from "@/components/hq/sales/settings";

export const metadata: Metadata = { title: "Sales settings" };

export default function Page() {
  return <GrowthSettings />;
}
