import type { Metadata } from "next";

import { TrackingHealth } from "@/components/staff/tracking";

export const metadata: Metadata = { title: "Tracking" };

export default function Page() {
  return <TrackingHealth />;
}
