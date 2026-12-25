import type { Metadata } from "next";
import { Suspense } from "react";

import { GrowthPipeline } from "@/components/hq/sales/pipeline";
import { ListSkeleton } from "@/components/staff/ui";

export const metadata: Metadata = { title: "Pipeline" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <GrowthPipeline />
    </Suspense>
  );
}
