import type { Metadata } from "next";
import { Suspense } from "react";

import { JobberWorkspace } from "@/components/app/jobber/workspace";
import { SectionPage } from "@/components/app/settings/section-page";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Jobber" };

export default function Page() {
  return (
    <SectionPage id="jobber">
      {/* Jobber's sign-in sends the Owner back here with ?connector=jobber&result=…, read on the client. */}
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <JobberWorkspace />
      </Suspense>
    </SectionPage>
  );
}
