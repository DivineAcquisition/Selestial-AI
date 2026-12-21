import type { Metadata } from "next";
import { Suspense } from "react";

import { AllWorkflows } from "@/components/app/workflows/all-workflows";

export const metadata: Metadata = { title: "Workflows" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AllWorkflows />
    </Suspense>
  );
}
