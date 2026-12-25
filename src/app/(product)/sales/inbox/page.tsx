import type { Metadata } from "next";
import { Suspense } from "react";

import { GrowthInbox } from "@/components/hq/sales/inbox";
import { ListSkeleton } from "@/components/staff/ui";

export const metadata: Metadata = { title: "Inbox" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <GrowthInbox />
    </Suspense>
  );
}
