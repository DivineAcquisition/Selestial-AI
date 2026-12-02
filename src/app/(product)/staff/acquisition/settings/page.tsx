import type { Metadata } from "next";

import { AcquisitionSettings } from "@/components/staff/acquisition/settings";

export const metadata: Metadata = { title: "Acquisition settings" };

export default function Page() {
  return <AcquisitionSettings />;
}
