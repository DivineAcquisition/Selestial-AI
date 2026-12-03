import type { Metadata } from "next";

import { SupportMetrics } from "@/components/staff/support-metrics";

export const metadata: Metadata = { title: "Support metrics" };

export default function Page() {
  return <SupportMetrics />;
}
