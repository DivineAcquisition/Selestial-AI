import type { Metadata } from "next";

import { MarketingOverviewScreen } from "@/components/app/marketing/overview";

export const metadata: Metadata = { title: "Marketing" };

export default function Page() {
  return <MarketingOverviewScreen />;
}
