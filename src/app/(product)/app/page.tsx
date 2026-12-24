import { Suspense } from "react";

import { HomeScreen } from "@/components/app/screens/home";
import { Skeleton } from "@/components/ui/skeleton";

export default function OverviewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-56 rounded-2xl" />}>
      <HomeScreen />
    </Suspense>
  );
}
