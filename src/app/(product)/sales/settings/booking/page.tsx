import type { Metadata } from "next";

import { AcquisitionSettings } from "@/components/hq/sales/booking-settings";

export const metadata: Metadata = { title: "Booking connections" };

export default function Page() {
  return <AcquisitionSettings />;
}
