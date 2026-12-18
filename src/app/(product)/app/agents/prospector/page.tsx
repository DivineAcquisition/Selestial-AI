import type { Metadata } from "next";

import { ProspectorOverviewScreen } from "@/components/app/prospector/overview";

export const metadata: Metadata = { title: "Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). */
export default function Page() {
  return <ProspectorOverviewScreen />;
}
