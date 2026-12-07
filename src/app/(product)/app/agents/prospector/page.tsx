import type { Metadata } from "next";

import { ProspectorOverviewScreen } from "@/components/app/prospector/overview";

export const metadata: Metadata = { title: "Prospector" };

export default function Page() {
  return <ProspectorOverviewScreen />;
}
