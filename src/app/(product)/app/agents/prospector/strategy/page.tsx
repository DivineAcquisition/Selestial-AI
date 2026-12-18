import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorStrategyScreen } from "@/components/app/prospector/strategy";

export const metadata: Metadata = { title: "Adjust strategy · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). */
export default function Page() {
  return (
    <Suspense>
      <ProspectorStrategyScreen />
    </Suspense>
  );
}
