import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorActivityScreen } from "@/components/app/prospector/activity";

export const metadata: Metadata = { title: "Activity · Prospector" };

export default function Page() {
  return (
    <Suspense>
      <ProspectorActivityScreen />
    </Suspense>
  );
}
