import type { Metadata } from "next";

import { GrowthDataRights } from "@/components/staff/growth/data-rights";

export const metadata: Metadata = { title: "Data rights · Growth" };

export default function Page() {
  return <GrowthDataRights />;
}
