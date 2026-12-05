import type { Metadata } from "next";
import { Suspense } from "react";

import { ResultsScreen } from "@/components/app/marketing/results";

export const metadata: Metadata = { title: "Results · Marketing" };

export default function Page() {
  return (
    <Suspense>
      <ResultsScreen />
    </Suspense>
  );
}
