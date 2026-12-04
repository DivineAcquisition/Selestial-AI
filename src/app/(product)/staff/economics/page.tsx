import type { Metadata } from "next";

import { EconomicsOverview } from "@/components/staff/economics";

export const metadata: Metadata = { title: "Account economics" };

export default function Page() {
  return <EconomicsOverview />;
}
