import type { Metadata } from "next";

import { ReliabilityPage } from "@/components/staff/reliability";

export const metadata: Metadata = { title: "Reliability" };

export default function Page() {
  return <ReliabilityPage />;
}
