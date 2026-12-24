import type { Metadata } from "next";

import { GrowthDataRights } from "@/components/hq/sales/data-rights";

export const metadata: Metadata = { title: "Data rights" };

export default function Page() {
  return <GrowthDataRights />;
}
