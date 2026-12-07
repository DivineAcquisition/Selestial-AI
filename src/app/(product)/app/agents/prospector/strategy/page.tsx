import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorStrategyScreen } from "@/components/app/prospector/strategy";

export const metadata: Metadata = { title: "Adjust strategy · Prospector" };

export default function Page() {
  return (
    <Suspense>
      <ProspectorStrategyScreen />
    </Suspense>
  );
}
