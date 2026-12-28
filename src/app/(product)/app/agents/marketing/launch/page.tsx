import type { Metadata } from "next";
import { Suspense } from "react";

import { LaunchHome } from "@/components/app/marketing/launch-ads/ask";

export const metadata: Metadata = { title: "Launch ads · Marketing" };

export default function Page() {
  return (
    <Suspense>
      <LaunchHome />
    </Suspense>
  );
}
