import type { Metadata } from "next";
import { Suspense } from "react";

import { WorkflowsHub } from "@/components/app/workflows/hub/hub";

export const metadata: Metadata = { title: "Workflows" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <WorkflowsHub />
    </Suspense>
  );
}
