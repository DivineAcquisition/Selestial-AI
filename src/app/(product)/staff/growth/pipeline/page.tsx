import type { Metadata } from "next";
import { Suspense } from "react";

import { GrowthPipeline } from "@/components/staff/growth/pipeline";
import { ListSkeleton } from "@/components/staff/ui";

export const metadata: Metadata = { title: "Pipeline · Growth" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <GrowthPipeline />
    </Suspense>
  );
}
