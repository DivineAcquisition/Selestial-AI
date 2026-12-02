import type { Metadata } from "next";

import { AcquisitionWorkspace } from "@/components/staff/acquisition/workspace";

export const metadata: Metadata = { title: "Acquisition" };

export default function Page() {
  return <AcquisitionWorkspace />;
}
