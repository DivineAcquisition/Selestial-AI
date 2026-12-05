import type { Metadata } from "next";

import { MarketingSetupScreen } from "@/components/app/marketing/setup";

export const metadata: Metadata = { title: "Marketing Setup · Marketing" };

export default function Page() {
  return <MarketingSetupScreen />;
}
