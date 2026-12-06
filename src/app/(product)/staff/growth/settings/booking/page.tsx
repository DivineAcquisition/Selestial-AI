import type { Metadata } from "next";

import { AcquisitionSettings } from "@/components/staff/acquisition/settings";

export const metadata: Metadata = { title: "Bookings · Growth settings" };

export default function Page() {
  return <AcquisitionSettings />;
}
