import type { Metadata } from "next";
import { Suspense } from "react";

import { LaunchScreen } from "@/components/app/marketing/launch-ads/screen";

import type { Id } from "../../../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Launch ads · Marketing" };

export default async function Page({ params }: { params: Promise<{ launchId: string }> }) {
  const { launchId } = await params;
  return (
    <Suspense>
      <LaunchScreen launchId={launchId as Id<"marketingLaunches">} />
    </Suspense>
  );
}
