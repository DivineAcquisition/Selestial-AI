import type { Metadata } from "next";

import { GrowthSettings } from "@/components/staff/growth/settings";

export const metadata: Metadata = { title: "Growth settings" };

export default function Page() {
  return <GrowthSettings />;
}
