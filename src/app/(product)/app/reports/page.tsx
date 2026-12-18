import type { Metadata } from "next";
import { Suspense } from "react";

import { PerformanceScreen } from "@/components/app/performance/performance-screen";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Performance" };

/** Performance: the owner's dashboard, reached from Home's Today / Performance switch. Its state lives in the address. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <PerformanceScreen />
    </Suspense>
  );
}
