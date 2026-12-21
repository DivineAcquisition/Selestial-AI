import type { Metadata } from "next";

import { PlatformEconomics } from "@/components/staff/platformEconomics";

export const metadata: Metadata = { title: "Platform economics" };

export default function Page() {
  return <PlatformEconomics />;
}
