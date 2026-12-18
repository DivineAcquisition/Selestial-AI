import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorActivityScreen } from "@/components/app/prospector/activity";

export const metadata: Metadata = { title: "Activity · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). */
export default function Page() {
  return (
    <Suspense>
      <ProspectorActivityScreen />
    </Suspense>
  );
}
