import type { Metadata } from "next";
import { Suspense } from "react";

import { HighLevelSetupScreen } from "@/components/app/screens/highlevel-setup";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "HighLevel" };

export default function Page() {
  // HighLevel sends the Owner back here with ?highlevel=…, read on the client.
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
      <HighLevelSetupScreen />
    </Suspense>
  );
}
