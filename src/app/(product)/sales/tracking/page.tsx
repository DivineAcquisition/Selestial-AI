import type { Metadata } from "next";

import { AdminsOnly } from "@/components/hq/shell";
import { TrackingHealth } from "@/components/hq/sales/tracking";

export const metadata: Metadata = { title: "Ad tracking" };

export default function Page() {
  return (
    <AdminsOnly>
      <TrackingHealth />
    </AdminsOnly>
  );
}
