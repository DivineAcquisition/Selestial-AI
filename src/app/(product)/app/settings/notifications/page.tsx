import type { Metadata } from "next";
import { Suspense } from "react";

import { IssueCards } from "@/components/app/issues/issue-cards";
import { NotificationSettings } from "@/components/app/settings/notifications";
import { SectionPage } from "@/components/app/settings/section-page";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Notifications" };

export default function Page() {
  return (
    <SectionPage id="notifications">
      <div className="grid gap-6">
        <IssueCards place="notifications" />
        {/* The open tab is read from the address, which is only known in the browser. */}
        <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
          <NotificationSettings />
        </Suspense>
      </div>
    </SectionPage>
  );
}
